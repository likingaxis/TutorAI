"""Shared test fixtures and deterministic synthetic PDF/ZIP builders."""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass, field


@dataclass
class PdfPageSpec:
    """Specification for a single synthetic PDF page."""

    width: int = 612
    height: int = 792
    rotation: int = 0
    lines: list[tuple[int, int, str]] = field(default_factory=list)
    rect_paths: int = 0


def _escape_pdf_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_minimal_pdf(
    pages: list[PdfPageSpec],
    *,
    page_labels: dict[int, str] | None = None,
) -> bytes:
    """Build a minimal, valid PDF 1.4 document readable by pypdfium2 without external generators.

    Supports multi-page layouts, Helvetica text placement, explicit `/Rotate`,
    arbitrary vector rectangle path counts, and custom `/PageLabels` prefixes.
    """
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    # Reserve object IDs: 1=Catalog, 2=Pages, 3=Font
    add_obj(b"")  # placeholder for Catalog (1)
    add_obj(b"")  # placeholder for Pages (2)
    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    page_ids: list[int] = []
    for spec in pages:
        stream_parts: list[str] = []
        if spec.rect_paths > 0:
            stream_parts.append("0.5 w 0.2 0.2 0.2 RG")
            for idx in range(spec.rect_paths):
                x = 40 + (idx % 20) * 18
                y = 100 + (idx // 20) * 18
                stream_parts.append(f"{x} {y} 10 10 re S")

        for x, y, text in spec.lines:
            escaped = _escape_pdf_text(text)
            stream_parts.append(f"BT /F1 14 Tf 1 0 0 1 {x} {y} Tm ({escaped}) Tj ET")

        stream_bytes = "\n".join(stream_parts).encode("latin-1")
        content_obj = (
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream"
        )
        content_id = add_obj(content_obj)

        rotate_entry = f" /Rotate {spec.rotation}" if spec.rotation else ""
        page_dict = (
            f"<< /Type /Page /Parent 2 0 R "
            f"/MediaBox [0 0 {spec.width} {spec.height}]{rotate_entry} "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_dict))

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[1] = f"<< /Type /Pages /Kids [{kids_str}] /Count {len(page_ids)} >>".encode("ascii")

    page_labels_entry = ""
    if page_labels:
        nums_parts: list[str] = []
        for idx in sorted(page_labels.keys()):
            label = _escape_pdf_text(page_labels[idx])
            nums_parts.append(f"{idx} << /P ({label}) >>")
        page_labels_entry = f" /PageLabels << /Nums [{' '.join(nums_parts)}] >>"

    objects[0] = f"<< /Type /Catalog /Pages 2 0 R{page_labels_entry} >>".encode("ascii")

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj_num, body in enumerate(objects, start=1):
        offsets.append(buf.tell())
        buf.write(f"{obj_num} 0 obj\n".encode("ascii"))
        buf.write(body)
        buf.write(b"\nendobj\n")

    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("ascii"))

    buf.write(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return buf.getvalue()


def build_zip_bytes(
    entries: list[tuple[str, bytes]],
    *,
    compression: int = zipfile.ZIP_DEFLATED,
    external_attrs: dict[str, int] | None = None,
) -> bytes:
    """Create an in-memory ZIP archive with optional custom Unix external_attr flags."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=compression) as zf:
        for name, data in entries:
            info = zipfile.ZipInfo(name)
            info.compress_type = compression
            if external_attrs and name in external_attrs:
                info.external_attr = external_attrs[name]
            zf.writestr(info, data)
    return buf.getvalue()
