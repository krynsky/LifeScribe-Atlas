"""FastAPI application factory with local security boundary and SPA static serving."""

from __future__ import annotations

import ipaddress
import os
from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from lifescribe import __version__
from lifescribe.api.routers import analytics, career, chat, docs, enrichment, finance, genealogy, health, items, jobs, people, profile, rules, search, sources, storage, taxonomy
from lifescribe.api.routers.enrichment import is_lan_request_authenticated
from lifescribe.api.runtime import AppRuntime

PROJECT_ROOT = Path(__file__).resolve().parents[4]
WEB_DIST_DIR = PROJECT_ROOT / "web" / "dist"


def _is_loopback_host(host: str | None) -> bool:
    if not host:
        return False
    low = host.lower().strip("[]")
    return low in ("127.0.0.1", "localhost", "::1") or low.endswith(".localhost")


def _is_loopback_or_lan_host(host: str | None) -> bool:
    if not host:
        return False
    low = host.lower().strip("[]")
    if _is_loopback_host(low) or low.endswith(".local") or low.endswith(".lan"):
        return True
    try:
        ip = ipaddress.ip_address(low)
        return ip.is_loopback or ip.is_private
    except ValueError:
        # Allow single-label container/LAN hostnames when LAN auth is explicitly enabled
        return "." not in low and low.replace("-", "").replace("_", "").isalnum()


def create_app(
    data_dir: Path | str | None = None,
    bootstrap_path: Path | None = None,
    *,
    llm_transport: httpx.AsyncBaseTransport | None = None,
    embed_override: Callable[[list[str]], list[list[float]]] | None = None,
    transcribe_override: Callable[[Path], list[dict[str, object]]] | None = None,
    ocr_override: Callable[[Path], list[tuple[int, str]]] | None = None,
    lan_token: str | None = None,
    enable_watcher: bool = True,
    watch_debounce_override: float | None = None,
) -> FastAPI:
    runtime = AppRuntime(
        explicit_data_dir=data_dir,
        bootstrap_path=bootstrap_path,
        llm_transport=llm_transport,
        embed_override=embed_override,
        transcribe_override=transcribe_override,
        ocr_override=ocr_override,
        enable_watcher=enable_watcher,
        watch_debounce_override=watch_debounce_override,
    )
    resolved_lan_token = (
        lan_token if lan_token is not None else os.getenv("LIFESCRIBE_LAN_TOKEN", "")
    ).strip()
    allow_local_embed = os.getenv("LIFESCRIBE_ALLOW_LOCAL_EMBED", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.runtime.watcher.enqueue_startup_catchup()
        yield
        app.state.runtime.close()

    app = FastAPI(
        title="LifeScribe Atlas",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
    )
    app.state.runtime = runtime
    app.state.lan_token = resolved_lan_token

    @app.middleware("http")
    async def local_security_boundary(request: Request, call_next):
        host = request.url.hostname
        testing = bool(request.client and request.client.host == "testclient" and host == "testserver")
        if resolved_lan_token:
            if not testing and not _is_loopback_or_lan_host(host):
                return JSONResponse({"detail": "Only loopback or private LAN hosts are permitted."}, status_code=403)
        elif not _is_loopback_host(host) and not testing:
            return JSONResponse({"detail": "Local loopback access only."}, status_code=403)

        origin = request.headers.get("origin")
        req_host = request.headers.get("host") or ""
        allowed_origins = {f"http://{req_host}", f"https://{req_host}"}
        if os.getenv("LIFESCRIBE_DEV") == "1":
            allowed_origins.update({"http://localhost:5173", "http://127.0.0.1:5173"})
        if origin and origin not in allowed_origins:
            return JSONResponse({"detail": "Foreign origins cannot access the local archive."}, status_code=403)

        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("x-lifescribe-request") != "1":
                return JSONResponse({"detail": "Missing X-LifeScribe-Request header."}, status_code=403)

        # Optional LAN token authentication gate for headless Ubuntu / Docker mode
        if resolved_lan_token and request.url.path.startswith("/api/"):
            if request.url.path not in ("/api/auth/status", "/api/auth/login", "/api/auth/logout"):
                if not is_lan_request_authenticated(request, resolved_lan_token):
                    return JSONResponse(
                        {"detail": "LAN authentication required.", "auth_required": True},
                        status_code=401,
                    )

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if allow_local_embed:
            frame_ancestors = (
                "frame-ancestors 'self' "
                "http://localhost:* http://127.0.0.1:* "
                "https://localhost:* https://127.0.0.1:* "
                "http://*.localhost https://*.localhost"
            )
        else:
            response.headers["X-Frame-Options"] = "DENY"
            frame_ancestors = "frame-ancestors 'none'"
        response.headers["Cache-Control"] = "no-store"
        embed_frame_allowlist = (
            "https://www.youtube-nocookie.com https://www.youtube.com "
            "https://platform.twitter.com https://syndication.twitter.com "
            "https://player.vimeo.com"
        )
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "img-src 'self' data: blob: https://tiles.openfreemap.org https://server.arcgisonline.com https://*.tile.opentopomap.org https://i.ytimg.com; "
            "style-src 'self' 'unsafe-inline'; "
            "script-src 'self' blob:; "
            "worker-src 'self' blob:; "
            f"frame-src 'self' {embed_frame_allowlist}; "
            f"child-src 'self' blob: {embed_frame_allowlist}; "
            "connect-src 'self' data: blob: https://tiles.openfreemap.org https://server.arcgisonline.com https://*.tile.opentopomap.org; "
            f"{frame_ancestors}; object-src 'none'; base-uri 'none'"
        )
        return response

    @app.exception_handler(ValueError)
    async def value_error_handler(_request: Request, exc: ValueError):
        return JSONResponse({"detail": str(exc)}, status_code=400)

    app.include_router(storage.router)
    app.include_router(profile.router)
    app.include_router(people.router)
    app.include_router(genealogy.router)
    app.include_router(finance.router)
    app.include_router(career.router)
    app.include_router(health.router)
    app.include_router(taxonomy.router)
    app.include_router(analytics.router)
    app.include_router(sources.router)
    app.include_router(jobs.router)
    app.include_router(items.router)
    app.include_router(rules.router)
    app.include_router(search.router)
    app.include_router(chat.router)
    app.include_router(enrichment.router)
    app.include_router(docs.router)

    # Serve built Vite SPA with client-side router fallback
    if WEB_DIST_DIR.is_dir() and (WEB_DIST_DIR / "index.html").is_file():
        assets_dir = WEB_DIST_DIR / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str):
            if full_path.startswith("api/"):
                return JSONResponse({"detail": "Not found."}, status_code=404)
            candidate = (WEB_DIST_DIR / full_path).resolve()
            if full_path and candidate.is_file() and candidate.is_relative_to(WEB_DIST_DIR.resolve()):
                return FileResponse(candidate)
            return FileResponse(WEB_DIST_DIR / "index.html")
    else:

        @app.get("/", include_in_schema=False)
        def setup_hint():
            return JSONResponse(
                {
                    "message": "LifeScribe Atlas backend is running. Build the frontend via: cd web && npm install && npm run build"
                }
            )

    return app
