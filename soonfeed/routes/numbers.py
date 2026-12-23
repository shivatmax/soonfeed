"""Readings per post, what is due, importing a CSV or XLSX (preview first), and what follows a post: comments, a range, the next time."""

from fastapi import APIRouter, Form, UploadFile

from .. import golive, numbers, posts, slots
from ..api import Body, guard, open_project
from ..pipeline import learn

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


class Answered(Body):
    done: bool


@router.post("/posts/{pid}/comments")
@guard
def comments_answered(slug: str, pid: int, b: Answered):
    golive.answered(open_project(slug), pid, b.done)
    return {"done": b.done}


@router.get("/posts/{pid}/range")
@guard
def post_range(slug: str, pid: int):
    """For a planned post the views of posts like it; for one that is out, what it did."""
    con = open_project(slug)
    post = posts.load(con, pid)
    if post["status"] == "published":
        return {"range": None, "result": learn.result(con, post)}
    planned = post["scheduled_at"] and post["status"] not in ("idea", "skipped")
    return {"range": learn.range_for(con, post) if planned else None, "result": None}


@router.get("/posts/{pid}/next-slot")
@guard
def next_slot(slug: str, pid: int):
    return slots.next_free(open_project(slug), pid)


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
