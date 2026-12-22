from fastapi import APIRouter

from .. import templates, workspace
from ..api import Body, full, guard, open_project

router = APIRouter(prefix="/api/p/{slug}")


class FromTemplate(Body):
    template: str
    name: str
    anchor_date: str
    times: dict[str, str] | None = None


class SaveAs(Body):
    name: str


@router.get("/templates")
@guard
def template_list(slug: str):
    return templates.listing(workspace.get(slug))


@router.post("/sequences/from-template", status_code=201)
@guard
def sequence_from_template(slug: str, b: FromTemplate):
    con = open_project(slug)
    sequence, made = templates.create_campaign(con, b.template, b.name, b.anchor_date, b.times)
    return {"sequence": sequence, "posts": [full(con, p) for p in made]}


@router.post("/sequences/{sid}/save-as-template", status_code=201)
@guard
def sequence_save(slug: str, sid: int, b: SaveAs):
    return templates.save_campaign(open_project(slug), sid, b.name)
