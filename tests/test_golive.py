import re
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest

from soonfeed import db, golive, handover, library, posts
from soonfeed.cli import main

NOW = datetime(2030, 3, 1, 9, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def a_mac(monkeypatch):
    """The kit must read the same on every computer the tests run on."""
    monkeypatch.setattr(handover, "available", lambda: {"copy": True, "reveal": True})


def make(con, platform="linkedin", text="Acorn is out", *, when=NOW + timedelta(days=2), parts=None, approve=True, **kw):
    local = when.astimezone(__import__("zoneinfo").ZoneInfo("Asia/Kolkata")) if when else None
    p = posts.create(con, platform, parts=parts or [{"role": "body", "text": text}], now=NOW,
                     local_date=local.strftime("%Y-%m-%d") if local else None, local_time=local.strftime("%H:%M") if local else None, **kw)
    return posts.approve(con, p["id"], p["version"], now=NOW) if approve else p


def ids(kit):
    return [s["id"] for s in kit["steps"]]


def step(kit, sid):
    return next(s for s in kit["steps"] if s["id"] == sid)


def parse_ics(text):
    """Unfold, then split into events of {name: value}, with TEXT escapes undone."""
    assert text.endswith("\r\n") and "\n" not in text.replace("\r\n", "")
    for line in text.split("\r\n"):
        assert len(line.encode()) <= 75, line
    flat = text.replace("\r\n ", "")
    events, cur, alarm = [], None, None
    for line in flat.split("\r\n"):
        if not line:
            continue
        name, _, value = line.partition(":")
        value = re.sub(r"\\(.)", lambda m: "\n" if m[1] in "nN" else m[1], value)
        if line == "BEGIN:VEVENT":
            cur = {"alarms": []}
        elif line == "END:VEVENT":
            events.append(cur)
            cur = None
        elif line == "BEGIN:VALARM":
            alarm = {}
        elif line == "END:VALARM":
            cur["alarms"].append(alarm)
            alarm = None
        elif alarm is not None:
            alarm[name] = value
        elif cur is not None:
            cur[name] = value
    return events


# ---------------------------------------------------------------- kit

def test_linkedin_single_post_uses_the_native_scheduler(con, picture):
    a = library.add(con, picture, description="shot")
    p = make(con, parts=[{"role": "body", "text": "Acorn is out", "media": [{"asset_id": a["id"], "alt_text": "The app"}]},
                         {"role": "first_comment", "text": "github.com/example/acorn"}])
    k = golive.kit(p, NOW)
    assert k["mode"] == "scheduler" and not k["blocked"]
    order = ids(k)
    assert order[:3] == ["start", "files-0", "paste-0"] and "copy-0" not in order and "open" not in order
    for x in ("schedule", "alt-0-0", "confirm", "comment-1", "link"):
        assert x in order, x
    assert order.index("paste-0") < order.index("schedule") < order.index("confirm") < order.index("comment-1") < order.index("link")
    assert step(k, "start")["title"] == "Copy words and open LinkedIn"
    assert step(k, "start")["value"]["text"] == "Acorn is out"
    assert step(k, "files-0")["title"] == "Copy the picture"
    assert step(k, "files-0")["value"]["part"] == 0
    [file] = step(k, "files-0")["value"]["files"]
    assert file["asset_id"] == a["id"] and file["filename"] == "Acorn-is-out.png"
    assert "not confirmed" not in step(k, "paste-0")["detail"]
    p["parts"][0]["media"][0]["asset"]["kind"] = "video"
    assert "not confirmed" in step(golive.kit(p, NOW), "paste-0")["detail"]
    assert step(k, "schedule")["value"] == p["scheduled_at"]
    assert step(k, "alt-0-0")["value"] == "The app"
    assert step(k, "confirm")["value"] == "hand-over"
    assert step(k, "comment-1")["when"] == "later"
    url = step(k, "start")["value"]["url"]
    assert url.startswith("https://www.linkedin.com/feed/") and "may not fill in" in step(k, "start")["detail"]


def test_without_a_mac_the_kit_keeps_save_file(con, picture, monkeypatch):
    monkeypatch.setattr(handover, "available", lambda: {"copy": False, "reveal": False})
    a = library.add(con, picture, description="shot")
    k = golive.kit(make(con, parts=[{"role": "body", "text": "Acorn is out", "media": [{"asset_id": a["id"], "alt_text": "The app"}]}]), NOW)
    assert ids(k)[:2] == ["start", "media-0-0"] and "files-0" not in ids(k)
    assert step(k, "media-0-0")["value"]["asset_id"] == a["id"]


def test_x_short_post_prefills_body_only(con):
    p = make(con, "x", "Two keys & you're writing: 100% #notes")
    k = golive.kit(p, NOW)
    assert k["mode"] == "scheduler"
    url = urlsplit(step(k, "open")["value"])
    assert (url.netloc, url.path) == ("x.com", "/intent/tweet")
    assert parse_qs(url.query) == {"text": ["Two keys & you're writing: 100% #notes"]}
    assert "reported" in step(k, "schedule")["detail"] and "check yours" in step(k, "schedule")["detail"]


@pytest.mark.parametrize("parts, word", [
    ([{"role": "body", "text": "one"}, {"role": "reply", "text": "two"}], "thread"),
    ([{"role": "body", "text": "x" * 281}], "280"),
])
def test_x_thread_or_long_is_posted_by_hand(con, parts, word):
    p = make(con, "x", parts=parts, approve=False)
    p = dict(p, status="approved", state="planned")  # the lint may refuse length; the kit rule stands alone
    k = golive.kit(p, NOW)
    assert k["mode"] == "yourself" and word in k["why"]
    assert "schedule" not in ids(k) and "confirm" not in ids(k) and "alarm" in ids(k) and "link" in ids(k)


@pytest.mark.parametrize("delta, mode, word", [
    (timedelta(minutes=8), "yourself", "10 minutes"), (timedelta(minutes=30), "scheduler", ""),
    (timedelta(days=89), "scheduler", ""), (timedelta(days=100), "yourself", "3 months"),
])
def test_linkedin_window(con, delta, mode, word):
    k = golive.kit(make(con, when=NOW + delta), NOW)
    assert k["mode"] == mode and word in k["why"]


def test_blocked_until_approved_and_when_out(con):
    p = make(con, approve=False)
    k = golive.kit(p, NOW)
    assert k["steps"] == [] and "Approve" in k["blocked"]
    p = make(con)
    p = posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/example_activity-1", now=NOW)
    k = golive.kit(p, NOW)
    assert "out" in k["blocked"].lower() and not k["steps"]


def test_handed_over_only_leaves_what_is_left(con):
    p = make(con, parts=[{"role": "body", "text": "hello"}, {"role": "first_comment", "text": "link", "delay_min": 5}])
    p = posts.hand_over(con, p["id"], p["version"], now=NOW)
    k = golive.kit(p, NOW)
    assert "confirm" not in ids(k) and "schedule" not in ids(k) and ids(k)[-1] == "link" and "comment-1" in ids(k)


def test_moved_after_hand_over_says_update_the_old_one(con):
    p = make(con)
    p = posts.hand_over(con, p["id"], p["version"], now=NOW)
    p = posts.update(con, p["id"], p["version"], {"local_date": "2030-03-09"}, now=NOW)
    assert "old" in ids(golive.kit(p, NOW))


def test_no_time_means_post_now_and_paste(con):
    k = golive.kit(make(con, when=None), NOW)
    assert k["mode"] == "yourself" and "confirm" not in ids(k) and "alarm" not in ids(k) and ids(k)[-1] == "link"


# ---------------------------------------------------------------- alarms

TEXT = "नमस्ते दुनिया 🎉🎊 " * 12 + "; commas, back\\slash\nsecond line"


def test_ics_parses_back_folds_utf8_and_escapes(con):
    p = make(con, "linkedin", parts=[{"role": "body", "text": TEXT}, {"role": "first_comment", "text": "c", "delay_min": 45}])
    raw = golive.ics([p], "acorn", NOW)
    events = parse_ics(raw)
    by = {e["UID"].split("-", 2)[-1].split("@")[0]: e for e in events}
    assert set(by) == {"post", "part1", "check", "comments"}
    post = by["post"]
    assert TEXT in post["DESCRIPTION"]
    assert post["DTSTART"] == p["scheduled_at"].replace("-", "").replace(":", "")
    assert [a["TRIGGER"] for a in post["alarms"]] == ["-PT10M", "PT0M"]
    at = datetime.strptime(by["part1"]["DTSTART"], "%Y%m%dT%H%M%SZ")
    assert at - datetime.strptime(post["DTSTART"], "%Y%m%dT%H%M%SZ") == timedelta(minutes=45)
    assert raw.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") and str(con.ws.root) not in raw


def test_uid_stable_and_sequence_follows_version(con):
    p = make(con)
    a = parse_ics(golive.ics([p], "acorn", NOW))
    q = posts.update(con, p["id"], p["version"], {"local_date": "2030-03-09"}, now=NOW)
    b = parse_ics(golive.ics([q], "acorn", NOW))
    assert [e["UID"] for e in a] == [e["UID"] for e in b]
    assert int(b[0]["SEQUENCE"]) > int(a[0]["SEQUENCE"])


def test_handed_over_cancels_the_manual_alarm(con):
    p = make(con)
    p = posts.hand_over(con, p["id"], p["version"], now=NOW)
    events = {e["UID"].split("-", 2)[-1].split("@")[0]: e for e in parse_ics(golive.ics([p], "acorn", NOW))}
    assert events["post"]["STATUS"] == "CANCELLED" and events["post"]["alarms"] == []
    assert "STATUS" not in events["check"]


def test_thread_replies_ride_with_the_post_until_they_have_a_delay(con):
    p = make(con, "x", parts=[{"role": "body", "text": "one"}, {"role": "reply", "text": "two"}, {"role": "reply", "text": "three", "delay_min": 60}])
    events = parse_ics(golive.ics([p], "acorn", NOW))
    assert sorted(e["UID"].split("-", 2)[-1].split("@")[0] for e in events) == ["check", "comments", "part2", "post"]
    post = next(e for e in events if "-post@" in e["UID"])
    assert "two" in post["DESCRIPTION"] and "three" not in post["DESCRIPTION"]


def by_key(raw):
    return {e["UID"].split("-", 2)[-1].split("@")[0]: e for e in parse_ics(raw)}


def test_delays_add_up_along_the_thread(con):
    p = make(con, "x", parts=[{"role": "body", "text": "one"}, {"role": "reply", "text": "two", "delay_min": 60},
                              {"role": "reply", "text": "three", "delay_min": 30}, {"role": "reply", "text": "four"}])
    at = {m["key"]: m["when"] - posts.parse_iso(p["scheduled_at"]) for m in golive.moments(p, NOW)}
    assert [at[f"part{i}"] for i in (1, 2, 3)] == [timedelta(minutes=60), timedelta(minutes=90), timedelta(minutes=90)]
    post = next(m for m in golive.moments(p, NOW) if m["key"] == "post")
    assert "four" not in post["description"]  # it goes with the one above, not with the first
    k = golive.kit(p, NOW)
    assert "copy-3" not in ids(k)
    assert ["60 minutes" in step(k, "comment-1")["detail"], "90 minutes" in step(k, "comment-2")["detail"], "90 minutes" in step(k, "comment-3")["detail"]] == [True] * 3


def test_delays_add_up_from_the_real_time_it_went_out(con):
    p = make(con, parts=[{"role": "body", "text": "hello"}, {"role": "first_comment", "text": "link", "delay_min": 10}, {"role": "reply", "text": "more", "delay_min": 20}])
    out = NOW + timedelta(days=2, hours=1)
    p = posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/example_activity-1", now=out)
    assert {m["key"]: m["when"] - out for m in golive.moments(p, out) if not m["cancelled"]} == {"part1": timedelta(minutes=10), "part2": timedelta(minutes=30), "comments": timedelta(hours=1)}


SECRET = "Alpha words that were deleted"


@pytest.mark.parametrize("change", ["delete", "unschedule", "unapprove", "edit"])
def test_alarms_of_a_post_that_no_longer_needs_them_are_cancelled(client, con, change):
    p = posts.create(con, "x", parts=[{"role": "body", "text": SECRET}, {"role": "reply", "text": "later", "delay_min": 60}], local_date="2099-01-01", local_time="10:00")
    p = posts.approve(con, p["id"], p["version"])
    before = by_key(client.get("/api/p/acorn/alarms.ics").content.decode())
    if change == "delete":
        posts.delete(con, p["id"])
    elif change == "unapprove":
        posts.unapprove(con, p["id"], p["version"])
    else:
        posts.update(con, p["id"], p["version"], {"local_date": None, "local_time": None} if change == "unschedule" else {"parts": [{"role": "body", "text": SECRET}]})
    for address in ("alarms.ics", f"posts/{p['id']}/alarm.ics"):
        r = client.get(f"/api/p/acorn/{address}")
        assert r.status_code == 200, address
        after = by_key(r.content.decode())
        assert set(after) == set(before) == {"post", "part1", "check", "comments"}
        for key, e in after.items():
            assert e["UID"] == before[key]["UID"] and int(e["SEQUENCE"]) > int(before[key]["SEQUENCE"])
            assert e["STATUS"] == "CANCELLED" and e["alarms"] == [] and e["DTSTART"] == before[key]["DTSTART"]
            assert change != "delete" or "Alpha" not in str(e)


def test_a_restored_post_rings_again(client, con):
    p = posts.create(con, "x", parts=[{"role": "body", "text": "hi"}], local_date="2099-01-01", local_time="10:00")
    posts.approve(con, p["id"], p["version"])
    posts.delete(con, p["id"])
    gone = by_key(client.get("/api/p/acorn/alarms.ics").content.decode())
    posts.restore(con, p["id"])
    back = by_key(client.get("/api/p/acorn/alarms.ics").content.decode())
    assert "STATUS" not in back["post"] and int(back["post"]["SEQUENCE"]) > int(gone["post"]["SEQUENCE"])


def test_a_reply_taken_out_of_an_approved_post_is_cancelled(con):
    p = make(con, parts=[{"role": "body", "text": "hello"}, {"role": "first_comment", "text": "link", "delay_min": 45}])
    p = posts.update(con, p["id"], p["version"], {"parts": [{"role": "body", "text": "hello"}]}, now=NOW)
    posts.approve(con, p["id"], p["version"], now=NOW)
    events = by_key(golive.ics(golive.alarm_posts(con), "acorn", NOW))
    assert events["part1"]["STATUS"] == "CANCELLED" and "STATUS" not in events["post"]


def test_posted_early_cancels_what_was_planned_for_later(con):
    p = make(con, parts=[{"role": "body", "text": "hello"}, {"role": "first_comment", "text": "link", "delay_min": 45}])
    posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/example_activity-1", now=NOW)
    later = NOW + timedelta(hours=5)
    events = by_key(golive.ics(golive.alarm_posts(con), "acorn", later))
    assert {k: e.get("STATUS") for k, e in events.items()} == dict.fromkeys(("post", "part1", "check", "comments"), "CANCELLED")


def test_posts_that_never_had_an_alarm_cancel_nothing(client, con):
    never = posts.create(con, "x", parts=[{"role": "body", "text": "draft"}], local_date="2099-01-01", local_time="10:00")
    posts.delete(con, never["id"])
    timeless = posts.create(con, "x", parts=[{"role": "body", "text": "no time"}])
    posts.approve(con, timeless["id"], timeless["version"])
    posts.delete(con, timeless["id"])
    assert client.get("/api/p/acorn/alarms.ics").status_code == 404
    for pid in (never["id"], timeless["id"]):
        assert client.get(f"/api/p/acorn/posts/{pid}/alarm.ics").status_code == 404


def test_past_drafts_and_published_make_nothing(con):
    p = make(con, approve=False)
    assert golive.moments(p, NOW) == []
    p = make(con)
    assert golive.moments(p, NOW + timedelta(days=30)) == []


def test_alarm_routes(client, con):
    assert client.get("/api/p/acorn/alarms.ics").status_code == 404
    p = posts.create(con, "x", parts=[{"role": "body", "text": "hi"}], local_date="2099-01-01", local_time="10:00")
    posts.approve(con, p["id"], p["version"])
    r = client.get(f"/api/p/acorn/posts/{p['id']}/alarm.ics")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/calendar") and "attachment" in r.headers["content-disposition"]
    assert parse_ics(r.content.decode())
    assert client.get("/api/p/acorn/alarms.ics").status_code == 200
    assert client.get("/api/p/acorn/posts/999/alarm.ics").status_code == 404
    k = client.get(f"/api/p/acorn/posts/{p['id']}/kit").json()
    assert k["mode"] == "scheduler" and k["steps"]


def test_alarms_command(con, tmp_path, capsys):
    p = posts.create(con, "x", parts=[{"role": "body", "text": "hi"}], local_date="2099-01-01", local_time="10:00")
    posts.approve(con, p["id"], p["version"])
    out = tmp_path / "a.ics"
    assert main(["alarms", "acorn", "--out", str(out)]) == 0
    assert parse_ics(out.read_bytes().decode())
    assert main(["alarms", "nope"]) == 1


# ---------------------------------------------------------------- today

def test_today(client, con):
    assert client.get("/api/p/acorn/today").json() == {
        "headline_post_id": None, "needs": [], "next": [], "numbers_due": [],
        "medians": {"linkedin": {"impressions": None, "n": 0}, "x": {"impressions": None, "n": 0}}, "comments": [], "tested": []}
    soon = datetime.now(UTC) + timedelta(hours=3)
    local = soon.astimezone(__import__("zoneinfo").ZoneInfo("Asia/Kolkata"))
    d = posts.create(con, "x", parts=[{"role": "body", "text": "hi"}], local_date=local.strftime("%Y-%m-%d"), local_time=local.strftime("%H:%M"))
    for label in ("A", "B"):
        q = posts.create(con, "x", status="idea", parts=[{"role": "body", "text": label}])
        con.execute("UPDATE posts SET option_group = 'g', label = ? WHERE id = ?", (label, q["id"]))
    t = client.get("/api/p/acorn/today").json()
    assert t["headline_post_id"] == d["id"] and t["next"] == [d["id"]]
    assert t["needs"][0]["post_id"] == d["id"] and len(t["needs"]) == 2
    assert "Approve" in t["needs"][0]["reason"] and "Pick" in t["needs"][1]["reason"]


def test_the_alarms_command_cancels_a_deleted_post_too(ws, capsys):
    con = db.connect(ws)
    at = datetime.now(UTC) + timedelta(days=2)
    p = posts.create(con, "x", local_date=at.date().isoformat(), local_time="09:00", parts=[{"role": "body", "text": "Alpha words"}])
    p = posts.approve(con, p["id"], p["version"])
    posts.delete(con, p["id"])
    main(["alarms", ws.slug])
    out = capsys.readouterr().out
    assert "STATUS:CANCELLED" in out and "Alpha" not in out


@pytest.mark.parametrize("delay,wait", [(0, "as soon as the post is out"), (1, "1 minute after"), (2, "2 minutes after"), (21, "21 minutes after")])
def test_the_wait_reads_as_a_person_would_say_it(con, delay, wait):
    p = make(con, parts=[{"role": "body", "text": "Acorn is out"}, {"role": "first_comment", "text": "example.com", "delay_min": delay}])
    assert f"Paste it yourself {wait}" in step(golive.kit(p, NOW), "comment-1")["detail"]
