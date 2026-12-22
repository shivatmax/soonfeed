"""Readings per post, what is due, and importing a CSV or XLSX (preview first)."""

from fastapi import APIRouter, Form, UploadFile

from .. import numbers, posts
from ..api import Body, guard, open_project

router = APIRouter(prefix="/api/p/{slug}")


class Reading(Body):
    values: dict[str, int | float | str | None]
    captured_at: str | None = None


@router.get("/posts/{pid}/numbers")
@guard
def post_numbers(slug: str, pid: int):
    con = open_project(slug)
    posts.load(con, pid)
    history = numbers.history(con, pid)
    return {"latest": history[-1] if history else None, "history": history}


@router.post("/posts/{pid}/numbers", status_code=201)
@guard
def post_numbers_add(slug: str, pid: int, b: Reading):
    return numbers.add(open_project(slug), pid, b.values, b.captured_at, "typed")


@router.get("/numbers/due")
@guard
def due(slug: str):
    return numbers.due(open_project(slug))


@router.post("/numbers/import")
@guard
def import_file(slug: str, file: UploadFile, apply: bool = False, mapping: str = Form(""), sheet: str | None = Form(None),
                captured_at: str | None = Form(None)):
    con = open_project(slug)
    data = file.file.read(numbers.MAX_FILE + 1)
    chosen = numbers.parse_mapping(mapping)
    if apply:
        return numbers.apply(con, data, file.filename or "", chosen, sheet, captured_at)
    return numbers.preview(con, data, file.filename or "", chosen, sheet)
