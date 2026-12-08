from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import RateLimiter, router
from app.config import DB_PATH, MAX_UPLOAD, STATIC
from app.core.errors import AnalysisError
from app.db.database import Database
from app.db.seed import seed


def error_response(code, message, status, hint=None):
    return JSONResponse({"error": {"code": code, "message": message, "hint": hint}}, status_code=status)


def create_app(db_path=DB_PATH):
    @asynccontextmanager
    async def lifespan(application):
        seed(application.state.database)
        yield

    application = FastAPI(title="TP53 Explorer", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None)
    application.state.database = Database(db_path)
    application.state.limiter = RateLimiter()
    application.include_router(router)
    application.mount("/static", StaticFiles(directory=STATIC), name="static")

    @application.get("/", include_in_schema=False)
    def index():
        return FileResponse(STATIC / "index.html")

    @application.get("/docs", include_in_schema=False)
    def docs():
        return get_swagger_ui_html(
            openapi_url="/openapi.json",
            title="TP53 Explorer · API",
            swagger_js_url="/static/vendor/swagger-ui-bundle.js",
            swagger_css_url="/static/vendor/swagger-ui.css",
            swagger_favicon_url="/static/icon.svg",
        )

    @application.middleware("http")
    async def request_limits(request, call_next):
        if request.method == "POST" and request.url.path.startswith("/api/"):
            maximum = MAX_UPLOAD + 64 * 1024
            declared = request.headers.get("content-length", "0")
            if not declared.isdecimal():
                return error_response("INVALID_REQUEST", "Ukuran permintaan tidak valid.", 400)
            if int(declared) > maximum:
                return error_response("FILE_TOO_LARGE", "Ukuran file melebihi 5 MB.", 413)
            if declared == "0" and "transfer-encoding" in request.headers:
                size = 0
                chunks = []
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > maximum:
                        return error_response("FILE_TOO_LARGE", "Ukuran file melebihi 5 MB.", 413)
                    chunks.append(chunk)
                request._body = b"".join(chunks)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/structures"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @application.exception_handler(AnalysisError)
    async def domain_error(_request: Request, exc: AnalysisError):
        return error_response(exc.code, str(exc), exc.status, exc.hint)

    @application.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, exc: RequestValidationError):
        fields = ", ".join(str(err["loc"][-1]) for err in exc.errors()[:3])
        return error_response("INVALID_REQUEST", f"Periksa parameter atau isian formulir: {fields}.", 422)

    return application


app = create_app()
