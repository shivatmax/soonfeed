"""The planned feeds as one file to send to someone."""

from fastapi import APIRouter
from fastapi.responses import Response

from .. import share
from ..api import guard, open_project

router = APIRouter(prefix="/api/p/{slug}")


@router.get("/share.html")
@guard
def page(slug: str, days: int = 14, drafts: bool = False):
    html = share.page(open_project(slug), days, drafts)
    return Response(html, media_type="text/html; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="planned-posts.html"'})
