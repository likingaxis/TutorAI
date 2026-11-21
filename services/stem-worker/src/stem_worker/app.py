"""FastAPI microservice exposing TutorAI STEM Worker endpoints."""

from __future__ import annotations

import hmac
import os

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Response, UploadFile
from fastapi.responses import JSONResponse

from . import PARSER_VERSION, __version__
from .guards import ImportGuardError, validate_pdf_limits
from .math_oracle import verify_math
from .models import (
    HealthResponse,
    ImportLimits,
    MathVerifyRequest,
    MathVerifyResponse,
    SourceManifest,
    SourceRole,
    ZipParseResult,
)
from .parser_provider import is_zip_payload, parse_document, parse_zip_archive
from .pdf_renderer import crop_region_webp, render_page_webp


def _active_token() -> str:
    return os.getenv("STEM_WORKER_TOKEN", "").strip()


def require_bearer_token(authorization: str | None = Header(default=None)) -> None:
    """Enforce optional Bearer token authentication when STEM_WORKER_TOKEN is configured."""
    expected = _active_token()
    if not expected:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail={"code": "UNAUTHORIZED", "detail": "Missing or malformed Bearer token."},
        )
    provided = authorization[len("Bearer ") :].strip()
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail={"code": "UNAUTHORIZED", "detail": "Invalid Bearer token."},
        )


def create_app() -> FastAPI:
    """Create and configure the TutorAI STEM Worker FastAPI application."""
    application = FastAPI(
        title="TutorAI STEM Worker",
        version=__version__,
        description=(
            "Safe document ingestion (ZIP/PDF/Markdown), pypdfium2 WebP rendering & cropping, "
            "symbolic indexing, and sandboxed SymPy mathematical oracle."
        ),
    )

    @application.exception_handler(ImportGuardError)
    async def _guard_error_handler(_request: object, exc: ImportGuardError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content=exc.to_dict())

    @application.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service="stem-worker",
            version=__version__,
            parser_version=PARSER_VERSION,
            ocr_mode=os.getenv("OCR_MODE", "local_native"),
            auth_enabled=bool(_active_token()),
        )

    @application.post(
        "/parse/file",
        response_model=SourceManifest | ZipParseResult,
        dependencies=[Depends(require_bearer_token)],
    )
    def parse_file_endpoint(
        file: UploadFile = File(...),
        role: SourceRole = Form(default="dispensa"),
        ocr_mode: str | None = Form(default=None),
    ) -> SourceManifest | ZipParseResult:
        filename = file.filename or "uploaded_source"
        mime_type = file.content_type or "application/octet-stream"
        content = file.file.read()
        if not content:
            raise ImportGuardError("EMPTY_FILE", "Uploaded file is empty.", status_code=400)

        limits = ImportLimits.from_env()
        if is_zip_payload(filename, mime_type, content):
            return parse_zip_archive(
                content,
                archive_name=filename,
                role=role,
                limits=limits,
                ocr_mode=ocr_mode,
            )

        return parse_document(
            content,
            source_name=filename,
            mime_type=mime_type,
            role=role,
            limits=limits,
            ocr_mode=ocr_mode,
        )

    @application.post(
        "/render/crop",
        dependencies=[Depends(require_bearer_token)],
        responses={200: {"content": {"image/webp": {}}}},
    )
    def render_crop_endpoint(
        file: UploadFile = File(...),
        page_index: int = Form(..., ge=0),
        x0: float | None = Form(default=None),
        y0: float | None = Form(default=None),
        x1: float | None = Form(default=None),
        y1: float | None = Form(default=None),
        dpi: int = Form(default=180, ge=24, le=400),
    ) -> Response:
        pdf_bytes = file.file.read()
        if not pdf_bytes:
            raise ImportGuardError("EMPTY_FILE", "Uploaded PDF file is empty.", status_code=400)

        limits = ImportLimits.from_env()
        summary = validate_pdf_limits(pdf_bytes, limits, target_dpi=dpi)
        if page_index >= summary.page_count:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "PAGE_OUT_OF_RANGE",
                    "detail": (
                        f"Requested page_index {page_index} is out of range "
                        f"(PDF has {summary.page_count} pages)."
                    ),
                },
            )

        coords = (x0, y0, x1, y1)
        if any(c is not None for c in coords):
            if not all(c is not None for c in coords):
                raise HTTPException(
                    status_code=422,
                    detail={
                        "code": "INCOMPLETE_BBOX",
                        "detail": "All four coordinates x0, y0, x1, y1 must be provided together.",
                    },
                )
            try:
                webp_bytes = crop_region_webp(
                    pdf_bytes,
                    page_index,
                    (float(x0), float(y0), float(x1), float(y1)),  # type: ignore[arg-type]
                    dpi=dpi,
                )
            except ValueError as exc:
                raise HTTPException(
                    status_code=422,
                    detail={"code": "INVALID_BBOX", "detail": str(exc)},
                ) from exc
            return Response(
                content=webp_bytes,
                media_type="image/webp",
                headers={
                    "X-Page-Index": str(page_index),
                    "X-Crop-Mode": "region",
                },
            )

        webp_bytes, width_px, height_px, rotation = render_page_webp(
            pdf_bytes, page_index, dpi=dpi
        )
        return Response(
            content=webp_bytes,
            media_type="image/webp",
            headers={
                "X-Page-Index": str(page_index),
                "X-Crop-Mode": "full_page",
                "X-Image-Width": str(width_px),
                "X-Image-Height": str(height_px),
                "X-Page-Rotation": str(rotation),
            },
        )

    @application.post(
        "/verify/math",
        response_model=MathVerifyResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    def verify_math_endpoint(request: MathVerifyRequest) -> MathVerifyResponse:
        # Plain sync handler runs in FastAPI's worker threadpool so the async loop stays responsive.
        return verify_math(request)

    return application


app = create_app()
