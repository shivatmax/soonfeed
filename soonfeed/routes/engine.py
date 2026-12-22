"""Which AI writes. One choice for the whole app; it sits under a project's address like the other routes. No key passes through here."""

from __future__ import annotations

from functools import wraps

from fastapi import APIRouter, HTTPException

from .. import engine
from ..api import Body, guard, open_project

router = APIRouter(prefix="/api/p/{slug}/engine")


class Choice(Body):
    engine: str = ""
    model: str = ""
    base_url: str = ""
    key_env: str = ""
    keychain: bool = False


def plainly(fn):
    """An engine problem is something the person can fix: say it."""
    @wraps(fn)
    def inner(*a, **k):
        try:
            return fn(*a, **k)
        except engine.EngineError as e:
            raise HTTPException(422, str(e)) from e
    return inner


@router.get("")
@guard
@plainly
def engine_status(slug: str):
    open_project(slug)
    return engine.status()


@router.get("/detect")
@guard
def engine_detect(slug: str):
    open_project(slug)
    return engine.detect()


@router.put("")
@guard
@plainly
def engine_choose(slug: str, b: Choice):
    open_project(slug)
    engine.save_config(b.model_dump())
    return engine.status()


@router.post("/test")
@guard
@plainly
def engine_try(slug: str):
    open_project(slug)
    return engine.test()
