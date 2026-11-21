"""CLI tests (`cli.py`) for `inspect` and `verify-math`."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

from stem_worker.cli import main

from .conftest import PdfPageSpec, build_minimal_pdf


def test_cli_inspect_pdf_and_render_previews(tmp_path: Path, capsys) -> None:
    pdf_path = tmp_path / "sample_lecture.pdf"
    pdf_path.write_bytes(
        build_minimal_pdf(
            [
                PdfPageSpec(
                    lines=[
                        (72, 720, "Sistemi Distribuiti"),
                        (72, 680, "Condizione di Lamport: C(a) < C(b)"),
                    ]
                ),
                PdfPageSpec(lines=[]),  # page_only
            ],
            page_labels={0: "i", 1: "1"},
        )
    )
    out_dir = tmp_path / "previews"

    exit_code = main(["inspect", str(pdf_path), "--render-dir", str(out_dir)])
    assert exit_code == 0

    captured = capsys.readouterr()
    assert "sample_lecture.pdf" in captured.out
    assert "page_label='i'" in captured.out
    assert "verified_region" in captured.out
    assert "page_only" in captured.out
    assert "SYM_LT" in captured.out

    webp_files = sorted(out_dir.glob("*.webp"))
    assert len(webp_files) >= 2
    img = Image.open(webp_files[0])
    assert img.format == "WEBP"


def test_cli_inspect_markdown_json(tmp_path: Path, capsys) -> None:
    md_path = tmp_path / "notes.md"
    md_path.write_text("# Analisi\n\nSe $x \\neq 0$ allora $\\frac{x}{x} = 1$.\n", encoding="utf-8")

    exit_code = main(["inspect", str(md_path), "--json"])
    assert exit_code == 0

    data = json.loads(capsys.readouterr().out)
    assert data["source_name"] == "notes.md"
    assert data["parser_provider"] == "markdown_transcript"
    assert any("SYM_NEQ" in p["symbolic_tokens"] for p in data["passages"])


def test_cli_verify_math_with_and_without_constraint(capsys) -> None:
    code1 = main(["verify-math", "x / x", "1"])
    assert code1 == 0
    res1 = json.loads(capsys.readouterr().out)
    assert res1["verdict"] == "errato"
    assert res1["domain_matches"] is False
    assert res1["missing_domain_exclusions"] == ["x = 0"]

    code2 = main(["verify-math", "x / x", "1", "--constraint", "x != 0"])
    assert code2 == 0
    res2 = json.loads(capsys.readouterr().out)
    assert res2["verdict"] == "corretto"
    assert res2["domain_matches"] is True
