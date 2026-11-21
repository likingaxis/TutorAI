"""Safe import guards for ZIP archives and PDF documents (anti Zip Slip, Zip Bomb, PDF bombs)."""

from __future__ import annotations

import io
import mimetypes
import posixpath
import re
import stat
import zipfile
import zlib
from dataclasses import dataclass, field

import pypdfium2 as pdfium

from .models import ImportLimits

ZIP_MAGIC_PREFIXES = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
PDF_MAGIC_PREFIX = b"%PDF-"
_DRIVE_LETTER_RE = re.compile(r"^[A-Za-z]:")
_READ_CHUNK_SIZE = 65_536


class ImportGuardError(Exception):
    """Typed safety error raised when an uploaded file violates import invariants."""

    def __init__(self, code: str, message: str, *, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code

    def to_dict(self) -> dict[str, str]:
        return {"code": self.code, "detail": self.message}


@dataclass(slots=True)
class ValidatedZipEntry:
    """Single validated file extracted safely in memory from a ZIP archive."""

    safe_path: str
    filename: str
    size_bytes: int
    mime_type: str
    content: bytes


@dataclass(slots=True)
class ValidatedZipArchive:
    """Validated extraction result for a ZIP archive."""

    entries: list[ValidatedZipEntry] = field(default_factory=list)
    total_uncompressed_bytes: int = 0
    warnings: list[str] = field(default_factory=list)


@dataclass(slots=True)
class PdfValidationSummary:
    """Validated PDF metrics computed before expensive parsing or rendering."""

    page_count: int
    estimated_megapixels: float
    page_dimensions: list[tuple[float, float]] = field(default_factory=list)


def _guess_mime_type(filename: str, content: bytes) -> str:
    if content.startswith(PDF_MAGIC_PREFIX):
        return "application/pdf"
    lower = filename.lower()
    if lower.endswith((".md", ".markdown")):
        return "text/markdown"
    if lower.endswith((".txt", ".vtt", ".srt", ".transcript")):
        return "text/plain"
    if lower.endswith(".pdf"):
        return "application/pdf"
    guessed, _ = mimetypes.guess_type(filename)
    return guessed or "application/octet-stream"


def _validate_zip_member_path(raw_name: str) -> str:
    """Validate and normalize an archive entry path, blocking Zip Slip traversal."""
    if not raw_name or "\x00" in raw_name:
        raise ImportGuardError(
            "ZIP_SLIP_DETECTED",
            f"Archive entry contains empty or NUL path: {raw_name!r}",
            status_code=400,
        )

    normalized_slashes = raw_name.replace("\\", "/")

    if (
        normalized_slashes.startswith("/")
        or normalized_slashes.startswith("//")
        or _DRIVE_LETTER_RE.match(normalized_slashes)
    ):
        raise ImportGuardError(
            "ZIP_SLIP_DETECTED",
            f"Archive entry uses an absolute or drive-prefixed path: {raw_name!r}",
            status_code=400,
        )

    raw_parts = [part for part in normalized_slashes.split("/") if part != ""]
    if any(part == ".." for part in raw_parts):
        raise ImportGuardError(
            "ZIP_SLIP_DETECTED",
            f"Archive entry attempts directory traversal ('..'): {raw_name!r}",
            status_code=400,
        )

    cleaned_parts = [part for part in raw_parts if part != "."]
    safe_path = posixpath.normpath("/".join(cleaned_parts)) if cleaned_parts else ""
    if not safe_path or safe_path == "." or safe_path.startswith("../") or safe_path == "..":
        raise ImportGuardError(
            "ZIP_SLIP_DETECTED",
            f"Archive entry resolves outside extraction root: {raw_name!r}",
            status_code=400,
        )
    return safe_path


def _check_zip_entry_mode(info: zipfile.ZipInfo) -> None:
    """Reject symlinks and special filesystem entries embedded in ZIP metadata."""
    unix_mode = info.external_attr >> 16
    if unix_mode == 0:
        return
    if stat.S_ISLNK(unix_mode):
        raise ImportGuardError(
            "ZIP_SYMLINK_REJECTED",
            f"Symbolic link entry is forbidden in ZIP archives: {info.filename!r}",
            status_code=400,
        )
    if (
        stat.S_ISFIFO(unix_mode)
        or stat.S_ISBLK(unix_mode)
        or stat.S_ISCHR(unix_mode)
        or stat.S_ISSOCK(unix_mode)
    ):
        raise ImportGuardError(
            "ZIP_SPECIAL_FILE_REJECTED",
            f"Special filesystem entry is forbidden in ZIP archives: {info.filename!r}",
            status_code=400,
        )


def validate_and_extract_zip(
    zip_bytes: bytes,
    limits: ImportLimits | None = None,
    *,
    allow_nested_zip: bool = False,
) -> ValidatedZipArchive:
    """Safely validate and extract a ZIP archive in memory with streaming byte limits.

    Defends against:
    - Invalid magic bytes / corrupt archives
    - Zip Slip (`..`, absolute paths, Windows drive letters, backslashes)
    - Symlink / special file entries
    - Nested ZIP archives (blocked by default)
    - File-count bombs (`max_zip_files`)
    - Zip bombs via streaming read enforcing `max_zip_uncompressed_bytes` without
      blindly trusting ZIP header declared sizes.
    """
    active_limits = limits or ImportLimits()

    if len(zip_bytes) < 4 or not zip_bytes.startswith(ZIP_MAGIC_PREFIXES):
        raise ImportGuardError(
            "INVALID_MAGIC_BYTES",
            "Input does not have a valid ZIP magic header.",
            status_code=400,
        )

    entries: list[ValidatedZipEntry] = []
    warnings: list[str] = []
    total_uncompressed = 0

    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), mode="r")
    except (zipfile.BadZipFile, OSError, ValueError) as exc:
        raise ImportGuardError(
            "ZIP_CORRUPT",
            f"Corrupt or unreadable ZIP archive: {exc}",
            status_code=400,
        ) from exc

    with zf:
        for info in zf.infolist():
            # Always check symlinks and path traversal BEFORE skipping any directory or metadata entry.
            _check_zip_entry_mode(info)
            if info.is_dir():
                if info.filename.strip("/\\"):
                    _validate_zip_member_path(info.filename)
                continue

            safe_path = _validate_zip_member_path(info.filename)
            basename = posixpath.basename(safe_path)

            if safe_path.startswith("__MACOSX/") or basename in {".DS_Store", "Thumbs.db"} or basename.startswith("._"):
                warnings.append(f"Skipped OS metadata entry: {safe_path}")
                continue

            if not allow_nested_zip and basename.lower().endswith(".zip"):
                raise ImportGuardError(
                    "ZIP_NESTED_ARCHIVE_REJECTED",
                    f"Nested ZIP archive is not allowed: {safe_path}",
                    status_code=400,
                )

            if len(entries) + 1 > active_limits.max_zip_files:
                raise ImportGuardError(
                    "ZIP_MAX_FILES_EXCEEDED",
                    f"ZIP archive exceeds maximum allowed file count ({active_limits.max_zip_files}).",
                    status_code=413,
                )

            # Stream-decompress in bounded chunks so spoofed ZIP header sizes cannot bypass limits
            # and we never expand more than max_zip_uncompressed_bytes + 1 bytes in memory.
            chunks: list[bytes] = []
            entry_bytes = 0
            try:
                with zf.open(info, mode="r") as member_stream:
                    while True:
                        remaining = active_limits.max_zip_uncompressed_bytes - total_uncompressed
                        read_size = min(_READ_CHUNK_SIZE, remaining + 1)
                        chunk = member_stream.read(read_size)
                        if not chunk:
                            break
                        chunk_len = len(chunk)
                        total_uncompressed += chunk_len
                        entry_bytes += chunk_len
                        if total_uncompressed > active_limits.max_zip_uncompressed_bytes:
                            raise ImportGuardError(
                                "ZIP_UNCOMPRESSED_LIMIT_EXCEEDED",
                                (
                                    f"ZIP uncompressed content exceeds limit of "
                                    f"{active_limits.max_zip_uncompressed_bytes} bytes "
                                    f"(aborted while reading {safe_path!r})."
                                ),
                                status_code=413,
                            )
                        chunks.append(chunk)
            except ImportGuardError:
                raise
            except (zipfile.BadZipFile, zlib.error, RuntimeError, EOFError) as exc:
                raise ImportGuardError(
                    "ZIP_CORRUPT",
                    f"Failed while decompressing entry {safe_path!r}: {exc}",
                    status_code=400,
                ) from exc

            content = b"".join(chunks)

            if not allow_nested_zip and len(content) >= 4 and content.startswith(ZIP_MAGIC_PREFIXES):
                raise ImportGuardError(
                    "ZIP_NESTED_ARCHIVE_REJECTED",
                    f"Nested ZIP payload detected via magic bytes in entry: {safe_path}",
                    status_code=400,
                )

            mime_type = _guess_mime_type(basename, content)
            entries.append(
                ValidatedZipEntry(
                    safe_path=safe_path,
                    filename=basename,
                    size_bytes=entry_bytes,
                    mime_type=mime_type,
                    content=content,
                )
            )

    return ValidatedZipArchive(
        entries=entries,
        total_uncompressed_bytes=total_uncompressed,
        warnings=warnings,
    )


def validate_pdf_limits(
    pdf_bytes: bytes,
    limits: ImportLimits | None = None,
    *,
    target_dpi: int = 150,
) -> PdfValidationSummary:
    """Validate PDF magic header, page count, and estimated cumulative megapixels at target DPI."""
    active_limits = limits or ImportLimits()

    if len(pdf_bytes) < len(PDF_MAGIC_PREFIX) or not pdf_bytes.startswith(PDF_MAGIC_PREFIX):
        raise ImportGuardError(
            "PDF_INVALID_HEADER",
            "Input does not start with valid '%PDF-' magic header.",
            status_code=400,
        )

    if target_dpi <= 0:
        raise ValueError(f"target_dpi must be positive, got {target_dpi}")

    try:
        doc = pdfium.PdfDocument(pdf_bytes)
    except Exception as exc:  # pypdfium2 raises PdfiumError / ValueError on corrupt payloads
        raise ImportGuardError(
            "PDF_CORRUPT",
            f"Unable to open PDF document: {exc}",
            status_code=400,
        ) from exc

    try:
        page_count = len(doc)
        if page_count == 0:
            raise ImportGuardError(
                "PDF_EMPTY",
                "PDF document contains zero pages.",
                status_code=400,
            )

        if page_count > active_limits.max_pdf_pages:
            raise ImportGuardError(
                "PDF_MAX_PAGES_EXCEEDED",
                (
                    f"PDF has {page_count} pages, exceeding the limit of "
                    f"{active_limits.max_pdf_pages} pages."
                ),
                status_code=413,
            )

        scale = target_dpi / 72.0
        total_megapixels = 0.0
        dimensions: list[tuple[float, float]] = []

        for idx in range(page_count):
            width_pt, height_pt = doc.get_page_size(idx)
            dimensions.append((float(width_pt), float(height_pt)))
            px_w = max(0.0, float(width_pt)) * scale
            px_h = max(0.0, float(height_pt)) * scale
            total_megapixels += (px_w * px_h) / 1_000_000.0
            if total_megapixels > active_limits.max_total_megapixels:
                raise ImportGuardError(
                    "PDF_MAX_MEGAPIXELS_EXCEEDED",
                    (
                        f"Estimated PDF raster size ({total_megapixels:.2f} MP at {target_dpi} DPI) "
                        f"exceeds cumulative limit of {active_limits.max_total_megapixels:.2f} MP."
                    ),
                    status_code=413,
                )

        return PdfValidationSummary(
            page_count=page_count,
            estimated_megapixels=round(total_megapixels, 3),
            page_dimensions=dimensions,
        )
    finally:
        doc.close()
