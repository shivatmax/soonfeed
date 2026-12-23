"""The next free day and time for a post, on the project's clock. It only suggests: moving a post never approves it."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from . import posts, templates

DEFAULT = "09:00"
AHEAD = 60  # days
LEAD = timedelta(minutes=15)


def usual_times(con, platform: str, everything: list[dict] | None = None) -> list[str]:
    """The times this project posts there: from posts that are out, else its own templates, else 09:00."""
    zone = ZoneInfo(con.ws.tz)
    used: Counter = Counter()
    for p in everything if everything is not None else posts.load_many(con):
        stamp = p["scheduled_at"] or p["published_at"]
        if p["platform"] != platform or p["status"] not in ("published", "handed_over") or not stamp:
            continue
        at = posts.parse_iso(stamp).astimezone(zone)
        if not p["scheduled_at"]:  # a pasted link gives a time to the minute
            at = at.replace(minute=at.minute // 15 * 15)
        used[f"{at:%H:%M}"] += 1
    if not used:
        used.update(s["time"] for t in templates.listing(con.ws)["templates"] if t["source"] == "project" for s in t["steps"] if s["platform"] == platform)
    return sorted(t for t, _ in used.most_common(3)) or [DEFAULT]


def taken_days(con, platform: str, everything: list[dict], skip: dict | None = None) -> set[str]:
    zone = ZoneInfo(con.ws.tz)
    out = set()
    for p in everything:
        stamp = p["published_at"] or p["scheduled_at"]
        if p["platform"] != platform or p["status"] in ("idea", "skipped") or not stamp:
            continue
        if skip and (p["id"] == skip["id"] or (skip["option_group"] and p["option_group"] == skip["option_group"])):
            continue
        out.add(posts.parse_iso(stamp).astimezone(zone).date().isoformat())
    return out


def next_free(con, post_id: int, now: datetime | None = None) -> dict:
    now = now or posts.utcnow()
    post = posts.load(con, post_id, now)
    if post["status"] in ("published", "skipped"):
        raise posts.Conflict("This post is out or set aside, so it has no next time.")
    everything = posts.load_many(con, now=now)
    taken, times = taken_days(con, post["platform"], everything, post), usual_times(con, post["platform"], everything)
    today = now.astimezone(ZoneInfo(con.ws.tz)).date()
    for n in range(AHEAD):
        day = (today + timedelta(days=n)).isoformat()
        if day in taken:
            continue
        for time in times:
            try:
                when = posts.parse_iso(posts.to_utc(day, time, con.ws.tz))
            except posts.Invalid:  # the clocks skip it that day
                continue
            if when >= now + LEAD:
                return {"local_date": day, "local_time": time, "tz": con.ws.tz}
    raise posts.Invalid(f"Every one of the next {AHEAD} days has a post already. Pick a day yourself.")
