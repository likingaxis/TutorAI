"""Security and limit guard tests (`guards.py`): Zip Slip, Zip Bomb, symlinks, PDF limits."""

from __future__ import annotations

import stat
import zipfile

import pytest

from stem_worker.guards import ImportGuardError, validate_and_extract_zip, validate_pdf_limits
from stem_worker.models import ImportLimits

from .conftest import PdfPageSpec, build_minimal_pdf, build_zip_bytes


def test_zip_valid_extraction_and_macos_metadata_skip() -> None:
    archive_bytes = build_zip_bytes(
        [
            ("lezione1/appunti.md", b"# Lamport\n$C(a) < C(b)$\n"),
            ("__MACOSX/._appunti.md", b"junk"),
            ("lezione1/trascrizione.txt", b"[00:10] Prof: Benvenuti.\n"),
        ]
    )
    result = validate_and_extract_zip(archive_bytes)
    assert len(result.entries) == 2
    assert [e.safe_path for e in result.entries] == [
        "lezione1/appunti.md",
        "lezione1/trascrizione.txt",
    ]
    assert result.entries[0].mime_type == "text/markdown"
    assert any("__MACOSX" in w for w in result.warnings)


@pytest.mark.parametrize(
    "evil_path",
    [
        "../../evil.txt",
        "subdir/../../../evil.txt",
        r"..\..\evil.txt",
        "/etc/passwd",
        r"C:\Windows\System32\evil.dll",
    ],
)
def test_zip_slip_paths_rejected(evil_path: str) -> None:
    archive_bytes = build_zip_bytes([(evil_path, b"malicious")])
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(archive_bytes)
    assert exc_info.value.code == "ZIP_SLIP_DETECTED"
    assert exc_info.value.status_code == 400


def test_zip_symlink_entry_rejected() -> None:
    symlink_mode = (stat.S_IFLNK | 0o777) << 16
    archive_bytes = build_zip_bytes(
        [("link.txt", b"/etc/passwd")],
        external_attrs={"link.txt": symlink_mode},
    )
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(archive_bytes)
    assert exc_info.value.code == "ZIP_SYMLINK_REJECTED"


def test_zip_nested_archive_rejected_by_extension_and_magic() -> None:
    inner = build_zip_bytes([("inside.txt", b"hello")])
    outer_ext = build_zip_bytes([("nested.zip", inner)])
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(outer_ext)
    assert exc_info.value.code == "ZIP_NESTED_ARCHIVE_REJECTED"

    outer_disguised = build_zip_bytes([("disguised.bin", inner)])
    with pytest.raises(ImportGuardError) as exc_info_magic:
        validate_and_extract_zip(outer_disguised)
    assert exc_info_magic.value.code == "ZIP_NESTED_ARCHIVE_REJECTED"


def test_zip_bomb_streaming_uncompressed_limit_rejected() -> None:
    # 512 KiB of zeroes compresses to < 1 KiB with DEFLATE, exceeding a 64 KiB cap during streaming read.
    bomb_payload = b"0" * (512 * 1024)
    archive_bytes = build_zip_bytes(
        [("bomb.txt", bomb_payload)],
        compression=zipfile.ZIP_DEFLATED,
    )
    assert len(archive_bytes) < 4096

    tight_limits = ImportLimits(max_zip_uncompressed_bytes=64 * 1024)
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(archive_bytes, limits=tight_limits)
    assert exc_info.value.code == "ZIP_UNCOMPRESSED_LIMIT_EXCEEDED"
    assert exc_info.value.status_code == 413

    # Multi-file cumulative bomb: each member is small (20 KiB) but cumulative expanded size (100 KiB) exceeds 64 KiB.
    multi_entries = [(f"part_{i}.txt", b"A" * (20 * 1024)) for i in range(5)]
    multi_zip = build_zip_bytes(multi_entries, compression=zipfile.ZIP_DEFLATED)
    with pytest.raises(ImportGuardError) as exc_multi:
        validate_and_extract_zip(multi_zip, limits=tight_limits)
    assert exc_multi.value.code == "ZIP_UNCOMPRESSED_LIMIT_EXCEEDED"
    assert exc_multi.value.status_code == 413

    # Spoofed header claiming uncompressed_size = 1 byte is rejected (never trusted or extracted).
    spoofed = bytearray(archive_bytes)
    fake_size_le = (1).to_bytes(4, "little")
    assert spoofed[0:4] == b"PK\x03\x04"
    spoofed[22:26] = fake_size_le
    cd_offset = spoofed.index(b"PK\x01\x02")
    spoofed[cd_offset + 24 : cd_offset + 28] = fake_size_le

    with pytest.raises(ImportGuardError) as exc_spoofed:
        validate_and_extract_zip(bytes(spoofed), limits=tight_limits)
    assert exc_spoofed.value.code in ("ZIP_UNCOMPRESSED_LIMIT_EXCEEDED", "ZIP_CORRUPT")


def test_zip_max_files_limit_rejected() -> None:
    entries = [(f"file_{i}.txt", b"x") for i in range(6)]
    archive_bytes = build_zip_bytes(entries)
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(archive_bytes, limits=ImportLimits(max_zip_files=5))
    assert exc_info.value.code == "ZIP_MAX_FILES_EXCEEDED"
    assert exc_info.value.status_code == 413


def test_zip_invalid_magic_rejected() -> None:
    with pytest.raises(ImportGuardError) as exc_info:
        validate_and_extract_zip(b"NOT A ZIP ARCHIVE")
    assert exc_info.value.code == "INVALID_MAGIC_BYTES"


def test_pdf_limits_magic_pages_and_megapixels() -> None:
    with pytest.raises(ImportGuardError) as bad_magic:
        validate_pdf_limits(b"<html>not a pdf</html>")
    assert bad_magic.value.code == "PDF_INVALID_HEADER"

    with pytest.raises(ImportGuardError) as corrupt:
        validate_pdf_limits(b"%PDF-1.4\nthis is completely broken")
    assert corrupt.value.code == "PDF_CORRUPT"

    three_page_pdf = build_minimal_pdf(
        [
            PdfPageSpec(lines=[(72, 700, "Page 1 content")]),
            PdfPageSpec(lines=[(72, 700, "Page 2 content")]),
            PdfPageSpec(lines=[(72, 700, "Page 3 content")]),
        ]
    )
    ok_summary = validate_pdf_limits(three_page_pdf, limits=ImportLimits(max_pdf_pages=5))
    assert ok_summary.page_count == 3
    assert ok_summary.estimated_megapixels > 0

    with pytest.raises(ImportGuardError) as too_many_pages:
        validate_pdf_limits(three_page_pdf, limits=ImportLimits(max_pdf_pages=2))
    assert too_many_pages.value.code == "PDF_MAX_PAGES_EXCEEDED"
    assert too_many_pages.value.status_code == 413

    with pytest.raises(ImportGuardError) as too_many_mp:
        validate_pdf_limits(three_page_pdf, limits=ImportLimits(max_total_megapixels=1.0))
    assert too_many_mp.value.code == "PDF_MAX_MEGAPIXELS_EXCEEDED"
    assert too_many_mp.value.status_code == 413
