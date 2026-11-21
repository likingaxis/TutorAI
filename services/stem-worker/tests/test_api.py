"""FastAPI endpoint integration tests (`app.py`) via Starlette TestClient."""

from __future__ import annotations

import io

from fastapi.testclient import TestClient
from PIL import Image

from stem_worker.app import create_app

from .conftest import PdfPageSpec, build_minimal_pdf, build_zip_bytes


def test_health_and_optional_bearer_auth(monkeypatch) -> None:
    monkeypatch.delenv("STEM_WORKER_TOKEN", raising=False)
    client = TestClient(create_app())

    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["auth_enabled"] is False

    # Enable Bearer token dynamically
    monkeypatch.setenv("STEM_WORKER_TOKEN", "super-secret-token")
    health_authed = client.get("/health")
    assert health_authed.status_code == 200
    assert health_authed.json()["auth_enabled"] is True

    # Missing or wrong token rejected on protected routes
    unauth = client.post(
        "/verify/math",
        json={"student_latex": "x + 1", "expected_latex": "1 + x"},
    )
    assert unauth.status_code == 401

    wrong = client.post(
        "/verify/math",
        headers={"Authorization": "Bearer wrong-token"},
        json={"student_latex": "x + 1", "expected_latex": "1 + x"},
    )
    assert wrong.status_code == 401

    ok = client.post(
        "/verify/math",
        headers={"Authorization": "Bearer super-secret-token"},
        json={"student_latex": "x + 1", "expected_latex": "1 + x"},
    )
    assert ok.status_code == 200
    assert ok.json()["verdict"] == "corretto"


def test_parse_file_pdf_markdown_and_zip_slip_rejection(monkeypatch) -> None:
    monkeypatch.delenv("STEM_WORKER_TOKEN", raising=False)
    client = TestClient(create_app())

    pdf_bytes = build_minimal_pdf(
        [PdfPageSpec(lines=[(72, 700, "Teorema di Lamport: C(a) < C(b)")])]
    )
    pdf_resp = client.post(
        "/parse/file",
        files={"file": ("slides.pdf", pdf_bytes, "application/pdf")},
        data={"role": "slide"},
    )
    assert pdf_resp.status_code == 200
    manifest = pdf_resp.json()
    assert manifest["source_name"] == "slides.pdf"
    assert manifest["stats"]["page_count"] == 1
    assert any("SYM_LT" in p["symbolic_tokens"] for p in manifest["passages"])

    md_resp = client.post(
        "/parse/file",
        files={"file": ("notes.md", b"# Titolo\n$a \\parallel b$\n", "text/markdown")},
        data={"role": "appunti"},
    )
    assert md_resp.status_code == 200
    assert md_resp.json()["parser_provider"] == "markdown_transcript"

    evil_zip = build_zip_bytes([("../../evil.txt", b"pwn")])
    zip_resp = client.post(
        "/parse/file",
        files={"file": ("evil.zip", evil_zip, "application/zip")},
    )
    assert zip_resp.status_code == 400
    assert zip_resp.json()["code"] == "ZIP_SLIP_DETECTED"


def test_render_crop_full_page_and_normalized_bbox(monkeypatch) -> None:
    monkeypatch.delenv("STEM_WORKER_TOKEN", raising=False)
    client = TestClient(create_app())
    pdf_bytes = build_minimal_pdf([PdfPageSpec(lines=[(72, 700, "Crop target formula")])])

    full_resp = client.post(
        "/render/crop",
        files={"file": ("doc.pdf", pdf_bytes, "application/pdf")},
        data={"page_index": "0", "dpi": "120"},
    )
    assert full_resp.status_code == 200
    assert full_resp.headers["content-type"] == "image/webp"
    full_img = Image.open(io.BytesIO(full_resp.content))
    assert full_img.format == "WEBP"

    crop_resp = client.post(
        "/render/crop",
        files={"file": ("doc.pdf", pdf_bytes, "application/pdf")},
        data={
            "page_index": "0",
            "x0": "0.05",
            "y0": "0.05",
            "x1": "0.60",
            "y1": "0.35",
            "dpi": "180",
        },
    )
    assert crop_resp.status_code == 200
    assert crop_resp.headers["content-type"] == "image/webp"
    crop_img = Image.open(io.BytesIO(crop_resp.content))
    assert crop_img.format == "WEBP"
    assert crop_img.width > 50 and crop_img.height > 50


def test_verify_math_endpoint(monkeypatch) -> None:
    monkeypatch.delenv("STEM_WORKER_TOKEN", raising=False)
    client = TestClient(create_app())

    resp_mismatch = client.post(
        "/verify/math",
        json={"student_latex": "x / x", "expected_latex": "1"},
    )
    assert resp_mismatch.status_code == 200
    data = resp_mismatch.json()
    assert data["verdict"] == "errato"
    assert data["equivalent_algebraically"] is True
    assert data["domain_matches"] is False
    assert data["missing_domain_exclusions"] == ["x = 0"]

    resp_ok = client.post(
        "/verify/math",
        json={
            "student_latex": "x / x",
            "expected_latex": "1",
            "domain_constraints": ["x != 0"],
        },
    )
    assert resp_ok.status_code == 200
    assert resp_ok.json()["verdict"] == "corretto"
