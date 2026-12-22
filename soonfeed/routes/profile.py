"""Profile photos and the backup button."""
from fastapi import APIRouter, UploadFile
from fastapi.responses import FileResponse

from .. import db, profile_photo, workspace
from ..api import guard, open_project

router = APIRouter(prefix="/api/p/{slug}")


@router.put("/profile/{platform}/photo")
@guard
def photo_put(slug: str, platform: str, file: UploadFile):
    ws = workspace.get(slug)
    data = file.file.read(profile_photo.MAX_BYTES + 1)  # never more than the cap in memory
    return {"avatar": profile_photo.save(ws, platform, data)}


@router.get("/profile/{platform}/photo")
@guard
def photo_get(slug: str, platform: str):
    path = profile_photo.find(workspace.get(slug), platform)
    return FileResponse(path, headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


@router.delete("/profile/{platform}/photo", status_code=204)
@guard
def photo_delete(slug: str, platform: str):
    profile_photo.remove(workspace.get(slug), platform)


@router.post("/backup")
@guard
def backup_now(slug: str):
    path = db.backup(open_project(slug))
    return {"file": path.name}
