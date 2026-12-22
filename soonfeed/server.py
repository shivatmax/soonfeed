"""The local web server: the API plus the built web app. It listens on this computer only."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import importlib
import logging
import pkgutil
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from . import APP_NAME, api, db, engine, jobs, routes, workspace
from .video.page import TEMPLATES

WEBAPP = Path(__file__).resolve().parent / "webapp"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "testserver"}


def page_rules() -> str:
    """What our pages may load: only what this server sends. Card previews are frames made from text, which follow these rules
    too, so their one script is named by its fingerprint and their styles and built-in fonts are allowed."""
    fit = base64.b64encode(hashlib.sha256((TEMPLATES / "fit.js").read_text(encoding="utf-8").encode()).digest()).decode()
    return (f"default-src 'none'; script-src 'self' 'sha256-{fit}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; "
            "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; "
            "frame-ancestors 'none'")


@asynccontextmanager
async def _open_until_closed(_app: FastAPI):
    yield
    await asyncio.to_thread(jobs.end_all)
    engine.end_all()


def create_app(extra_hosts: set[str] | None = None) -> FastAPI:
    hosts = LOCAL_HOSTS | (extra_hosts or set())
    app = FastAPI(title=APP_NAME, docs_url=None, redoc_url=None, openapi_url="/api/openapi.json", lifespan=_open_until_closed)
    page_headers = {"Content-Security-Policy": page_rules(), "X-Content-Type-Options": "nosniff"}

    @app.middleware("http")
    async def only_this_computer(request: Request, call_next):
        """Another website open in your browser must not read or change your posts (DNS rebinding, cross-site requests)."""
        if (request.url.hostname or "").lower() not in hosts:
            return PlainTextResponse(f"{APP_NAME} answers only on this computer.", status_code=403)
        origin = request.headers.get("origin")
        # the port counts too: another program's page on this computer is another website
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin is not None and origin.partition("://")[2] != request.headers.get("host"):
            return PlainTextResponse("That request came from another website.", status_code=403)
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def not_valid(_request: Request, e: RequestValidationError):
        """What is wrong and where, without repeating what was sent: it may hold NaN, which an answer can't carry."""
        return JSONResponse({"detail": [{k: x[k] for k in ("type", "loc", "msg")} for x in e.errors()]}, status_code=422)

    jobs.load_kinds()
    for ws in workspace.projects():
        try:
            jobs.tidy(db.connect(ws))
        except Exception as e:  # a damaged project must not stop the others from opening
            logging.getLogger("soonfeed").warning("%s could not be opened: %s", ws.slug, e)

    app.include_router(api.root)
    app.include_router(api.project)
    for mod in sorted(m.name for m in pkgutil.iter_modules(routes.__path__)):  # each file in routes/ adds `router`
        app.include_router(importlib.import_module(f"{routes.__name__}.{mod}").router)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    def no_such_api(rest: str):
        return JSONResponse({"detail": "Not found"}, status_code=404)

    if (WEBAPP / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=WEBAPP / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str):
        """Any page address opens the app, so links and reloads work."""
        file = (WEBAPP / path).resolve()
        if path and WEBAPP in file.parents and file.is_file():
            return FileResponse(file, headers=page_headers)
        index = WEBAPP / "index.html"
        if index.is_file():
            return FileResponse(index, headers=page_headers | {"Cache-Control": "no-cache"})
        return PlainTextResponse("The web app isn't built yet: run `npm install && npm run build` in web/.", status_code=503)

    return app
