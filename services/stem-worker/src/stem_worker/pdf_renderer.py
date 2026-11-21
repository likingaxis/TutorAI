"""PDF page metadata extraction, oriented WebP rendering, and normalized region cropping via pypdfium2."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass

import pypdfium2 as pdfium

from .guards import ImportGuardError, PDF_MAGIC_PREFIX


@dataclass(slots=True)
class PageGeometry:
    """Physical and oriented geometric metadata for a single PDF page."""

    page_index: int
    page_label: str
    label_is_fallback: bool
    width: float
    height: float
    rotation: int
    media_bbox: tuple[float, float, float, float]


def _open_pdf(pdf_bytes: bytes) -> pdfium.PdfDocument:
    if not pdf_bytes.startswith(PDF_MAGIC_PREFIX):
        raise ImportGuardError(
            "PDF_INVALID_HEADER",
            "Input does not start with valid '%PDF-' magic header.",
            status_code=400,
        )
    try:
        return pdfium.PdfDocument(pdf_bytes)
    except Exception as exc:
        raise ImportGuardError(
            "PDF_CORRUPT",
            f"Unable to open PDF document: {exc}",
            status_code=400,
        ) from exc


def extract_page_label(doc: pdfium.PdfDocument, page_index: int) -> tuple[str, bool]:
    """Return `(page_label, is_fallback)` keeping printed page labels separate from 0-based page_index."""
    try:
        label = doc.get_page_label(page_index)
    except Exception:
        label = None

    if isinstance(label, str) and label.strip():
        return label.strip(), False
    return str(page_index + 1), True


def get_page_geometry(doc: pdfium.PdfDocument, page_index: int) -> PageGeometry:
    """Read physical page_index, printed page_label, rotation, oriented dimensions, and raw media bbox."""
    page = doc[page_index]
    try:
        width, height = page.get_size()
        rotation = int(page.get_rotation()) % 360
        media_bbox = tuple(float(v) for v in page.get_bbox())
        page_label, is_fallback = extract_page_label(doc, page_index)
        return PageGeometry(
            page_index=page_index,
            page_label=page_label,
            label_is_fallback=is_fallback,
            width=float(width),
            height=float(height),
            rotation=rotation,
            media_bbox=(media_bbox[0], media_bbox[1], media_bbox[2], media_bbox[3]),
        )
    finally:
        page.close()


def _map_point_to_oriented_top_left(u: float, v: float, rotation: int) -> tuple[float, float]:
    """Map unrotated bottom-left fractional coordinates (u, v) to oriented top-left (nx, ny)."""
    rot = rotation % 360
    if rot == 0:
        return (u, 1.0 - v)
    if rot == 90:
        return (v, u)
    if rot == 180:
        return (1.0 - u, v)
    if rot == 270:
        return (1.0 - v, 1.0 - u)
    return (u, 1.0 - v)


def pdf_rect_to_bbox_norm(
    rect: tuple[float, float, float, float],
    media_bbox: tuple[float, float, float, float],
    rotation: int = 0,
) -> tuple[float, float, float, float] | None:
    """Convert unrotated PDF user-space `(left, bottom, right, top)` to oriented normalized top-left `[x0, y0, x1, y1]`.

    Returns `None` if the resulting box is degenerate (zero/negative area after clamping).
    """
    left, bottom, right, top = rect
    bx0, by0, bx1, by1 = media_bbox
    page_w = bx1 - bx0
    page_h = by1 - by0
    if page_w <= 0.0 or page_h <= 0.0:
        return None

    u0 = (left - bx0) / page_w
    v0 = (bottom - by0) / page_h
    u1 = (right - bx0) / page_w
    v1 = (top - by0) / page_h

    nx_a, ny_a = _map_point_to_oriented_top_left(u0, v0, rotation)
    nx_b, ny_b = _map_point_to_oriented_top_left(u1, v1, rotation)

    x0 = max(0.0, min(1.0, min(nx_a, nx_b)))
    y0 = max(0.0, min(1.0, min(ny_a, ny_b)))
    x1 = max(0.0, min(1.0, max(nx_a, nx_b)))
    y1 = max(0.0, min(1.0, max(ny_a, ny_b)))

    if (x1 - x0) < 1e-5 or (y1 - y0) < 1e-5:
        return None

    return (round(x0, 6), round(y0, 6), round(x1, 6), round(y1, 6))


def render_page_webp(
    pdf_bytes: bytes,
    page_index: int,
    dpi: int = 150,
    *,
    quality: int = 82,
) -> tuple[bytes, int, int, int]:
    """Render a single oriented PDF page to WebP bytes.

    Returns `(webp_bytes, width_px, height_px, rotation_degrees)`.
    """
    if dpi < 24 or dpi > 600:
        raise ValueError(f"dpi must be between 24 and 600, got {dpi}")
    if page_index < 0:
        raise IndexError(f"page_index must be >= 0, got {page_index}")

    doc = _open_pdf(pdf_bytes)
    try:
        if page_index >= len(doc):
            raise IndexError(
                f"page_index {page_index} out of range for PDF with {len(doc)} pages"
            )
        page = doc[page_index]
        try:
            rotation = int(page.get_rotation()) % 360
            scale = dpi / 72.0
            bitmap = page.render(scale=scale)
            try:
                pil_image = bitmap.to_pil()
                width_px, height_px = pil_image.size
                buffer = io.BytesIO()
                pil_image.save(buffer, format="WEBP", quality=quality, method=4)
                return (buffer.getvalue(), width_px, height_px, rotation)
            finally:
                bitmap.close()
        finally:
            page.close()
    finally:
        doc.close()


def crop_region_webp(
    pdf_bytes: bytes,
    page_index: int,
    bbox_norm: tuple[float, float, float, float],
    dpi: int = 180,
    *,
    quality: int = 85,
) -> bytes:
    """Crop a normalized top-left `[x0, y0, x1, y1]` region on the oriented visible PDF page as WebP.

    Coordinates are safely clamped to `[0.0, 1.0]` and guaranteed to yield at least a 1x1 crop.
    """
    if dpi < 24 or dpi > 600:
        raise ValueError(f"dpi must be between 24 and 600, got {dpi}")
    if page_index < 0:
        raise IndexError(f"page_index must be >= 0, got {page_index}")

    raw_x0, raw_y0, raw_x1, raw_y1 = bbox_norm
    x0 = max(0.0, min(1.0, float(min(raw_x0, raw_x1))))
    x1 = max(0.0, min(1.0, float(max(raw_x0, raw_x1))))
    y0 = max(0.0, min(1.0, float(min(raw_y0, raw_y1))))
    y1 = max(0.0, min(1.0, float(max(raw_y0, raw_y1))))
    if x1 <= x0 or y1 <= y0:
        raise ValueError(f"Degenerate bbox_norm after clamping: {bbox_norm}")

    doc = _open_pdf(pdf_bytes)
    try:
        if page_index >= len(doc):
            raise IndexError(
                f"page_index {page_index} out of range for PDF with {len(doc)} pages"
            )
        page = doc[page_index]
        try:
            scale = dpi / 72.0
            bitmap = page.render(scale=scale)
            try:
                pil_image = bitmap.to_pil()
                img_w, img_h = pil_image.size
                left = max(0, min(img_w - 1, int(math.floor(x0 * img_w))))
                top = max(0, min(img_h - 1, int(math.floor(y0 * img_h))))
                right = max(left + 1, min(img_w, int(math.ceil(x1 * img_w))))
                bottom = max(top + 1, min(img_h, int(math.ceil(y1 * img_h))))
                cropped = pil_image.crop((left, top, right, bottom))
                buffer = io.BytesIO()
                cropped.save(buffer, format="WEBP", quality=quality, method=4)
                return buffer.getvalue()
            finally:
                bitmap.close()
        finally:
            page.close()
    finally:
        doc.close()
