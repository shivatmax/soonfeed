"""Going live is a person's step. This module writes the hand-over kit and the calendar alarms; it never posts, clicks or reads anything.

What each platform allows (checked December 2026): LinkedIn's scheduler takes single posts 10 minutes to
3 months ahead and has no first-comment scheduling; X's web scheduler takes a single post of 280 (free accounts reported),
not threads. Both composer links only fill in text, and LinkedIn's is undocumented.
"""

from __future__ import annotations

import calendar
import json
import re
from datetime import UTC, datetime, timedelta
from itertools import accumulate
from urllib.parse import quote

from . import db, handover, numbers, posts
from .pipeline import learn
from .xcount import LIMIT, x_count

SITE = {"linkedin": "LinkedIn", "x": "X"}
CHECK_AFTER = timedelta(minutes=15)
ANSWER_AFTER = timedelta(hours=1)
HELD_FOR = timedelta(days=90)  # LinkedIn schedules this far ahead
ANSWER_FOR = timedelta(hours=48)  # how long Today asks for answers
TESTED_FOR = timedelta(days=14)
MAX_PREFILL = 6000  # a longer web address is likely to be refused; copy and paste still works


# ---------------------------------------------------------------- kit

def _months_later(d: datetime, n: int) -> datetime:
    y, m = divmod(d.month - 1 + n, 12)
    return d.replace(year=d.year + y, month=m + 1, day=min(d.day, calendar.monthrange(d.year + y, m + 1)[1]))


def route(post: dict, now: datetime) -> tuple[str, str]:
    """("scheduler", "") when the platform's own scheduler can take it, else ("yourself", why)."""
    body = post["parts"][0]["text"] if post["parts"] else ""
    if post["platform"] == "x":
        if any(p["role"] != "body" for p in post["parts"]):
            return "yourself", "X does not schedule a thread or replies. Post it yourself at the time."
        if x_count(body) > LIMIT:
            return "yourself", f"X does not schedule posts over {LIMIT} characters. Post it yourself at the time."
    if not post["scheduled_at"]:
        return "yourself", "It has no day and time yet. Post it now, or give it a time to use the scheduler."
    at = posts.parse_iso(post["scheduled_at"])
    if at < now:
        return "yourself", "Its time has passed. Post it now, then paste the link."
    if post["platform"] == "linkedin":
        if at - now < timedelta(minutes=10):
            return "yourself", "LinkedIn schedules at least 10 minutes ahead. Post it yourself at the time."
        if at > _months_later(now, 3):
            return "yourself", "LinkedIn schedules up to 3 months ahead. Come back closer to the day, or post it yourself then."
    return "scheduler", ""


def _step(steps: list, sid: str, title: str, detail: str, action: str, value=None, when: str = "now") -> None:
    steps.append({"id": sid, "title": title, "detail": detail, "action": action, "value": value, "when": when})


def _compose_url(platform: str, body: str) -> tuple[str, str]:
    if platform == "x":
        url = "https://x.com/intent/tweet?text=" + quote(body, safe="")
        if len(url) <= MAX_PREFILL:
            return url, "The words are filled in. Pictures are not, so add them yourself."
        return "https://x.com/compose/post", "Too long to fill in by link. Paste the words."
    url = "https://www.linkedin.com/feed/?shareActive=true&text=" + quote(body, safe="")
    if len(url) <= MAX_PREFILL:
        return url, "The link may not fill in the words, above all on a phone. If the box is empty, paste them."
    return "https://www.linkedin.com/feed/?shareActive=true", "The link may not fill in anything. Paste the words."


def _files(steps: list, post: dict, i: int, label: str, can: dict, when: str = "now") -> None:
    media = [m for m in post["parts"][i]["media"] if m.get("asset")]
    if not media:
        return
    assets = [m["asset"] for m in media]
    nouns = {{"image": "picture", "video": "video", "pdf": "PDF"}.get(a["kind"], "file") for a in assets}
    noun = "files" if len(nouns) > 1 else nouns.pop() + "s" * (len(assets) > 1)
    named = handover.names(post, [(a["id"], (a.get("file") or {}).get("ext") or "bin") for a in assets])
    files = [{"asset_id": a["id"], "url": a["url"], "kind": a["kind"], "filename": name} for a, name in zip(assets, named, strict=True)]
    if can["copy"]:
        _step(steps, f"files-{i}", f"Copy the {noun}{label}", "Then paste in the composer." if i else "One paste adds everything here.",
              "files", {"part": i, "reveal": can["reveal"], "files": files}, when)
        if not i:
            _step(steps, "paste-0", "Paste it in the composer" if len(assets) == 1 else "Paste them in the composer",
                  "Click in the composer and press Command V. "
                  + ("" if all(a["kind"] == "image" for a in assets) else "Pasting is not confirmed for this kind of file on each site. ")
                  + "If nothing appears, drag it in from Finder or save it.",
                  "note", None, when)
        return
    for j, f in enumerate(files):
        one = {"image": "picture", "video": "video", "pdf": "PDF"}.get(f["kind"], "file")
        _step(steps, f"media-{i}-{j}", f"Get the {one}{label}", "Save it, then add it in the composer." if f["kind"] != "image"
              else "Copy it and paste it in the composer, or save it and add it.", "download", f, when)


def _alts(steps: list, i: int, part: dict, label: str) -> None:
    for j, m in enumerate(part["media"]):
        if m["alt_text"].strip() and (m.get("asset") or {}).get("kind") == "image":
            _step(steps, f"alt-{i}-{j}", f"Paste the picture description{label}", "Use the alt text button on the picture.", "copy", m["alt_text"])


def _waits(parts: list[dict]) -> list[int]:
    """Minutes after the post for each part. A delay counts from the part above, so they add up."""
    return list(accumulate(p["delay_min"] for p in parts))


def _later_parts(platform: str, parts: list[dict], manual_thread: bool) -> list[tuple[int, dict, int]]:
    """(place, part, minutes after the post) of what you add by hand afterwards: not the X posts typed in one go with the first."""
    return [(i, p, wait) for i, (p, wait) in enumerate(zip(parts, _waits(parts), strict=True)) if i and not (manual_thread and platform == "x" and not wait)]


def kit(post: dict, now: datetime | None = None) -> dict:
    """The ordered steps for this exact post, as data the app draws."""
    now = now or posts.utcnow()
    site, can = SITE[post["platform"]], handover.available()
    out = {"post_id": post["id"], "version": post["version"], "mode": "yourself", "why": "", "blocked": "",
           "scheduled_at": post["scheduled_at"], "tz": post["tz"], "handover": can, "steps": []}
    if post["status"] == "published":
        out["blocked"] = "It is already out."
        return out
    if post["status"] == "skipped":
        out["blocked"] = "It was set aside. Bring it back first."
        return out
    if post["status"] not in ("approved", "handed_over"):
        out["blocked"] = "Approve it first. Then the steps appear here."
        return out
    steps: list = out["steps"]
    handed = post["status"] == "handed_over"
    mode, why = ("scheduler", "") if handed else route(post, now)
    out["mode"], out["why"] = mode, why
    body = post["parts"][0] if post["parts"] else {"text": "", "media": [], "delay_min": 0}
    thread = post["platform"] == "x" and mode == "yourself"
    waits = _waits(post["parts"])
    at = post["scheduled_at"]
    future = bool(at) and posts.parse_iso(at) > now

    if not handed:
        if post.get("handed_over_at"):
            _step(steps, "old", f"Remove the old one in {site}", f"You handed an earlier version to {site}. Edit or delete it there so it does not go out twice.",
                  "open", "https://x.com/compose/post/unsent/scheduled" if post["platform"] == "x" else "https://www.linkedin.com/feed/?shareActive=true")
        url, note = _compose_url(post["platform"], body["text"])
        if any(m.get("asset") for m in body["media"]):  # one press, so the clipboard is then free for the files
            said = note.replace(" Pictures are not, so add them yourself.", "").replace(" If the box is empty, paste them.", "")
            _step(steps, "start", f"Copy words and open {site}", f"{said} If the box is empty, paste them before you go on.", "start", {"text": body["text"], "url": url})
            _files(steps, post, 0, "", can)
        else:
            _step(steps, "copy-0", "Copy the words", "Keep them on the clipboard in case the link fills in nothing.", "copy", body["text"])
            _step(steps, "open", f"Open {site}", note, "open", url)
        if mode == "scheduler":
            how = ("Choose the calendar icon in the composer and set this day and time. Free accounts are reported to have it on the web; check yours."
                   if post["platform"] == "x" else "Choose the clock icon (Schedule) and set this day and time. You can type a time that is not in the list.")
            _step(steps, "schedule", "Schedule it for this day and time", how, "time", at)
        _alts(steps, 0, body, "")
        for i, p in enumerate(post["parts"]):
            if i and thread and not waits[i]:
                _step(steps, f"copy-{i}", f"Add post {i + 1} of the thread", "Choose + in the composer, then paste.", "copy", p["text"])
                _files(steps, post, i, f" for post {i + 1}", can)
                _alts(steps, i, p, f" for post {i + 1}")
        if mode == "scheduler":
            _step(steps, "confirm", "It's scheduled there", f"Say so only after {site} shows it in its scheduled list.", "confirm", "hand-over")
        else:
            if future:
                _step(steps, "alarm", "Add an alarm", "A calendar file with the words, 10 minutes before and at the time.", "download",
                      {"url": f"posts/{post['id']}/alarm.ics", "kind": "calendar", "filename": f"post-{post['id']}.ics"})
            _step(steps, "post", f"Press Post on {site}", "Do this yourself at the time." if future else "Do this yourself.", "time", at)

    later = _later_parts(post["platform"], post["parts"], thread)
    for i, p, minutes in later:
        noun = "first comment" if p["role"] == "first_comment" else "reply"
        wait = f"{minutes} minute{'s' * (minutes != 1)} after the post is out" if minutes else "as soon as the post is out"
        _step(steps, f"comment-{i}", f"Add the {noun}", f"{site} cannot schedule this. Paste it yourself {wait}.", "copy", p["text"], "later")
        _files(steps, post, i, f" for the {noun}", can, "later")
    if handed and future:
        _step(steps, "alarm", "Add an alarm", "A reminder to check it went live and to add anything left.", "download",
              {"url": f"posts/{post['id']}/alarm.ics", "kind": "calendar", "filename": f"post-{post['id']}.ics"}, "later")
    elif later and future and mode == "scheduler":
        _step(steps, "alarm", "Add an alarm for what comes after", "A reminder for the comment or reply, and to check it went live.", "download",
              {"url": f"posts/{post['id']}/alarm.ics", "kind": "calendar", "filename": f"post-{post['id']}.ics"}, "later")
    _step(steps, "link", "Paste the link", "Once it is out, open the post, copy its link and paste it here.", "link", None, "later")
    return out


# ---------------------------------------------------------------- comments

def _answered(con) -> set[int]:
    """Posts whose comments you ticked as answered. The last tick counts."""
    last = {r["post_id"]: r["kind"] for r in db.rows(con, "SELECT post_id, kind FROM post_events WHERE kind IN ('comments_answered','comments_open') ORDER BY id")}
    return {pid for pid, kind in last.items() if kind == "comments_answered"}


def answered(con, post_id: int, done: bool, now: datetime | None = None) -> None:
    with db.tx(con):
        if posts.load(con, post_id, now)["status"] != "published":
            raise posts.Conflict("Only a post that is out has comments.")
        posts._event(con, post_id, "comments_answered" if done else "comments_open")


# ---------------------------------------------------------------- alarms

def alarm_posts(con, post_id: int | None = None) -> list[dict]:
    """Every post an earlier calendar file may hold, deleted ones too, with its earlier times and approved parts, so `moments` can cancel them."""
    where, args = "(approved_at IS NOT NULL OR status = 'published')", ()
    if post_id is not None:
        where, args = where + " AND id = ?", (post_id,)
    with db.snapshot(con):
        out = posts.load_many(con, where, args)
        gone = {r["id"] for r in db.rows(con, "SELECT id FROM posts WHERE deleted_at IS NOT NULL")}
        times, parts = {}, {}
        for r in db.rows(con, "SELECT post_id, detail FROM post_events WHERE kind = 'moved'"):
            times.setdefault(r["post_id"], []).append(json.loads(r["detail"])["was"])
        for r in db.rows(con, "SELECT post_id, snapshot FROM post_revisions WHERE label = 'Approved'"):
            parts.setdefault(r["post_id"], []).append(json.loads(r["snapshot"])["parts"])
    done = _answered(con)
    return [p | {"deleted": p["id"] in gone, "earlier_times": times.get(p["id"], []), "earlier_parts": parts.get(p["id"], []), "answered": p["id"] in done} for p in out]


def moments(post: dict, now: datetime | None = None) -> list[dict]:
    """Every coming moment of this post that needs a person. One that an earlier file may hold and that needs nobody now is marked cancelled."""
    now = now or posts.utcnow()
    status, at, deleted = post["status"], post["scheduled_at"], post.get("deleted", False)
    live = status in ("approved", "handed_over", "published") and not deleted
    if not live and not post.get("approved_at") and status != "published":
        return []  # never approved, so no alarm was ever made for it
    site, short = SITE[post["platform"]], " ".join(post["title"].split())[:60]
    manual = status == "approved"
    out: list[dict] = []

    def add(key: str, when: datetime, summary: str, description: str, cancelled: bool = False) -> None:
        if when > now:
            out.append({"key": key, "when": when, "summary": summary, "description": description, "cancelled": cancelled})

    base = post["published_at"] if status == "published" and post["published_at"] else at
    if live and base:
        base_at = posts.parse_iso(base)
        if manual:
            words = [p["text"] for i, (p, wait) in enumerate(zip(post["parts"], _waits(post["parts"]), strict=True))
                     if not i or (post["platform"] == "x" and not wait)]
            files = sum(len(p["media"]) for p in post["parts"][:1])
            note = f"\n\nAdd {files} file{'s' if files > 1 else ''} from Soonfeed." if files else ""
            add("post", base_at, f"Post on {site}: {short}", f"Post this yourself on {site}.{note}\n\n" + "\n\n---\n\n".join(words))
        for i, p, wait in _later_parts(post["platform"], post["parts"], manual):
            noun = "first comment" if p["role"] == "first_comment" else "reply"
            add(f"part{i}", base_at + timedelta(minutes=wait), f"Add the {noun} on {site}: {short}", f"Paste this as the {noun}:\n\n{p['text']}")
        if not post.get("answered"):
            add("comments", base_at + ANSWER_AFTER, f"Answer the comments on {site}: {short}", "Open the post and answer what people wrote. Then tick it in Soonfeed.")
        if status != "published":
            add("check", base_at + CHECK_AFTER, f"Check it went live on {site}: {short}", "Open the post, copy its link and paste it in Soonfeed.")

    times = [t for t in (at, post["published_at"], *post.get("earlier_times", [])) if t]
    if times:
        last, have = posts.parse_iso(max(times)), {m["key"] for m in out}
        earlier = {"post": timedelta(0), "check": CHECK_AFTER, "comments": ANSWER_AFTER}
        for parts in (*post.get("earlier_parts", []), (post.get("approved_content") or post)["parts"], post["parts"]):
            earlier |= {f"part{i}": timedelta(minutes=wait) for i, _, wait in _later_parts(post["platform"], parts, not post.get("handed_over_at"))}
        for key, after in earlier.items():
            if key not in have:  # no words of the post when it is deleted
                add(key, last + after, "Alarm cancelled" if deleted else f"Alarm cancelled: {short}", "Nothing to do for this one any more.", True)
    return out


def _escape(text: str) -> str:
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text.replace("\r\n", "\n").replace("\r", "\n"))
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> str:
    """RFC 5545: at most 75 octets a line, never splitting a UTF-8 character; continuations start with a space."""
    out, cur, size, limit = [], "", 0, 75
    for ch in line:
        n = len(ch.encode("utf-8"))
        if size + n > limit:
            out.append(cur)
            cur, size, limit = "", 0, 74
        cur, size = cur + ch, size + n
    out.append(cur)
    return "\r\n ".join(out)


def _stamp(d: datetime) -> str:
    return d.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def ics(items: list[dict], slug: str, now: datetime | None = None) -> str:
    """A calendar file for these posts. The same post and moment always has the same UID, so importing again updates it."""
    now = now or posts.utcnow()
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Soonfeed//Alarms//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"]
    count = 0
    for post in items:
        for m in moments(post, now):
            count += 1
            lines += ["BEGIN:VEVENT", f"UID:{slug}-{post['id']}-{m['key']}@soonfeed", f"DTSTAMP:{_stamp(now)}", f"SEQUENCE:{post['version']}",
                      f"DTSTART:{_stamp(m['when'])}", "DURATION:PT10M", f"SUMMARY:{_escape(m['summary'])}", f"DESCRIPTION:{_escape(m['description'])}"]
            if m["cancelled"]:
                lines.append("STATUS:CANCELLED")
            else:
                for trigger in ("-PT10M", "PT0M"):
                    lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"TRIGGER:{trigger}", f"DESCRIPTION:{_escape(m['summary'])}", "END:VALARM"]
            lines.append("END:VEVENT")
    if not count:
        raise KeyError("nothing needs an alarm")
    lines.append("END:VCALENDAR")
    return "".join(_fold(x) + "\r\n" for x in lines)


# ---------------------------------------------------------------- today

def today(con, now: datetime | None = None) -> dict:
    """What to do now: one headline post, what needs you, what comes in 48 hours, numbers to add, and honest medians."""
    now = now or posts.utcnow()
    all_posts = posts.load_many(con, now=now)

    def at(p: dict) -> datetime | None:
        return posts.parse_iso(p["scheduled_at"]) if p["scheduled_at"] else None

    def rank(p: dict) -> tuple:
        # missed ones are old news: coming ones first, then undated, then missed
        return (p["state"] == "missed", at(p) is None, at(p) or now, p["id"])

    needs = [{"post_id": p["id"], "reason": p["needs"][0] if p["needs"] else "Needs you"}
             for p in sorted((p for p in all_posts if p["state"] in ("needs", "missed")), key=rank)]
    # an option asks for nothing, unless the site may still send an earlier version of it by itself
    needs += [{"post_id": p["id"], "reason": next(n for n in p["needs"] if n.startswith("You handed"))}
              for p in all_posts if p["state"] == "idea" and p["handed_over_at"] and now - posts.parse_iso(p["handed_over_at"]) <= HELD_FOR]
    groups: set[str] = set()
    for p in all_posts:
        if p["state"] == "idea" and not p["local_date"] and p["option_group"] and f"{p['option_group']}/{p['platform']}" not in groups:
            groups.add(f"{p['option_group']}/{p['platform']}")
            needs.append({"post_id": p["id"], "reason": "Pick an option"})
    soon = [p for p in all_posts if at(p) and now <= at(p) <= now + timedelta(hours=48) and p["status"] not in ("published", "skipped", "idea")]
    needy = [p for p in all_posts if p["state"] == "needs"]
    planned = [p for p in all_posts if p["state"] == "planned"]
    # the single next thing, most pressing group first; posts the platform already holds are never it
    groups = ([p for p in planned if at(p) - now <= timedelta(minutes=30)], [p for p in planned if at(p) - now <= timedelta(hours=24)] + [p for p in needy if at(p) and at(p) - now <= timedelta(hours=48)],
              needy, [p for p in all_posts if p["state"] == "missed"])
    headline = next((min(g, key=rank)["id"] for g in groups if g), needs[0]["post_id"] if needs else None)
    out_at = [(p, posts.parse_iso(p["published_at"])) for p in all_posts if p["status"] == "published" and p["published_at"]]
    out_at.sort(key=lambda x: x[1], reverse=True)
    done = _answered(con)
    comments = [{"post_id": p["id"], "url": p["url"], "done": p["id"] in done} for p, when in out_at if timedelta(0) <= now - when <= ANSWER_FOR]
    tested = []
    for p, when in out_at:
        if len(tested) < 3 and now - when <= TESTED_FOR and p["why"].get("tests") and (got := learn.result(con, p)):
            tested.append({"post_id": p["id"]} | got)
    return {"headline_post_id": headline, "needs": needs, "next": [p["id"] for p in soon],
            "numbers_due": numbers.due(con, now), "medians": numbers.medians(con), "comments": comments, "tested": tested}
