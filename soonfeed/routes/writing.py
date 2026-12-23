"""Better writing: the questions before it, the story bank, gold posts and rules learned from edits."""

from __future__ import annotations

from fastapi import APIRouter

from .. import stories, voice
from ..api import Body, guard, open_project
from ..posts import Invalid

router = APIRouter(prefix="/api/p/{slug}")


class Answer(Body):
    question: str
    answer: str = ""


class Story(Body):
    answers: list[Answer]
    idea_id: int | None = None
    brief: str = ""


class Past(Body):
    platform: str
    text: str


class Gold(Body):
    posts: list[Past]


class Decision(Body):
    key: str
    accept: bool


@router.get("/questions")
@guard
def question_list(slug: str, idea_id: int | None = None, brief: str = ""):
    return stories.questions(open_project(slug), idea_id, brief)


@router.post("/stories")
@guard
def story_new(slug: str, b: Story):
    return {"saved": stories.save(open_project(slug), [a.model_dump() for a in b.answers], b.idea_id, b.brief)}


@router.post("/gold", status_code=201)
@guard
def gold_new(slug: str, b: Gold):
    if not 1 <= len(b.posts) <= 5:
        raise Invalid("Paste 1 to 5 posts.")
    con = open_project(slug)
    return {"files": [voice.add_gold(con.ws, p.platform, p.text) for p in b.posts]}


@router.post("/posts/{pid}/gold", status_code=201)
@guard
def gold_from_post(slug: str, pid: int):
    return {"file": voice.keep_post(open_project(slug), pid)}


@router.get("/voice/suggestion")
@guard
def suggestion(slug: str):
    return voice.suggestion(open_project(slug))


@router.post("/voice/suggestion", status_code=204)
@guard
def suggestion_answer(slug: str, b: Decision):
    voice.decide(open_project(slug), b.key, b.accept)
