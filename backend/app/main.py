"""IronDock FastAPI application factory and static SPA serving."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.audit import configure_logging
from app.core.config import Settings, get_settings
from app.core.security import AuthStore
from app.routers import auth, containers, host, search, vms, ws
from app.services.container import build_services


def create_app(settings_override: Settings | None = None) -> FastAPI:
    settings = settings_override or get_settings()
    configure_logging("DEBUG" if settings.irondock_env == "development" else "INFO")
    services = build_services(settings)
    auth_store = AuthStore(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await app.state.services.telemetry_hub.start()
        try:
            yield
        finally:
            await app.state.services.telemetry_hub.stop()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Console web unifiée inspirée d'OpenShift pour administrer un hôte Linux (KVM/libvirt, Docker, SMART).",
        docs_url="/api/docs" if settings.irondock_env != "production" else None,
        redoc_url="/api/redoc" if settings.irondock_env != "production" else None,
        lifespan=lifespan,
    )
    app.state.services = services
    app.state.auth_store = auth_store

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next):
        response: Response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        return response

    @app.exception_handler(StarletteHTTPException)
    async def structured_http_exception_handler(_request: Request, exc: StarletteHTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": f"HTTP_{exc.status_code}",
                    "message": str(exc.detail),
                }
            },
        )

    app.include_router(auth.router)
    app.include_router(host.router)
    app.include_router(vms.router)
    app.include_router(containers.router)
    app.include_router(search.router)
    app.include_router(ws.router)

    # Serve compiled React SPA in production container
    static_path = Path(settings.static_dir)
    if static_path.exists() and (static_path / "index.html").exists():
        assets_dir = static_path / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str):
            if full_path.startswith(("api/", "ws/")):
                return JSONResponse(status_code=404, content={"error": {"code": "HTTP_404", "message": "Not Found"}})
            candidate = (static_path / full_path).resolve()
            if full_path and candidate.is_file() and str(candidate).startswith(str(static_path.resolve())):
                return FileResponse(str(candidate))
            return FileResponse(str(static_path / "index.html"))

    return app


app = create_app()
