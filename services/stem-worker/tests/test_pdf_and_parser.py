"""Tests for PDF rendering/cropping (`pdf_renderer.py`) and parsers (`parser_provider.py`)."""

from __future__ import annotations

import io

import httpx
from PIL import Image

from stem_worker.parser_provider import (
    MarkdownTranscriptParser,
    NativeDigitalPdfParser,
    OllamaVlmOcrProvider,
    parse_zip_archive,
)
from stem_worker.pdf_renderer import crop_region_webp, render_page_webp

from .conftest import PdfPageSpec, build_minimal_pdf, build_zip_bytes


def test_render_page_webp_and_crop_region_with_rotation() -> None:
    pdf_bytes = build_minimal_pdf(
        [
            PdfPageSpec(
                width=612,
                height=792,
                rotation=0,
                lines=[(72, 700, "Lamport Logical Clocks: C(a) < C(b)")],
            ),
            PdfPageSpec(
                width=612,
                height=792,
                rotation=90,
                lines=[(72, 700, "Rotated Slide Landscape")],
            ),
        ]
    )

    webp0, w0, h0, rot0 = render_page_webp(pdf_bytes, 0, dpi=150)
    assert rot0 == 0
    assert h0 > w0
    img0 = Image.open(io.BytesIO(webp0))
    assert img0.format == "WEBP"
    assert img0.size == (w0, h0)

    webp1, w1, h1, rot1 = render_page_webp(pdf_bytes, 1, dpi=150)
    assert rot1 == 90
    assert w1 > h1
    img1 = Image.open(io.BytesIO(webp1))
    assert img1.format == "WEBP"
    assert img1.size == (w1, h1)

    # Normalized top-left crop (upper-left quarter) + safe clamping for out-of-range edges
    crop_bytes = crop_region_webp(pdf_bytes, 0, (-0.1, 0.0, 0.5, 0.25), dpi=180)
    crop_img = Image.open(io.BytesIO(crop_bytes))
    assert crop_img.format == "WEBP"
    assert crop_img.width > 100
    assert crop_img.height > 100
    assert crop_img.width < int(w0 * (180 / 150))


def test_native_pdf_parser_labels_reliability_and_symbolic_tokens() -> None:
    pdf_bytes = build_minimal_pdf(
        [
            # Page 0 (printed label "iv"): clean digital slide -> verified_region
            PdfPageSpec(
                lines=[
                    (72, 720, "Lamport Logical Clocks"),
                    (72, 680, "If a -> b then C(a) < C(b), never C(a) > C(b)."),
                ]
            ),
            # Page 1 (printed label "1"): blank/scanned page -> page_only
            PdfPageSpec(lines=[]),
            # Page 2 (printed label "2"): dense vector paths -> text_ok_region_uncertain
            PdfPageSpec(
                lines=[
                    (72, 720, "Vector Diagram Slide"),
                    (72, 680, "State transitions x <= y and p || q."),
                ],
                rect_paths=100,
            ),
        ],
        page_labels={0: "iv", 1: "1", 2: "2"},
    )

    parser = NativeDigitalPdfParser()
    manifest = parser.parse(pdf_bytes, source_name="lamport_slides.pdf", role="slide")

    assert manifest.source_name == "lamport_slides.pdf"
    assert manifest.stats.page_count == 3
    assert [p.page_index for p in manifest.pages] == [0, 1, 2]
    assert [p.page_label for p in manifest.pages] == ["iv", "1", "2"]

    # Honest reliability grading
    assert manifest.pages[0].reliability == "verified_region"
    assert manifest.pages[1].reliability == "page_only"
    assert manifest.pages[2].reliability == "text_ok_region_uncertain"

    # Page 0 verified regions have normalized top-left bboxes in [0, 1] and symbolic tokens
    p0_regions = manifest.regions_for_page(0)
    assert p0_regions
    assert all(r.reliability == "verified_region" for r in p0_regions)
    for r in p0_regions:
        x0, y0, x1, y1 = r.bbox_norm
        assert 0.0 <= x0 < x1 <= 1.0
        assert 0.0 <= y0 < y1 <= 1.0

    p0_passages = manifest.passages_for_page(0)
    combined_sym = " ".join(p.symbolic_tokens for p in p0_passages)
    assert "SYM_ARROW" in combined_sym
    assert "SYM_LT" in combined_sym
    assert "SYM_GT" in combined_sym

    # Page 1 has full-page page_only fallback region and warning
    p1_regions = manifest.regions_for_page(1)
    assert len(p1_regions) == 1
    assert p1_regions[0].reliability == "page_only"
    assert p1_regions[0].bbox_norm == (0.0, 0.0, 1.0, 1.0)
    assert any("page_only" in w for w in manifest.warnings)

    # Page 2 keeps searchable text/symbolic tokens but flags text_ok_region_uncertain
    p2_passages = manifest.passages_for_page(2)
    assert p2_passages
    assert all(p.reliability == "text_ok_region_uncertain" for p in p2_passages)
    assert "SYM_LE" in " ".join(p.symbolic_tokens for p in p2_passages)
    assert "SYM_PARALLEL" in " ".join(p.symbolic_tokens for p in p2_passages)
    assert any("text_ok_region_uncertain" in w for w in manifest.warnings)


def test_markdown_transcript_parser_hierarchy_code_latex_and_timestamps() -> None:
    sample_md = """# Sistemi Distribuiti

## Clock di Lamport

Se $a \\to b$ allora $C(a) < C(b)$.

$$
C_j \\leftarrow \\max(C_j, t_m) + 1
$$

```python
# This comment must NOT become a Markdown heading
def tick(clock: int) -> int:
    return clock + 1
```

### Estratto Trascrizione

[00:12] Prof: Ricordate che C(a) < C(b) non implica causalità!
[01:05:30] Studente: Quindi servono i vector clock per a || b?
"""
    parser = MarkdownTranscriptParser()
    manifest = parser.parse(
        sample_md.encode("utf-8"),
        source_name="lezione_04.md",
        mime_type="text/markdown",
        role="trascrizione",
    )

    assert len(manifest.sections) == 1
    root = manifest.sections[0]
    assert root.title == "Sistemi Distribuiti"
    assert len(root.children) == 1
    assert root.children[0].title == "Clock di Lamport"
    assert len(root.children[0].children) == 1
    assert root.children[0].children[0].title == "Estratto Trascrizione"

    kinds = [p.kind for p in manifest.passages]
    assert "formula" in kinds
    assert "code" in kinds
    assert kinds.count("transcript_segment") == 2

    # Ensure `# This comment` inside code fence was not treated as a section
    all_titles = [
        root.title,
        root.children[0].title,
        root.children[0].children[0].title,
    ]
    assert not any("This comment" in t for t in all_titles)

    formula_passages = [p for p in manifest.passages if p.kind == "formula"]
    assert formula_passages
    assert "SYM_ASSIGN" in formula_passages[0].symbolic_tokens

    ts_passages = [p for p in manifest.passages if p.kind == "transcript_segment"]
    assert ts_passages[0].timestamp == "00:12"
    assert ts_passages[0].speaker == "Prof"
    assert "SYM_LT" in ts_passages[0].symbolic_tokens
    assert ts_passages[1].timestamp == "01:05:30"
    assert ts_passages[1].speaker == "Studente"
    assert "SYM_PARALLEL" in ts_passages[1].symbolic_tokens


def test_ollama_vlm_ocr_provider_marks_text_ok_region_uncertain() -> None:
    scanned_pdf = build_minimal_pdf([PdfPageSpec(lines=[])])  # page_only natively
    captured_requests: list[httpx.Request] = []

    def mock_handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": r"Teorema: se $a \to b$ allora $C(a) < C(b)$."
                        }
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(mock_handler))
    try:
        provider = OllamaVlmOcrProvider(
            base_url="http://127.0.0.1:11434/v1",
            model="qwen2.5vl:7b",
            http_client=client,
        )
        manifest = provider.parse(scanned_pdf, source_name="scanned.pdf", role="slide")
    finally:
        client.close()

    assert len(captured_requests) == 1
    assert captured_requests[0].url.path == "/v1/chat/completions"
    assert manifest.parser_provider == "local_ollama_vlm"
    assert manifest.pages[0].reliability == "text_ok_region_uncertain"
    assert len(manifest.passages) == 1
    assert manifest.passages[0].reliability == "text_ok_region_uncertain"
    assert manifest.passages[0].kind == "ocr_block"
    assert "SYM_LT" in manifest.passages[0].symbolic_tokens
    assert manifest.regions[0].reliability == "text_ok_region_uncertain"
    assert manifest.regions[0].bbox_norm == (0.0, 0.0, 1.0, 1.0)


def test_parse_zip_archive_combines_pdf_and_markdown() -> None:
    pdf_bytes = build_minimal_pdf([PdfPageSpec(lines=[(72, 700, "Analisi 1: x^2 - 1 = (x-1)(x+1)")])])
    md_bytes = b"# Esercizi\nVerificare $x / x = 1$ con $x \\neq 0$.\n"
    zip_bytes = build_zip_bytes([("slide.pdf", pdf_bytes), ("note.md", md_bytes)])

    bundle = parse_zip_archive(zip_bytes, archive_name="corso.zip")
    assert bundle.file_count == 2
    assert len(bundle.manifests) == 2
    assert {m.source_name for m in bundle.manifests} == {"slide.pdf", "note.md"}
