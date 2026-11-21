# TutorAI STEM Worker (`services/stem-worker`)

Python FastAPI microservice and CLI implementing TutorAI v3 Layer 1:
- **Safe import guards** (`guards.py`): magic byte checks, Zip Slip & symlink protection, streaming uncompressed byte limit (anti Zip Bomb), PDF page & cumulative megapixel caps.
- **PDF rendering & cropping** (`pdf_renderer.py`): `pypdfium2` + Pillow oriented WebP rendering, normalized top-left `[x0, y0, x1, y1]` region cropping, separate physical `page_index` vs printed `page_label`.
- **Pluggable `DocumentParserProvider`** (`parser_provider.py`): `NativeDigitalPdfParser` (with honest `verified_region` / `text_ok_region_uncertain` / `page_only` grading), `MarkdownTranscriptParser`, and optional `OllamaVlmOcrProvider`.
- **Symbolic indexing** (`symbolic.py`): `normalize_math_symbols` producing searchable operator tokens (`SYM_LT`, `SYM_GT`, `SYM_ASSIGN`, `SYM_PARALLEL`, ...).
- **Sandboxed SymPy math oracle** (`math_oracle.py`): `parse_latex(..., backend="lark")` inside an isolated `spawn` subprocess with hard timeout kill and algebraic + domain equality verification (`corretto` / `errato` / `indeterminato`).

## Quick commands

```powershell
# Install dependencies
uv sync --directory services/stem-worker

# Run test suite
uv run --directory services/stem-worker pytest -q

# Inspect a local PDF / MD / TXT / ZIP and export WebP previews
uv run --directory services/stem-worker python -m stem_worker.cli inspect "..\..\fixtures\samples\tuo-file.pdf"

# Test the sandboxed SymPy math oracle
uv run --directory services/stem-worker python -m stem_worker.cli verify-math "x / x" "1"
uv run --directory services/stem-worker python -m stem_worker.cli verify-math "x / x" "1" --constraint "x != 0"

# Start the HTTP microservice (default http://127.0.0.1:8001)
uv run --directory services/stem-worker python -m stem_worker.cli serve
```
