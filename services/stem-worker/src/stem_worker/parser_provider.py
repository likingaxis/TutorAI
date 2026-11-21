"""Pluggable DocumentParserProvider implementations for TutorAI STEM Worker."""

from __future__ import annotations

import base64
import os
import re
import time
from abc import ABC, abstractmethod
from typing import Iterable

import httpx
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

from . import PARSER_VERSION
from .guards import (
    ImportGuardError,
    PDF_MAGIC_PREFIX,
    ZIP_MAGIC_PREFIXES,
    validate_and_extract_zip,
    validate_pdf_limits,
)
from .models import (
    ImportLimits,
    ManifestStats,
    PageManifest,
    PassageItem,
    RegionItem,
    RegionReliability,
    SectionNode,
    SourceManifest,
    SourceRole,
    ZipParseResult,
)
from .pdf_renderer import get_page_geometry, pdf_rect_to_bbox_norm, render_page_webp
from .symbolic import normalize_math_symbols

# Heuristics for honest PDF page reliability classification (v3 spec)
_MIN_PAGE_TEXT_CHARS = 20
_SPARSE_WITH_IMAGE_CHARS = 40
_GARBLED_PAGE_ONLY_RATIO = 0.25
_GARBLED_UNCERTAIN_RATIO = 0.08
_HEAVY_VECTOR_PATH_THRESHOLD = 80
_HEAVY_IMAGE_COUNT_THRESHOLD = 2

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
_FENCE_RE = re.compile(r"^(`{3,}|~{3,})(.*)$")
_TIMESTAMP_SPEAKER_RE = re.compile(
    r"^(?:\[(?P<ts_bracket>(?:\d{1,2}:)?\d{2}:\d{2}(?:\.\d{1,3})?)\]|"
    r"(?P<ts_plain>(?:\d{1,2}:)?\d{2}:\d{2})(?:\s*[-–—]\s*))"
    r"\s*(?:(?P<speaker>[A-Za-zÀ-ÖØ-öø-ÿ0-9_.\- ]{1,40}):\s*)?"
    r"(?P<body>.+)$"
)
_VTT_CUE_RE = re.compile(
    r"^(?P<start>(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*(?P<end>(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})"
)
_INLINE_LATEX_RE = re.compile(r"(?<!\$)\$(?!\$)(.+?)(?<!\$)\$(?!\$)")
_DISPLAY_LATEX_INLINE_RE = re.compile(r"\$\$(.+?)\$\$")
_MATH_SIGNAL_RE = re.compile(r"(?:\\[A-Za-z]+|[=<>≤≥≠∈∀∃→⇒⇔]|[\^_])")


def _compute_garbled_ratio(text: str) -> float:
    """Measure ratio of replacement/PUA/control glyphs indicating broken PDF ToUnicode maps."""
    non_ws = [ch for ch in text if not ch.isspace()]
    if not non_ws:
        return 0.0
    bad = 0
    for ch in non_ws:
        code = ord(ch)
        if ch == "\ufffd" or (0xE000 <= code <= 0xF8FF) or (code < 32) or (0x7F <= code <= 0x9F):
            bad += 1
    return bad / len(non_ws)


def _clean_text(text: str) -> str:
    return re.sub(r"[ \t]+", " ", text.replace("\r\n", "\n").replace("\r", "\n")).strip()


def _count_sections(nodes: Iterable[SectionNode]) -> int:
    total = 0
    for node in nodes:
        total += 1 + _count_sections(node.children)
    return total


def _build_stats(
    pages: list[PageManifest],
    sections: list[SectionNode],
    passages: list[PassageItem],
    regions: list[RegionItem],
    *,
    estimated_megapixels: float,
    parse_ms: int,
) -> ManifestStats:
    verified = sum(1 for r in regions if r.reliability == "verified_region")
    uncertain = sum(1 for r in regions if r.reliability == "text_ok_region_uncertain")
    page_only = sum(1 for r in regions if r.reliability == "page_only")
    return ManifestStats(
        page_count=len(pages),
        section_count=_count_sections(sections),
        passage_count=len(passages),
        region_count=len(regions),
        verified_region_count=verified,
        uncertain_region_count=uncertain,
        page_only_count=page_only,
        estimated_megapixels=round(estimated_megapixels, 3),
        parse_ms=max(0, parse_ms),
    )


def _group_text_boxes(
    boxes: list[tuple[tuple[float, float, float, float], str]],
) -> list[tuple[tuple[float, float, float, float], str]]:
    """Merge nearby line-level PDF text boxes into coherent paragraph/block regions."""
    if not boxes:
        return []

    # Sort top-to-bottom, then left-to-right on oriented page.
    ordered = sorted(boxes, key=lambda item: (round(item[0][1], 3), round(item[0][0], 3)))
    grouped: list[tuple[list[float], list[str]]] = []

    for bbox, text in ordered:
        x0, y0, x1, y1 = bbox
        line_h = max(0.01, y1 - y0)
        if not grouped:
            grouped.append(([x0, y0, x1, y1], [text]))
            continue

        prev_bbox, prev_texts = grouped[-1]
        px0, py0, px1, py1 = prev_bbox
        vertical_gap = y0 - py1
        horizontal_overlap = min(x1, px1) - max(x0, px0)
        left_aligned = abs(x0 - px0) <= 0.12
        same_column = horizontal_overlap > -0.05 or left_aligned

        if vertical_gap <= max(0.025, line_h * 1.45) and vertical_gap >= -line_h * 0.6 and same_column:
            prev_bbox[0] = min(px0, x0)
            prev_bbox[1] = min(py0, y0)
            prev_bbox[2] = max(px1, x1)
            prev_bbox[3] = max(py1, y1)
            prev_texts.append(text)
        else:
            grouped.append(([x0, y0, x1, y1], [text]))

    result: list[tuple[tuple[float, float, float, float], str]] = []
    for bbox_list, texts in grouped:
        merged_text = _clean_text("\n".join(texts))
        if not merged_text:
            continue
        x0, y0, x1, y1 = (
            max(0.0, min(1.0, round(bbox_list[0], 6))),
            max(0.0, min(1.0, round(bbox_list[1], 6))),
            max(0.0, min(1.0, round(bbox_list[2], 6))),
            max(0.0, min(1.0, round(bbox_list[3], 6))),
        )
        if x1 > x0 and y1 > y0:
            result.append(((x0, y0, x1, y1), merged_text))
    return result


class DocumentParserProvider(ABC):
    """Abstract contract for pluggable TutorAI document parsers."""

    name: str

    @abstractmethod
    def parse(
        self,
        content: bytes,
        *,
        source_name: str,
        mime_type: str,
        role: SourceRole = "dispensa",
        limits: ImportLimits | None = None,
    ) -> SourceManifest:
        """Parse raw bytes into a canonical v3 SourceManifest."""


class NativeDigitalPdfParser(DocumentParserProvider):
    """Native digital PDF extractor backed by pypdfium2 with honest reliability grading."""

    name = "native_digital_pdf"

    def __init__(self, *, target_dpi: int = 150) -> None:
        self.target_dpi = target_dpi

    def _extract_toc_sections(
        self, doc: pdfium.PdfDocument, page_count: int
    ) -> list[SectionNode]:
        roots: list[SectionNode] = []
        stack: list[SectionNode] = []
        counter = 0

        try:
            toc_items = list(doc.get_toc())
        except Exception:
            return []

        for item in toc_items:
            try:
                title = (item.get_title() or "").strip()
            except Exception:
                title = ""
            if not title:
                continue

            page_idx = 0
            try:
                dest = item.get_dest()
                if dest is not None:
                    dest_idx = dest.get_index()
                    if isinstance(dest_idx, int) and 0 <= dest_idx < page_count:
                        page_idx = dest_idx
            except Exception:
                page_idx = 0

            counter += 1
            level = max(1, min(6, int(getattr(item, "level", 0)) + 1))
            node = SectionNode(
                section_id=f"sec-{counter}",
                title=title,
                level=level,
                page_start=page_idx,
                page_end=page_idx,
            )

            while stack and stack[-1].level >= level:
                stack.pop()
            if stack:
                node.parent_id = stack[-1].section_id
                stack[-1].children.append(node)
            else:
                roots.append(node)
            stack.append(node)

        return roots

    def _inspect_page_objects(self, page: pdfium.PdfPage) -> tuple[int, int, int]:
        """Count image, vector path, and text objects on a page safely."""
        images = 0
        paths = 0
        texts = 0
        try:
            for obj in page.get_objects(max_depth=5):
                obj_type = pdfium_c.FPDFPageObj_GetType(obj)
                if obj_type == pdfium_c.FPDF_PAGEOBJ_IMAGE:
                    images += 1
                elif obj_type == pdfium_c.FPDF_PAGEOBJ_PATH:
                    paths += 1
                elif obj_type == pdfium_c.FPDF_PAGEOBJ_TEXT:
                    texts += 1
        except Exception:
            pass
        return images, paths, texts

    def _classify_page(
        self,
        *,
        page_label: str,
        cleaned_text: str,
        garbled_ratio: float,
        image_count: int,
        path_count: int,
        valid_box_count: int,
    ) -> tuple[RegionReliability, list[str]]:
        warnings: list[str] = []
        char_count = len(cleaned_text)

        if (
            char_count < _MIN_PAGE_TEXT_CHARS
            or garbled_ratio > _GARBLED_PAGE_ONLY_RATIO
            or (char_count < _SPARSE_WITH_IMAGE_CHARS and image_count >= 1)
        ):
            reasons: list[str] = []
            if char_count < _MIN_PAGE_TEXT_CHARS:
                reasons.append(f"sparse native text ({char_count} chars)")
            if garbled_ratio > _GARBLED_PAGE_ONLY_RATIO:
                reasons.append(f"garbled glyphs ({garbled_ratio:.0%})")
            if image_count >= 1 and char_count < _SPARSE_WITH_IMAGE_CHARS:
                reasons.append(f"image-dominant page ({image_count} image objects)")
            warnings.append(
                f"Page {page_label}: {', '.join(reasons)}; marked page_only."
            )
            return "page_only", warnings

        uncertain_reasons: list[str] = []
        if path_count >= _HEAVY_VECTOR_PATH_THRESHOLD:
            uncertain_reasons.append(f"dense vector graphics ({path_count} paths)")
        if image_count >= _HEAVY_IMAGE_COUNT_THRESHOLD:
            uncertain_reasons.append(f"multiple embedded images ({image_count} images)")
        if garbled_ratio > _GARBLED_UNCERTAIN_RATIO:
            uncertain_reasons.append(f"partial glyph encoding noise ({garbled_ratio:.0%})")
        if valid_box_count == 0:
            uncertain_reasons.append("text extracted without reliable bounding boxes")

        if uncertain_reasons:
            warnings.append(
                f"Page {page_label}: {', '.join(uncertain_reasons)}; marked text_ok_region_uncertain."
            )
            return "text_ok_region_uncertain", warnings

        return "verified_region", warnings

    def parse(
        self,
        content: bytes,
        *,
        source_name: str,
        mime_type: str = "application/pdf",
        role: SourceRole = "dispensa",
        limits: ImportLimits | None = None,
    ) -> SourceManifest:
        t0 = time.perf_counter()
        active_limits = limits or ImportLimits()
        validation = validate_pdf_limits(content, active_limits, target_dpi=self.target_dpi)

        doc = pdfium.PdfDocument(content)
        pages: list[PageManifest] = []
        passages: list[PassageItem] = []
        regions: list[RegionItem] = []
        manifest_warnings: list[str] = []
        fallback_sections: list[SectionNode] = []

        try:
            sections = self._extract_toc_sections(doc, validation.page_count)
            has_toc = bool(sections)

            # Build quick page_index -> section_id lookup when TOC exists
            toc_by_page: dict[int, SectionNode] = {}
            if has_toc:
                def _index_toc(nodes: list[SectionNode]) -> None:
                    for n in nodes:
                        toc_by_page.setdefault(n.page_start, n)
                        _index_toc(n.children)

                _index_toc(sections)

            active_section: SectionNode | None = None
            passage_counter = 0
            region_counter = 0

            for page_index in range(validation.page_count):
                geom = get_page_geometry(doc, page_index)
                page = doc[page_index]
                try:
                    image_count, path_count, _ = self._inspect_page_objects(page)
                    textpage = page.get_textpage()
                    try:
                        raw_full_text = textpage.get_text_bounded() or ""
                        cleaned_full_text = _clean_text(raw_full_text)
                        garbled_ratio = _compute_garbled_ratio(cleaned_full_text)

                        raw_boxes: list[tuple[tuple[float, float, float, float], str]] = []
                        rect_count = textpage.count_rects()
                        for r_idx in range(rect_count):
                            rect = textpage.get_rect(r_idx)
                            bbox_norm = pdf_rect_to_bbox_norm(
                                rect, geom.media_bbox, geom.rotation
                            )
                            if bbox_norm is None:
                                continue
                            rect_text = _clean_text(textpage.get_text_bounded(*rect) or "")
                            if rect_text:
                                raw_boxes.append((bbox_norm, rect_text))
                    finally:
                        textpage.close()
                finally:
                    page.close()

                grouped_boxes = _group_text_boxes(raw_boxes)
                page_reliability, page_warnings = self._classify_page(
                    page_label=geom.page_label,
                    cleaned_text=cleaned_full_text,
                    garbled_ratio=garbled_ratio,
                    image_count=image_count,
                    path_count=path_count,
                    valid_box_count=len(grouped_boxes),
                )
                manifest_warnings.extend(page_warnings)

                # Resolve section node for this page
                if has_toc:
                    if page_index in toc_by_page:
                        active_section = toc_by_page[page_index]
                    if active_section is not None:
                        active_section.page_end = max(active_section.page_end, page_index)
                else:
                    inferred_title = f"Page {geom.page_label}"
                    if grouped_boxes:
                        first_line = grouped_boxes[0][1].splitlines()[0].strip()
                        if 3 <= len(first_line) <= 90:
                            inferred_title = first_line
                    active_section = SectionNode(
                        section_id=f"sec-p{page_index + 1}",
                        title=inferred_title,
                        level=1,
                        page_start=page_index,
                        page_end=page_index,
                    )
                    fallback_sections.append(active_section)

                page_manifest = PageManifest(
                    page_index=geom.page_index,
                    page_label=geom.page_label,
                    width=round(geom.width, 3),
                    height=round(geom.height, 3),
                    rotation=geom.rotation,
                    reliability=page_reliability,
                    text_char_count=len(cleaned_full_text),
                    image_object_count=image_count,
                    path_object_count=path_count,
                    warnings=page_warnings,
                )
                pages.append(page_manifest)

                if page_reliability == "page_only":
                    region_counter += 1
                    region_id = f"reg-p{page_index}-full-{region_counter}"
                    regions.append(
                        RegionItem(
                            region_id=region_id,
                            page_index=page_index,
                            bbox_norm=(0.0, 0.0, 1.0, 1.0),
                            reliability="page_only",
                            kind="page",
                            label=f"Page {geom.page_label} (full page)",
                            confidence=0.0,
                        )
                    )
                    if cleaned_full_text:
                        passage_counter += 1
                        passage_id = f"pas-{passage_counter}"
                        passages.append(
                            PassageItem(
                                passage_id=passage_id,
                                section_id=active_section.section_id if active_section else None,
                                page_index=page_index,
                                page_label=geom.page_label,
                                region_id=region_id,
                                reliability="page_only",
                                text=cleaned_full_text,
                                symbolic_tokens=normalize_math_symbols(cleaned_full_text),
                                kind="prose",
                            )
                        )
                        if active_section is not None:
                            active_section.passage_ids.append(passage_id)
                    continue

                if grouped_boxes:
                    for block_idx, (bbox_norm, block_text) in enumerate(grouped_boxes):
                        region_counter += 1
                        region_id = f"reg-p{page_index}-b{block_idx}-{region_counter}"
                        is_heading = (
                            block_idx == 0
                            and len(block_text) <= 90
                            and "\n" not in block_text
                        )
                        region_kind = "formula" if (
                            len(block_text) <= 160 and _MATH_SIGNAL_RE.search(block_text)
                            and sum(c.isalpha() for c in block_text) < len(block_text) * 0.55
                        ) else "text"

                        regions.append(
                            RegionItem(
                                region_id=region_id,
                                page_index=page_index,
                                bbox_norm=bbox_norm,
                                reliability=page_reliability,
                                kind=region_kind,
                                confidence=0.95 if page_reliability == "verified_region" else 0.55,
                            )
                        )
                        passage_counter += 1
                        passage_id = f"pas-{passage_counter}"
                        passage_kind = (
                            "heading"
                            if is_heading
                            else ("formula" if region_kind == "formula" else "prose")
                        )
                        passages.append(
                            PassageItem(
                                passage_id=passage_id,
                                section_id=active_section.section_id if active_section else None,
                                page_index=page_index,
                                page_label=geom.page_label,
                                region_id=region_id,
                                reliability=page_reliability,
                                text=block_text,
                                latex=block_text if passage_kind == "formula" else None,
                                symbolic_tokens=normalize_math_symbols(block_text),
                                kind=passage_kind,
                            )
                        )
                        if active_section is not None:
                            active_section.passage_ids.append(passage_id)
                elif cleaned_full_text:
                    # Fallback when full text exists without reliable per-block rects
                    region_counter += 1
                    region_id = f"reg-p{page_index}-full-{region_counter}"
                    regions.append(
                        RegionItem(
                            region_id=region_id,
                            page_index=page_index,
                            bbox_norm=(0.0, 0.0, 1.0, 1.0),
                            reliability="text_ok_region_uncertain",
                            kind="page",
                            confidence=0.45,
                        )
                    )
                    passage_counter += 1
                    passage_id = f"pas-{passage_counter}"
                    passages.append(
                        PassageItem(
                            passage_id=passage_id,
                            section_id=active_section.section_id if active_section else None,
                            page_index=page_index,
                            page_label=geom.page_label,
                            region_id=region_id,
                            reliability="text_ok_region_uncertain",
                            text=cleaned_full_text,
                            symbolic_tokens=normalize_math_symbols(cleaned_full_text),
                            kind="prose",
                        )
                    )
                    if active_section is not None:
                        active_section.passage_ids.append(passage_id)

            final_sections = sections if has_toc else fallback_sections
        finally:
            doc.close()

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        stats = _build_stats(
            pages,
            final_sections,
            passages,
            regions,
            estimated_megapixels=validation.estimated_megapixels,
            parse_ms=elapsed_ms,
        )
        return SourceManifest(
            source_name=source_name,
            mime_type=mime_type,
            role=role,
            parser_version=PARSER_VERSION,
            parser_provider=self.name,
            sections=final_sections,
            pages=pages,
            passages=passages,
            regions=regions,
            warnings=manifest_warnings,
            stats=stats,
        )


class MarkdownTranscriptParser(DocumentParserProvider):
    """Parser for Markdown, plain text, and timestamped lecture transcripts."""

    name = "markdown_transcript"

    def parse(
        self,
        content: bytes,
        *,
        source_name: str,
        mime_type: str = "text/markdown",
        role: SourceRole = "appunti",
        limits: ImportLimits | None = None,
    ) -> SourceManifest:
        t0 = time.perf_counter()
        warnings: list[str] = []

        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("latin-1", errors="replace")
            warnings.append("Input was not valid UTF-8; decoded using latin-1 fallback.")

        lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")

        sections: list[SectionNode] = []
        section_stack: list[SectionNode] = []
        passages: list[PassageItem] = []

        section_counter = 0
        passage_counter = 0

        def _current_section() -> SectionNode | None:
            return section_stack[-1] if section_stack else None

        def _add_passage(
            body: str,
            *,
            kind: str = "prose",
            latex: str | None = None,
            speaker: str | None = None,
            timestamp: str | None = None,
        ) -> None:
            nonlocal passage_counter
            cleaned = body.strip()
            if not cleaned:
                return
            passage_counter += 1
            pid = f"pas-{passage_counter}"
            sec = _current_section()
            item = PassageItem(
                passage_id=pid,
                section_id=sec.section_id if sec else None,
                page_index=0,
                page_label="1",
                region_id=None,
                reliability="verified_region",
                text=cleaned,
                latex=latex,
                symbolic_tokens=normalize_math_symbols(latex or cleaned),
                kind=kind,  # type: ignore[arg-type]
                speaker=speaker,
                timestamp=timestamp,
            )
            passages.append(item)
            if sec is not None:
                sec.passage_ids.append(pid)

        para_buffer: list[str] = []

        def _flush_paragraph() -> None:
            if not para_buffer:
                return
            joined = "\n".join(para_buffer).strip()
            para_buffer.clear()
            if not joined:
                return
            inline_matches = _INLINE_LATEX_RE.findall(joined)
            display_matches = _DISPLAY_LATEX_INLINE_RE.findall(joined)
            extracted_latex: str | None = None
            kind = "prose"
            if display_matches and len(display_matches) == 1 and joined.startswith("$$") and joined.endswith("$$"):
                extracted_latex = display_matches[0].strip()
                kind = "formula"
            elif inline_matches and len(inline_matches) == 1 and joined.startswith("$") and joined.endswith("$"):
                extracted_latex = inline_matches[0].strip()
                kind = "formula"
            elif inline_matches:
                extracted_latex = " ; ".join(m.strip() for m in inline_matches)
            _add_passage(joined, kind=kind, latex=extracted_latex)

        i = 0
        n_lines = len(lines)
        while i < n_lines:
            line = lines[i]
            stripped = line.strip()

            # Blank line separates paragraphs
            if not stripped:
                _flush_paragraph()
                i += 1
                continue

            # Ignore WEBVTT file header
            if i == 0 and stripped.upper().startswith("WEBVTT"):
                i += 1
                continue

            # Fenced code block
            fence_match = _FENCE_RE.match(stripped)
            if fence_match:
                _flush_paragraph()
                fence_marker = fence_match.group(1)
                fence_char = fence_marker[0]
                fence_len = len(fence_marker)
                code_lines = [line]
                i += 1
                while i < n_lines:
                    code_lines.append(lines[i])
                    close_str = lines[i].strip()
                    if close_str.startswith(fence_char * fence_len) and close_str.strip(fence_char) == "":
                        i += 1
                        break
                    i += 1
                _add_passage("\n".join(code_lines), kind="code")
                continue

            # Multi-line display LaTeX block ($$ ... $$ or \[ ... \])
            if stripped == "$$" or stripped == r"\[":
                _flush_paragraph()
                end_marker = "$$" if stripped == "$$" else r"\]"
                math_lines: list[str] = []
                i += 1
                while i < n_lines and lines[i].strip() != end_marker:
                    math_lines.append(lines[i])
                    i += 1
                if i < n_lines and lines[i].strip() == end_marker:
                    i += 1
                formula_body = "\n".join(math_lines).strip()
                if formula_body:
                    _add_passage(formula_body, kind="formula", latex=formula_body)
                continue

            # Single-line display LaTeX block
            if (stripped.startswith("$$") and stripped.endswith("$$") and len(stripped) > 4) or (
                stripped.startswith(r"\[") and stripped.endswith(r"\]") and len(stripped) > 4
            ):
                _flush_paragraph()
                formula_body = stripped[2:-2].strip()
                _add_passage(formula_body, kind="formula", latex=formula_body)
                i += 1
                continue

            # Markdown heading
            heading_match = _HEADING_RE.match(stripped)
            if heading_match:
                _flush_paragraph()
                level = len(heading_match.group(1))
                title = heading_match.group(2).strip()
                section_counter += 1
                node = SectionNode(
                    section_id=f"sec-{section_counter}",
                    title=title,
                    level=level,
                    page_start=0,
                    page_end=0,
                )
                while section_stack and section_stack[-1].level >= level:
                    section_stack.pop()
                if section_stack:
                    node.parent_id = section_stack[-1].section_id
                    section_stack[-1].children.append(node)
                else:
                    sections.append(node)
                section_stack.append(node)
                _add_passage(title, kind="heading")
                i += 1
                continue

            # WebVTT cue header
            vtt_match = _VTT_CUE_RE.match(stripped)
            if vtt_match:
                _flush_paragraph()
                ts = vtt_match.group("start")
                cue_lines: list[str] = []
                i += 1
                while i < n_lines and lines[i].strip():
                    cue_lines.append(lines[i].strip())
                    i += 1
                cue_text = " ".join(cue_lines).strip()
                if cue_text:
                    speaker: str | None = None
                    if ":" in cue_text:
                        cand_speaker, rest = cue_text.split(":", 1)
                        if 1 <= len(cand_speaker.strip()) <= 35 and rest.strip():
                            speaker = cand_speaker.strip()
                            cue_text = rest.strip()
                    _add_passage(
                        cue_text,
                        kind="transcript_segment",
                        speaker=speaker,
                        timestamp=ts,
                    )
                continue

            # Inline timestamped transcript line (`[00:12] Prof: ...` or `00:12 - ...`)
            ts_match = _TIMESTAMP_SPEAKER_RE.match(stripped)
            if ts_match:
                _flush_paragraph()
                ts = ts_match.group("ts_bracket") or ts_match.group("ts_plain")
                speaker = ts_match.group("speaker").strip() if ts_match.group("speaker") else None
                body = ts_match.group("body").strip()
                _add_passage(
                    body,
                    kind="transcript_segment",
                    speaker=speaker,
                    timestamp=ts,
                )
                i += 1
                continue

            para_buffer.append(line)
            i += 1

        _flush_paragraph()

        if not sections:
            sections.append(
                SectionNode(
                    section_id="sec-root",
                    title=source_name,
                    level=1,
                    page_start=0,
                    page_end=0,
                    passage_ids=[p.passage_id for p in passages],
                )
            )

        page_manifest = PageManifest(
            page_index=0,
            page_label="1",
            width=1.0,
            height=1.0,
            rotation=0,
            reliability="verified_region",
            text_char_count=len(text.strip()),
            warnings=warnings,
        )
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        stats = _build_stats(
            [page_manifest],
            sections,
            passages,
            [],
            estimated_megapixels=0.0,
            parse_ms=elapsed_ms,
        )
        return SourceManifest(
            source_name=source_name,
            mime_type=mime_type,
            role=role,
            parser_version=PARSER_VERSION,
            parser_provider=self.name,
            sections=sections,
            pages=[page_manifest],
            passages=passages,
            regions=[],
            warnings=warnings,
            stats=stats,
        )


class OllamaVlmOcrProvider(DocumentParserProvider):
    """Optional local VLM OCR adapter via Ollama OpenAI-compatible `/v1/chat/completions`.

    Explicitly marks VLM-transcribed passages/regions as `text_ok_region_uncertain`
    (never pretending verified bounding boxes unless real coordinates exist).
    """

    name = "local_ollama_vlm"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        model: str | None = None,
        render_dpi: int = 150,
        timeout_seconds: float = 60.0,
        force_all_pages: bool = False,
        http_client: httpx.Client | None = None,
    ) -> None:
        self.base_url = (base_url or os.getenv("AI_BASE_URL", "http://127.0.0.1:11434/v1")).rstrip("/")
        self.model = model or os.getenv("AI_MODEL_VISION", "qwen2.5vl:7b")
        self.render_dpi = render_dpi
        self.timeout_seconds = timeout_seconds
        self.force_all_pages = force_all_pages
        self._http_client = http_client

    def _ocr_page_image(self, webp_bytes: bytes, page_label: str) -> str:
        b64_image = base64.b64encode(webp_bytes).decode("ascii")
        payload = {
            "model": self.model,
            "temperature": 0.0,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": (
                                f"Transcribe faithfully all text and mathematical formulas on slide/page {page_label}. "
                                "Use LaTeX ($...$ or $$...$$) for formulas. Output only the transcription."
                            ),
                        },
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/webp;base64,{b64_image}"},
                        },
                    ],
                }
            ],
        }
        url = f"{self.base_url}/chat/completions"
        if self._http_client is not None:
            response = self._http_client.post(url, json=payload, timeout=self.timeout_seconds)
        else:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                response = client.post(url, json=payload)

        response.raise_for_status()
        data = response.json()
        choices = data.get("choices") or []
        if not choices:
            return ""
        message = choices[0].get("message") or {}
        content = message.get("content") or ""
        return _clean_text(str(content))

    def parse(
        self,
        content: bytes,
        *,
        source_name: str,
        mime_type: str = "application/pdf",
        role: SourceRole = "slide",
        limits: ImportLimits | None = None,
    ) -> SourceManifest:
        t0 = time.perf_counter()
        native = NativeDigitalPdfParser(target_dpi=self.render_dpi)
        manifest = native.parse(
            content,
            source_name=source_name,
            mime_type=mime_type,
            role=role,
            limits=limits,
        )
        manifest.parser_provider = self.name

        target_pages = [
            page
            for page in manifest.pages
            if self.force_all_pages or page.reliability in ("page_only", "text_ok_region_uncertain")
        ]
        if not target_pages:
            return manifest

        next_passage_num = len(manifest.passages) + 1
        next_region_num = len(manifest.regions) + 1

        for page in target_pages:
            try:
                webp_bytes, _, _, _ = render_page_webp(
                    content, page.page_index, dpi=self.render_dpi
                )
                ocr_text = self._ocr_page_image(webp_bytes, page.page_label)
            except Exception as exc:
                warn = (
                    f"Page {page.page_label}: Ollama VLM OCR failed ({exc}); "
                    f"keeping reliability={page.reliability}."
                )
                page.warnings.append(warn)
                manifest.warnings.append(warn)
                continue

            if not ocr_text:
                warn = f"Page {page.page_label}: Ollama VLM returned empty transcription."
                page.warnings.append(warn)
                manifest.warnings.append(warn)
                continue

            # Replace prior page_only placeholders with explicit text_ok_region_uncertain output
            manifest.passages = [p for p in manifest.passages if p.page_index != page.page_index]
            manifest.regions = [r for r in manifest.regions if r.page_index != page.page_index]

            region_id = f"reg-vlm-p{page.page_index}-{next_region_num}"
            next_region_num += 1
            manifest.regions.append(
                RegionItem(
                    region_id=region_id,
                    page_index=page.page_index,
                    bbox_norm=(0.0, 0.0, 1.0, 1.0),
                    reliability="text_ok_region_uncertain",
                    kind="page",
                    label=f"Page {page.page_label} (VLM OCR, full page)",
                    confidence=0.6,
                )
            )
            passage_id = f"pas-vlm-{next_passage_num}"
            next_passage_num += 1
            manifest.passages.append(
                PassageItem(
                    passage_id=passage_id,
                    section_id=f"sec-p{page.page_index + 1}",
                    page_index=page.page_index,
                    page_label=page.page_label,
                    region_id=region_id,
                    reliability="text_ok_region_uncertain",
                    text=ocr_text,
                    symbolic_tokens=normalize_math_symbols(ocr_text),
                    kind="ocr_block",
                )
            )
            page.reliability = "text_ok_region_uncertain"
            page.text_char_count = len(ocr_text)
            note = (
                f"Page {page.page_label}: transcribed via local_ollama_vlm ({self.model}); "
                "marked text_ok_region_uncertain (no verified coordinates)."
            )
            page.warnings.append(note)
            manifest.warnings.append(note)

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        manifest.stats = _build_stats(
            manifest.pages,
            manifest.sections,
            manifest.passages,
            manifest.regions,
            estimated_megapixels=manifest.stats.estimated_megapixels,
            parse_ms=elapsed_ms,
        )
        return manifest


def select_parser_provider(
    *,
    source_name: str,
    mime_type: str,
    content: bytes,
    ocr_mode: str | None = None,
) -> DocumentParserProvider:
    """Choose the appropriate DocumentParserProvider for the file type and OCR mode."""
    lower = source_name.lower()
    is_pdf = content.startswith(PDF_MAGIC_PREFIX) or mime_type == "application/pdf" or lower.endswith(".pdf")
    if is_pdf:
        active_ocr_mode = (ocr_mode or os.getenv("OCR_MODE", "local_native")).strip().lower()
        if active_ocr_mode == "local_ollama_vlm":
            return OllamaVlmOcrProvider()
        return NativeDigitalPdfParser()

    if (
        mime_type.startswith("text/")
        or lower.endswith((".md", ".markdown", ".txt", ".vtt", ".srt", ".transcript"))
    ):
        return MarkdownTranscriptParser()

    raise ImportGuardError(
        "UNSUPPORTED_MEDIA_TYPE",
        f"Unsupported document format for {source_name!r} (mime_type={mime_type!r}). "
        "Supported formats: PDF, Markdown (.md), Text/Transcript (.txt/.vtt), ZIP.",
        status_code=415,
    )


def parse_document(
    content: bytes,
    *,
    source_name: str,
    mime_type: str = "application/octet-stream",
    role: SourceRole = "dispensa",
    limits: ImportLimits | None = None,
    ocr_mode: str | None = None,
) -> SourceManifest:
    """Parse a single PDF/Markdown/TXT document into a canonical SourceManifest."""
    provider = select_parser_provider(
        source_name=source_name,
        mime_type=mime_type,
        content=content,
        ocr_mode=ocr_mode,
    )
    resolved_mime = (
        "application/pdf"
        if isinstance(provider, (NativeDigitalPdfParser, OllamaVlmOcrProvider))
        else (mime_type if mime_type.startswith("text/") else "text/markdown")
    )
    return provider.parse(
        content,
        source_name=source_name,
        mime_type=resolved_mime,
        role=role,
        limits=limits,
    )


def parse_zip_archive(
    zip_bytes: bytes,
    *,
    archive_name: str,
    role: SourceRole = "dispensa",
    limits: ImportLimits | None = None,
    ocr_mode: str | None = None,
) -> ZipParseResult:
    """Validate a ZIP bundle with anti-abuse guards and parse every supported member."""
    active_limits = limits or ImportLimits()
    archive = validate_and_extract_zip(zip_bytes, active_limits)
    manifests: list[SourceManifest] = []
    warnings = list(archive.warnings)

    for entry in archive.entries:
        try:
            manifest = parse_document(
                entry.content,
                source_name=entry.safe_path,
                mime_type=entry.mime_type,
                role=role,
                limits=active_limits,
                ocr_mode=ocr_mode,
            )
            manifests.append(manifest)
        except ImportGuardError as exc:
            if exc.code == "UNSUPPORTED_MEDIA_TYPE":
                warnings.append(f"Skipped unsupported archive entry {entry.safe_path}: {exc.message}")
            else:
                raise

    return ZipParseResult(
        archive_name=archive_name,
        file_count=len(archive.entries),
        total_uncompressed_bytes=archive.total_uncompressed_bytes,
        manifests=manifests,
        warnings=warnings,
    )


def is_zip_payload(source_name: str, mime_type: str, content: bytes) -> bool:
    """Detect whether an uploaded payload is a ZIP archive."""
    return (
        content.startswith(ZIP_MAGIC_PREFIXES)
        or mime_type in ("application/zip", "application/x-zip-compressed")
        or source_name.lower().endswith(".zip")
    )
