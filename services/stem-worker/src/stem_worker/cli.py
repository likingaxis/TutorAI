"""Ergonomic CLI for TutorAI STEM Worker (`inspect`, `verify-math`, `serve`)."""

from __future__ import annotations

import argparse
import json
import mimetypes
import re
import sys
from pathlib import Path

from .guards import ImportGuardError, PDF_MAGIC_PREFIX, validate_and_extract_zip
from .math_oracle import verify_math
from .models import ImportLimits, MathVerifyRequest, SectionNode, SourceManifest, SourceRole
from .parser_provider import is_zip_payload, parse_document, parse_zip_archive
from .pdf_renderer import crop_region_webp, render_page_webp

_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9_.-]+")


def _safe_filename(raw: str) -> str:
    return _SAFE_NAME_RE.sub("_", raw).strip("_") or "item"


def _print_sections(nodes: list[SectionNode], indent: int = 0) -> None:
    for node in nodes:
        prefix = "  " * indent + "- "
        print(
            f"{prefix}[L{node.level}] {node.title} "
            f"(pages {node.page_start}..{node.page_end}, passages={len(node.passage_ids)})"
        )
        if node.children:
            _print_sections(node.children, indent + 1)


def _render_pdf_previews(
    pdf_bytes: bytes,
    manifest: SourceManifest,
    render_dir: Path,
    *,
    dpi: int,
    max_pages: int = 20,
) -> list[Path]:
    render_dir.mkdir(parents=True, exist_ok=True)
    stem = _safe_filename(Path(manifest.source_name).stem)
    saved: list[Path] = []

    for page in manifest.pages[:max_pages]:
        webp_bytes, _, _, _ = render_page_webp(pdf_bytes, page.page_index, dpi=dpi)
        safe_label = _safe_filename(page.page_label)
        out_path = render_dir / f"{stem}_p{page.page_index:03d}_lbl-{safe_label}.webp"
        out_path.write_bytes(webp_bytes)
        saved.append(out_path)

        # Also save one verified region crop preview per page when available
        verified_regions = [
            r
            for r in manifest.regions_for_page(page.page_index)
            if r.reliability == "verified_region"
        ]
        if verified_regions:
            crop_bytes = crop_region_webp(
                pdf_bytes, page.page_index, verified_regions[0].bbox_norm, dpi=max(dpi, 180)
            )
            crop_path = render_dir / f"{stem}_p{page.page_index:03d}_crop0.webp"
            crop_path.write_bytes(crop_bytes)
            saved.append(crop_path)

    return saved


def _print_manifest_summary(manifest: SourceManifest, rendered_paths: list[Path]) -> None:
    print(f"=== SourceManifest: {manifest.source_name} ===")
    print(
        f"MIME: {manifest.mime_type} | Role: {manifest.role} | "
        f"Provider: {manifest.parser_provider} ({manifest.parser_version})"
    )
    print(
        f"Stats: pages={manifest.stats.page_count}, sections={manifest.stats.section_count}, "
        f"passages={manifest.stats.passage_count}, regions={manifest.stats.region_count} "
        f"(verified={manifest.stats.verified_region_count}, "
        f"uncertain={manifest.stats.uncertain_region_count}, "
        f"page_only={manifest.stats.page_only_count}), "
        f"est_mp={manifest.stats.estimated_megapixels}, parse_ms={manifest.stats.parse_ms}"
    )

    print("\nPages:")
    for page in manifest.pages:
        print(
            f"  - page_index={page.page_index} | page_label={page.page_label!r} | "
            f"{page.width:.1f}x{page.height:.1f} | rot={page.rotation}deg | "
            f"reliability={page.reliability} | chars={page.text_char_count} "
            f"(imgs={page.image_object_count}, paths={page.path_object_count})"
        )

    if manifest.sections:
        print("\nSections:")
        _print_sections(manifest.sections, indent=1)

    if manifest.passages:
        print(f"\nPassages (showing up to 10 of {len(manifest.passages)}):")
        for passage in manifest.passages[:10]:
            snippet = passage.text.replace("\n", " ")
            if len(snippet) > 120:
                snippet = snippet[:117] + "..."
            sym_snippet = passage.symbolic_tokens
            if len(sym_snippet) > 120:
                sym_snippet = sym_snippet[:117] + "..."
            meta_parts = [f"p{passage.page_index}", passage.kind, passage.reliability]
            if passage.timestamp:
                meta_parts.append(f"ts={passage.timestamp}")
            if passage.speaker:
                meta_parts.append(f"speaker={passage.speaker}")
            print(f"  - [{', '.join(meta_parts)}] {snippet}")
            if sym_snippet:
                print(f"      symbolic: {sym_snippet}")

    if manifest.warnings:
        print("\nWarnings:")
        for warning in manifest.warnings:
            print(f"  ! {warning}")

    if rendered_paths:
        print(f"\nRendered WebP previews ({len(rendered_paths)} files):")
        for path in rendered_paths:
            print(f"  -> {path}")


def _cmd_inspect(args: argparse.Namespace) -> int:
    file_path = Path(args.file_path).resolve()
    if not file_path.is_file():
        print(f"Error: file not found: {file_path}", file=sys.stderr)
        return 2

    raw_bytes = file_path.read_bytes()
    guessed_mime, _ = mimetypes.guess_type(str(file_path))
    mime_type = guessed_mime or "application/octet-stream"
    limits = ImportLimits.from_env()
    render_dir = Path(args.render_dir).resolve() if args.render_dir else (file_path.parent / "_out")
    role: SourceRole = args.role

    try:
        if is_zip_payload(file_path.name, mime_type, raw_bytes):
            zip_result = parse_zip_archive(
                raw_bytes,
                archive_name=file_path.name,
                role=role,
                limits=limits,
                ocr_mode=args.ocr_mode,
            )
            rendered_by_source: dict[str, list[Path]] = {}
            if not args.no_render:
                archive = validate_and_extract_zip(raw_bytes, limits)
                entry_map = {e.safe_path: e.content for e in archive.entries}
                for manifest in zip_result.manifests:
                    payload = entry_map.get(manifest.source_name, b"")
                    if payload.startswith(PDF_MAGIC_PREFIX):
                        rendered_by_source[manifest.source_name] = _render_pdf_previews(
                            payload, manifest, render_dir, dpi=args.dpi
                        )

            if args.json:
                print(zip_result.model_dump_json(indent=2))
            else:
                print(
                    f"=== ZIP Archive: {zip_result.archive_name} "
                    f"(files={zip_result.file_count}, bytes={zip_result.total_uncompressed_bytes}) ==="
                )
                for warning in zip_result.warnings:
                    print(f"  ! {warning}")
                for manifest in zip_result.manifests:
                    print()
                    _print_manifest_summary(
                        manifest, rendered_by_source.get(manifest.source_name, [])
                    )
            return 0

        manifest = parse_document(
            raw_bytes,
            source_name=file_path.name,
            mime_type=mime_type,
            role=role,
            limits=limits,
            ocr_mode=args.ocr_mode,
        )
        rendered: list[Path] = []
        if not args.no_render and raw_bytes.startswith(PDF_MAGIC_PREFIX):
            rendered = _render_pdf_previews(raw_bytes, manifest, render_dir, dpi=args.dpi)

        if args.json:
            print(manifest.model_dump_json(indent=2))
        else:
            _print_manifest_summary(manifest, rendered)
        return 0
    except ImportGuardError as exc:
        if args.json:
            print(json.dumps(exc.to_dict(), indent=2))
        else:
            print(f"ImportGuardError [{exc.code}]: {exc.message}", file=sys.stderr)
        return 1


def _cmd_verify_math(args: argparse.Namespace) -> int:
    variables: dict[str, str] = {}
    for entry in args.var or []:
        if "=" not in entry:
            print(f"Invalid --var specification {entry!r}; expected name=assumption (e.g. x=real).", file=sys.stderr)
            return 2
        name, assumption = entry.split("=", 1)
        variables[name.strip()] = assumption.strip()

    try:
        request = MathVerifyRequest(
            student_latex=args.student,
            expected_latex=args.expected,
            variables=variables,
            domain_constraints=args.constraint or [],
            check_domain=not args.no_domain,
            timeout_seconds=args.timeout,
        )
    except Exception as exc:
        print(f"Validation error: {exc}", file=sys.stderr)
        return 2

    response = verify_math(request)
    print(response.model_dump_json(indent=2))
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    uvicorn.run("stem_worker.app:app", host=args.host, port=args.port, reload=args.reload)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="stem_worker.cli",
        description="TutorAI STEM Worker CLI — inspect PDF/MD/TXT/ZIP sources and run the SymPy oracle.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    inspect_p = sub.add_parser(
        "inspect",
        help="Parse a PDF, Markdown, TXT/transcript, or ZIP file and render WebP previews.",
    )
    inspect_p.add_argument("file_path", help="Path to PDF, MD, TXT, or ZIP file.")
    inspect_p.add_argument(
        "--render-dir",
        default=None,
        help="Directory to save WebP page/crop previews (defaults to <file_parent>/_out).",
    )
    inspect_p.add_argument(
        "--no-render",
        action="store_true",
        help="Skip saving WebP preview images.",
    )
    inspect_p.add_argument(
        "--role",
        default="dispensa",
        choices=["slide", "trascrizione", "dispensa", "appunti", "esercizi", "temi_esame"],
        help="Source role classification.",
    )
    inspect_p.add_argument(
        "--ocr-mode",
        default=None,
        help="Override OCR_MODE (e.g. local_native, local_ollama_vlm).",
    )
    inspect_p.add_argument("--dpi", type=int, default=150, help="Preview render DPI (default: 150).")
    inspect_p.add_argument("--json", action="store_true", help="Output canonical manifest as JSON.")
    inspect_p.set_defaults(func=_cmd_inspect)

    math_p = sub.add_parser(
        "verify-math",
        help="Verify symbolic equivalence and mathematical domain via the sandboxed SymPy oracle.",
    )
    math_p.add_argument("student", help="Student LaTeX expression.")
    math_p.add_argument("expected", help="Expected LaTeX expression.")
    math_p.add_argument(
        "--constraint",
        action="append",
        default=[],
        help='Domain constraint, repeatable (e.g. --constraint "x != 0").',
    )
    math_p.add_argument(
        "--var",
        action="append",
        default=[],
        help='Variable domain assumption, repeatable (e.g. --var "x=real").',
    )
    math_p.add_argument(
        "--no-domain",
        action="store_true",
        help="Skip domain equality checks (check algebraic equivalence only).",
    )
    math_p.add_argument(
        "--timeout",
        type=float,
        default=2.0,
        help="Hard subprocess compute timeout in seconds (default: 2.0).",
    )
    math_p.set_defaults(func=_cmd_verify_math)

    serve_p = sub.add_parser("serve", help="Run the STEM Worker FastAPI HTTP server.")
    serve_p.add_argument("--host", default="127.0.0.1")
    serve_p.add_argument("--port", type=int, default=8001)
    serve_p.add_argument("--reload", action="store_true")
    serve_p.set_defaults(func=_cmd_serve)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
