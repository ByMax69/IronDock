"""IronDock FastAPI application factory and static SPA serving."""

from __future__ import annotations

from contextlib import asynccontextmanager
import html
from pathlib import Path
import re

from fastapi import FastAPI, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.audit import configure_logging
from app.core.config import Settings, get_settings
from app.core.security import AuthStore
from app.routers import auth, containers, host, ntfy, search, vms, workflows, ws
from app.services.container import build_services


def create_app(settings_override: Settings | None = None) -> FastAPI:
    settings = settings_override or get_settings()
    configure_logging("DEBUG" if settings.irondock_env == "development" else "INFO")
    services = build_services(settings)
    auth_store = AuthStore(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await app.state.services.telemetry_hub.start()
        await app.state.services.smart_scheduler.start()
        await app.state.services.workflow_service.start()
        try:
            yield
        finally:
            await app.state.services.workflow_service.stop()
            await app.state.services.smart_scheduler.stop()
            await app.state.services.telemetry_hub.stop()
            if (
                app.state.services.host_service.flush_on_shutdown
                and not app.state.services.host_service.ram_only
            ):
                app.state.services.host_service._persist_24h_history(force=True)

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
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-IronDock-Secret"],
    )

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next):
        response: Response | None = None
        # CSRF Origin/Referer check for cookie-authenticated mutating requests
        if (
            request.method in {"POST", "PUT", "PATCH", "DELETE"}
            and request.url.path.startswith("/api/")
            and request.url.path != "/api/v1/auth/login"
            and not request.headers.get("authorization")
            and request.cookies.get(settings.cookie_name)
        ):
            origin = request.headers.get("origin") or ""
            referer = request.headers.get("referer") or ""
            host_header = request.headers.get("host") or ""
            allowed_origins = set(settings.cors_origin_list)
            if host_header:
                allowed_origins.add(f"http://{host_header}")
                allowed_origins.add(f"https://{host_header}")
            if origin and origin not in allowed_origins:
                response = JSONResponse(
                    status_code=403,
                    content={"error": {"code": "CSRF_ORIGIN_MISMATCH", "message": "Origine CSRF non autorisée."}},
                )
            elif not origin and referer and not any(referer.startswith(o + "/") or referer == o for o in allowed_origins):
                response = JSONResponse(
                    status_code=403,
                    content={"error": {"code": "CSRF_REFERER_MISMATCH", "message": "Referer CSRF non autorisé."}},
                )

        if response is None:
            response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "media-src 'self' data: blob:; "
            "font-src 'self' data:; "
            "worker-src 'self' blob:; "
            "connect-src 'self' ws: wss:; "
            "frame-ancestors 'self'; "
            "base-uri 'self'; "
            "form-action 'self';",
        )
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.url.path == "/sw.js":
            response.headers["Cache-Control"] = "no-cache"
            response.headers["Service-Worker-Allowed"] = "/"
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
    app.include_router(ntfy.router)
    app.include_router(workflows.router)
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

        safe_console_vm_id_re = re.compile(r"^[a-zA-Z0-9._-]{1,128}$")
        allowed_console_protos = {"vnc", "spice", "serial"}

        @app.api_route("/console/{vm_id}", methods=["GET", "HEAD"], include_in_schema=False)
        async def serve_vm_console_webapp(
            vm_id: str,
            request: Request,
            proto: str = Query(default="vnc"),
        ):
            """Serve index.html with server-side injected per-VM PWA manifest, title & icon.

            Browsers (iOS Safari 'Add to Home Screen' and Chrome/Android 'beforeinstallprompt')
            read <link rel='manifest'>, <title>, <meta apple-mobile-web-app-title> and
            <link apple-touch-icon> from the initial HTML response before JS executes.
            """
            raw_html = (static_path / "index.html").read_text(encoding="utf-8")
            if not safe_console_vm_id_re.match(vm_id):
                return HTMLResponse(content=raw_html, headers={"Cache-Control": "no-store"})

            safe_proto = proto.lower() if proto.lower() in allowed_console_protos else "vnc"
            proto_upper = safe_proto.upper()

            # Personalize title ONLY when authenticated via valid session cookie (anti-leak)
            page_title = f"Console {proto_upper} — IronDock"
            ios_title = f"VM {proto_upper}"
            cookie_token = request.cookies.get(settings.cookie_name)
            if cookie_token:
                try:
                    auth_store.decode_token(cookie_token)
                    vm = await services.libvirt_service.get_vm(vm_id)
                    clean_name = vm.name.strip()[:40]
                    if clean_name:
                        page_title = f"{clean_name} ({proto_upper}) — Console"
                        ios_title = clean_name[:18]
                except Exception:
                    pass

            manifest_href = f"/api/v1/vms/{vm_id}/manifest.webmanifest?proto={safe_proto}"
            patched = raw_html
            patched = patched.replace(
                '<link rel="manifest" href="/manifest.webmanifest" />',
                f'<link rel="manifest" href="{html.escape(manifest_href, quote=True)}" crossorigin="use-credentials" />',
            )
            patched = patched.replace(
                '<meta name="apple-mobile-web-app-title" content="IronDock" />',
                f'<meta name="apple-mobile-web-app-title" content="{html.escape(ios_title, quote=True)}" />',
            )
            patched = patched.replace(
                '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />',
                '<link rel="apple-touch-icon" sizes="180x180" href="/console-apple-touch-icon.png" />',
            )
            patched = patched.replace(
                '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />',
                '<link rel="icon" type="image/svg+xml" href="/console-icon.svg" />',
            )
            patched = patched.replace(
                '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />',
                "",
            )
            patched = patched.replace(
                "<title>IronDock - Unified Linux Host Control Plane</title>",
                f"<title>{html.escape(page_title, quote=False)}</title>",
            )
            return HTMLResponse(content=patched, headers={"Cache-Control": "no-store"})

        @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
        async def serve_spa(full_path: str):
            if full_path.startswith(("api/", "ws/")):
                return JSONResponse(status_code=404, content={"error": {"code": "HTTP_404", "message": "Not Found"}})
            candidate = (static_path / full_path).resolve()
            if full_path and candidate.is_file() and str(candidate).startswith(str(static_path.resolve())):
                return FileResponse(str(candidate))
            return FileResponse(str(static_path / "index.html"))

    return app


app = create_app()
