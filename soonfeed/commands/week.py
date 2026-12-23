"""`soonfeed week <project>`: where the next seven days stand, each item with the command that moves it on."""

from __future__ import annotations

from datetime import timedelta
from zoneinfo import ZoneInfo

from .. import db, golive, posts, slots, workspace
from ..pipeline import ideas

SHOWN = 10


def _cut(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= 80 else text[:79] + "…"


def _section(items: list[dict]) -> dict:
    return {"total": len(items), "items": items[:SHOWN]}


def week(con, now=None) -> dict:
    now = now or posts.utcnow()
    slug, zone = con.ws.slug, ZoneInfo(con.ws.tz)
    today = now.astimezone(zone).date()
    days = [(today + timedelta(days=n)).isoformat() for n in range(7)]
    everything = posts.load_many(con, now=now)
    by_id = {p["id"]: p for p in everything}
    summary = golive.today(con, now)

    def item(p: dict, command: str, **more) -> dict:
        at = posts.parse_iso(p["scheduled_at"]).astimezone(zone) if p["scheduled_at"] else None
        return {"id": p["id"], "platform": p["platform"], "title": _cut(p["title"]), "date": at and f"{at:%Y-%m-%d}", "time": at and f"{at:%H:%M}",
                **more, "next": command}

    needs = []
    for n in summary["needs"]:
        p = by_id[n["post_id"]]
        verb = "next-slot" if p["state"] == "missed" else "show"
        needs.append(item(p, f"soonfeed post {verb} {slug} {p['id']}", why=n["reason"]))
    planned = [item(p, f"soonfeed post kit {slug} {p['id']}", state=p["state"]) for p in everything
               if p["state"] in ("planned", "approved", "handed_over") and p["scheduled_at"]
               and posts.parse_iso(p["scheduled_at"]).astimezone(zone).date().isoformat() in days]
    gaps = []
    for platform in posts.PLATFORMS:
        taken, time = slots.taken_days(con, platform, everything), slots.usual_times(con, platform, everything)[0]
        for day in days:
            if day in taken:
                continue
            try:
                if posts.parse_iso(posts.to_utc(day, time, con.ws.tz)) < now:
                    continue
            except posts.Invalid:
                continue
            gaps.append({"date": day, "platform": platform, "time": time,
                         "next": f'soonfeed post draft {slug} --platform {platform} --date {day} --time {time} --text "[NEED: the post]"'})
    gaps.sort(key=lambda g: (g["date"], g["platform"]))
    new_ideas = [i for i in ideas.ideas(con) if i["status"] == "new"]
    return {
        "project": slug, "from": days[0], "to": days[-1], "time_zone": con.ws.tz,
        "ideas": _section([{"id": i["id"], "title": _cut(i["title"]),
                            "next": f'soonfeed post draft {slug} --platform linkedin --idea {i["id"]} --text "[NEED: the post]"'} for i in new_ideas]),
        "drafts": _section([item(p, f"soonfeed post check {slug} {p['id']}") for p in everything if p["state"] == "draft"]),
        "planned": _section(planned),
        "needs_you": _section(needs),
        "numbers_due": _section([item(by_id[d["post_id"]], f"soonfeed numbers add {slug} {d['post_id']} impressions=N", checkpoint=d["checkpoint"])
                                 for d in summary["numbers_due"]]),
        "comments": _section([item(by_id[c["post_id"]], f"soonfeed post show {slug} {c['post_id']}", url=c["url"])
                              for c in summary["comments"] if not c["done"]]),
        "gaps": {"total": len(gaps), "items": gaps[:14]},
    }


def run(a) -> None:
    from ..cli import out
    out(week(db.connect(workspace.get(a.project))))


def add(sub) -> None:
    s = sub.add_parser("week", help="ideas, drafts, planned, what needs you and the free days, with the next command for each")
    s.add_argument("project")
    s.add_argument("--json", action="store_true", help="the answer is JSON either way")
    s.set_defaults(fn=run)
