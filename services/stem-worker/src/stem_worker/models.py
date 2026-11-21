"""Strict Pydantic v2 schemas for TutorAI STEM Worker (v3 contract)."""

from __future__ import annotations

import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import PARSER_VERSION

SourceRole = Literal[
    "slide",
    "trascrizione",
    "dispensa",
    "appunti",
    "esercizi",
    "temi_esame",
]

RegionReliability = Literal[
    "verified_region",
    "text_ok_region_uncertain",
    "page_only",
]

MathVerdict = Literal["corretto", "errato", "indeterminato"]

RegionKind = Literal["text", "formula", "figure", "table", "page"]

PassageKind = Literal[
    "prose",
    "heading",
    "formula",
    "code",
    "transcript_segment",
    "ocr_block",
]

ALLOWED_VAR_ASSUMPTIONS = frozenset(
    {"real", "positive", "negative", "nonnegative", "nonzero", "integer", "complex"}
)


class ImportLimits(BaseModel):
    """Cumulative anti-abuse limits enforced before and during import/rendering."""

    model_config = ConfigDict(extra="forbid")

    max_zip_files: int = Field(default=100, ge=1, le=10_000)
    max_zip_uncompressed_bytes: int = Field(default=157_286_400, ge=1024)
    max_pdf_pages: int = Field(default=250, ge=1, le=10_000)
    max_total_megapixels: float = Field(default=400.0, gt=0.0)
    job_timeout_seconds: int = Field(default=120, ge=1, le=3600)

    @classmethod
    def from_env(cls) -> ImportLimits:
        """Load limits from OCR_* environment variables with v3 safe defaults."""
        return cls(
            max_zip_files=int(os.getenv("OCR_MAX_ZIP_FILES", "100")),
            max_zip_uncompressed_bytes=int(
                os.getenv("OCR_MAX_ZIP_UNCOMPRESSED_BYTES", "157286400")
            ),
            max_pdf_pages=int(os.getenv("OCR_MAX_PDF_PAGES", "250")),
            max_total_megapixels=float(os.getenv("OCR_MAX_TOTAL_MEGAPIXELS", "400.0")),
            job_timeout_seconds=int(os.getenv("OCR_JOB_TIMEOUT_SECONDS", "120")),
        )


def validate_bbox_norm(
    bbox: tuple[float, float, float, float],
) -> tuple[float, float, float, float]:
    """Validate normalized top-left bounding box [x0, y0, x1, y1] in [0, 1]."""
    x0, y0, x1, y1 = bbox
    for coord in (x0, y0, x1, y1):
        if not (0.0 <= coord <= 1.0):
            raise ValueError(f"bbox_norm coordinates must be within [0.0, 1.0], got {bbox}")
    if x1 <= x0 or y1 <= y0:
        raise ValueError(f"bbox_norm must satisfy x0 < x1 and y0 < y1, got {bbox}")
    return (round(x0, 6), round(y0, 6), round(x1, 6), round(y1, 6))


class RegionItem(BaseModel):
    """Spatial region on an oriented page using normalized top-left coordinates."""

    model_config = ConfigDict(extra="forbid")

    region_id: str = Field(..., min_length=1)
    page_index: int = Field(..., ge=0)
    bbox_norm: tuple[float, float, float, float]
    reliability: RegionReliability
    kind: RegionKind = "text"
    label: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("bbox_norm")
    @classmethod
    def _check_bbox_norm(
        cls, value: tuple[float, float, float, float]
    ) -> tuple[float, float, float, float]:
        return validate_bbox_norm(value)


class PassageItem(BaseModel):
    """Extracted text/formula passage with searchable symbolic tokens."""

    model_config = ConfigDict(extra="forbid")

    passage_id: str = Field(..., min_length=1)
    section_id: str | None = None
    page_index: int = Field(..., ge=0)
    page_label: str | None = None
    region_id: str | None = None
    reliability: RegionReliability = "verified_region"
    text: str
    latex: str | None = None
    symbolic_tokens: str = ""
    kind: PassageKind = "prose"
    speaker: str | None = None
    timestamp: str | None = None


class SectionNode(BaseModel):
    """Hierarchical document outline node (PageIndex-inspired tree)."""

    model_config = ConfigDict(extra="forbid")

    section_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=1)
    level: int = Field(default=1, ge=1, le=6)
    page_start: int = Field(default=0, ge=0)
    page_end: int = Field(default=0, ge=0)
    parent_id: str | None = None
    passage_ids: list[str] = Field(default_factory=list)
    children: list[SectionNode] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_page_range(self) -> SectionNode:
        if self.page_end < self.page_start:
            self.page_end = self.page_start
        return self


class PageManifest(BaseModel):
    """Physical page metadata keeping physical page_index separate from printed page_label."""

    model_config = ConfigDict(extra="forbid")

    page_index: int = Field(..., ge=0)
    page_label: str = Field(..., min_length=1)
    width: float = Field(..., gt=0.0)
    height: float = Field(..., gt=0.0)
    rotation: int = Field(default=0)
    reliability: RegionReliability = "verified_region"
    text_char_count: int = Field(default=0, ge=0)
    image_object_count: int = Field(default=0, ge=0)
    path_object_count: int = Field(default=0, ge=0)
    warnings: list[str] = Field(default_factory=list)

    @field_validator("rotation")
    @classmethod
    def _normalize_rotation(cls, value: int) -> int:
        normalized = value % 360
        if normalized not in (0, 90, 180, 270):
            raise ValueError(f"Page rotation must be a multiple of 90 degrees, got {value}")
        return normalized


class ManifestStats(BaseModel):
    """Summary metrics for a parsed source manifest."""

    model_config = ConfigDict(extra="forbid")

    page_count: int = Field(default=0, ge=0)
    section_count: int = Field(default=0, ge=0)
    passage_count: int = Field(default=0, ge=0)
    region_count: int = Field(default=0, ge=0)
    verified_region_count: int = Field(default=0, ge=0)
    uncertain_region_count: int = Field(default=0, ge=0)
    page_only_count: int = Field(default=0, ge=0)
    estimated_megapixels: float = Field(default=0.0, ge=0.0)
    parse_ms: int = Field(default=0, ge=0)


class SourceManifest(BaseModel):
    """Canonical output of DocumentParserProvider (v3 contract)."""

    model_config = ConfigDict(extra="forbid")

    source_name: str = Field(..., min_length=1)
    mime_type: str = Field(..., min_length=1)
    role: SourceRole = "dispensa"
    parser_version: str = Field(default=PARSER_VERSION)
    parser_provider: str = Field(default="native_digital_pdf")
    sections: list[SectionNode] = Field(default_factory=list)
    pages: list[PageManifest] = Field(default_factory=list)
    passages: list[PassageItem] = Field(default_factory=list)
    regions: list[RegionItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    stats: ManifestStats = Field(default_factory=ManifestStats)

    def passages_for_page(self, page_index: int) -> list[PassageItem]:
        """Return all passages belonging to a given 0-based physical page."""
        return [p for p in self.passages if p.page_index == page_index]

    def regions_for_page(self, page_index: int) -> list[RegionItem]:
        """Return all regions belonging to a given 0-based physical page."""
        return [r for r in self.regions if r.page_index == page_index]


class ZipParseResult(BaseModel):
    """Parsed bundle output when uploading a ZIP archive of course materials."""

    model_config = ConfigDict(extra="forbid")

    archive_name: str = Field(..., min_length=1)
    file_count: int = Field(..., ge=0)
    total_uncompressed_bytes: int = Field(..., ge=0)
    manifests: list[SourceManifest] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class MathVerifyRequest(BaseModel):
    """Server-side authoritative symbolic verification request."""

    model_config = ConfigDict(extra="forbid")

    student_latex: str = Field(..., min_length=1, max_length=512)
    expected_latex: str = Field(..., min_length=1, max_length=512)
    variables: dict[str, str] = Field(default_factory=dict)
    domain_constraints: list[str] = Field(default_factory=list)
    check_domain: bool = True
    timeout_seconds: float = Field(default=2.0, gt=0.05, le=10.0)

    @field_validator("variables")
    @classmethod
    def _validate_variables(cls, value: dict[str, str]) -> dict[str, str]:
        cleaned: dict[str, str] = {}
        for var_name, assumption in value.items():
            if not var_name or not var_name.replace("_", "").isalnum():
                raise ValueError(f"Invalid variable name: {var_name!r}")
            normalized = assumption.strip().lower()
            if normalized not in ALLOWED_VAR_ASSUMPTIONS:
                raise ValueError(
                    f"Unsupported assumption {assumption!r} for variable {var_name!r}. "
                    f"Allowed: {sorted(ALLOWED_VAR_ASSUMPTIONS)}"
                )
            cleaned[var_name] = normalized
        return cleaned

    @field_validator("domain_constraints")
    @classmethod
    def _validate_constraints(cls, value: list[str]) -> list[str]:
        if len(value) > 32:
            raise ValueError("Too many domain_constraints (max 32)")
        cleaned: list[str] = []
        for item in value:
            s = item.strip()
            if not s:
                continue
            if len(s) > 128:
                raise ValueError("Single domain constraint exceeds 128 characters")
            cleaned.append(s)
        return cleaned


class MathVerifyResponse(BaseModel):
    """Ternary authoritative result from the sandboxed SymPy oracle."""

    model_config = ConfigDict(extra="forbid")

    verdict: MathVerdict
    equivalent_algebraically: bool | None = None
    domain_matches: bool | None = None
    missing_domain_exclusions: list[str] = Field(default_factory=list)
    extra_domain_exclusions: list[str] = Field(default_factory=list)
    normalized_student: str | None = None
    normalized_expected: str | None = None
    diagnostic: str


class HealthResponse(BaseModel):
    """Health check response for /health."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"] = "ok"
    service: str = "stem-worker"
    version: str
    parser_version: str
    ocr_mode: str
    auth_enabled: bool


SectionNode.model_rebuild()
