"""Where a clip is zoomed in at each moment. Places are parts of the picture (0 to 1), times are seconds of the scene.

The zoom and pacing numbers follow explainroo and tabretake (both MIT, see NOTICE).
"""

from __future__ import annotations

MOVE = 0.8  # seconds a zoom takes
NEAREST, CLOSEST, FIT = 1.4, 2.5, 0.7  # how far a zoom goes, and how much of the view the box may fill
RAPID = 1.5  # moments closer together than this share one view
RING = 0.6  # seconds a click ring grows and fades
WHOLE = (1.0, 0.5, 0.5)


def view(box: list[float]) -> tuple[float, float, float]:
    """(zoom, centre x, centre y) that shows this box, never past the edge of the picture."""
    x, y, w, h = box
    size = max(w, h)
    if size > 1 / NEAREST:
        return WHOLE
    z = min(CLOSEST, max(NEAREST, FIT / size))
    half = 0.5 / z
    return (z, min(1 - half, max(half, x + w / 2)), min(1 - half, max(half, y + h / 2)))


def _inside(box: list[float], at: tuple[float, float, float]) -> bool:
    z, cx, cy = at
    half = 0.45 / z
    x, y, w, h = box
    return x >= cx - half and x + w <= cx + half and y >= cy - half and y + h <= cy + half


def _union(a: list[float], b: list[float]) -> list[float]:
    x, y = min(a[0], b[0]), min(a[1], b[1])
    return [x, y, max(a[0] + a[2], b[0] + b[2]) - x, max(a[1] + a[3], b[1] + b[3]) - y]


def shown(steps: list[dict], length: float, start: float = 0, speed: float = 1) -> list[tuple[float, list[float], bool]]:
    """The moments that fall inside the part of the clip that plays, in scene seconds."""
    got = [((s["at"] - start) / speed, s["box"], bool(s.get("click"))) for s in steps if s["at"] >= start]
    return sorted((g for g in got if g[0] < length - 0.1), key=lambda g: g[0])


def plan(steps: list[dict], length: float, start: float = 0, speed: float = 1) -> dict:
    groups: list[dict] = []
    clicks = []
    for t, box, click in shown(steps, length, start, speed):
        g = groups[-1] if groups else None
        if g and t - g["last"] < RAPID:  # quick steps: one view that holds them all
            g["box"], g["last"] = _union(g["box"], box), t
        elif g and view(g["box"])[0] > 1 and _inside(box, view(g["box"])) and view(box)[0] <= view(g["box"])[0] * 1.4:
            g["last"] = t  # already in view: stay still
        else:
            groups.append({"box": box, "first": t, "last": t})
        if click:
            clicks.append((t, box[0] + box[2] / 2, box[1] + box[3] / 2))
    moves: list[dict] = []
    now, free = WHOLE, 0.0

    def go(to: tuple, at: float, seconds: float) -> None:
        moves.append({"at": at, "seconds": seconds, "from": sample(moves, at), "to": to})

    for g in groups:
        to = view(g["box"])
        if to != now:
            go(to, max(g["first"] - MOVE, free, 0.0), MOVE)
            now = to
        free = g["last"] + 0.25
    if now != WHOLE:  # back to the whole picture before the scene ends
        at = min(max(groups[-1]["last"] + 0.6, length - MOVE - 0.5), max(0.0, length - 0.5))
        go(WHOLE, at, max(0.2, min(MOVE, length - at - 0.1)))
    return {"moves": moves, "clicks": clicks}


def sample(moves: list[dict], t: float) -> tuple[float, float, float]:
    move = next((m for m in reversed(moves) if m["at"] <= t), None)
    if not move:
        return WHOLE
    p = min(1.0, (t - move["at"]) / move["seconds"])
    if p >= 1:
        return move["to"]
    p = p * p * (3 - 2 * p)  # starts and stops gently
    (z0, x0, y0), (z1, x1, y1) = move["from"], move["to"]
    z = z0 + (z1 - z0) * p
    # moving the scaled offsets, not the centre, keeps a corner that is in view in view all the way
    return (z, (x0 * z0 + (x1 * z1 - x0 * z0) * p) / z, (y0 * z0 + (y1 * z1 - y0 * z0) * p) / z)


def frame(camera: dict, t: float) -> dict:
    """What the page needs for one frame."""
    z, x, y = sample(camera["moves"], t)
    ring = next(([cx, cy, round((t - at) / RING, 3)] for at, cx, cy in reversed(camera["clicks"]) if 0 <= t - at < RING), None)
    return {"z": round(z, 5), "x": round(x, 5), "y": round(y, 5), "ring": ring}
