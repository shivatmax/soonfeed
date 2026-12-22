"""Campaign templates: the shipped ones, a project's own, building a campaign from one and saving one back."""

import json
import os
from datetime import UTC, datetime

import pytest

from soonfeed import posts, templates
from soonfeed.posts import Invalid

P = "/api/p/acorn"
NOW = datetime(2026, 1, 10, 12, 0, tzinfo=UTC)
STARTERS = {"Launch, two weeks", "Release note", "Feature week", "Honest build log"}


def tpl(**k):
    return {"name": "Mine", "about": "For tests", "steps": [step()]} | k


def step(**k):
    return {"day": 0, "time": "09:00", "platform": "x", "role": "Launch", "brief": "Say it is out",
            "parts": [{"role": "body", "text": "[NEED: what shipped]"}]} | k


def put(ws, tid, data):
    d = ws.memory / "templates"
    d.mkdir(parents=True, exist_ok=True)
    f = d / f"{tid}.json"
    f.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    return f


def build(con, tid="mine", anchor="2026-03-01", **k):
    return templates.create_campaign(con, tid, "Spring", anchor, now=NOW, **k)


def test_the_four_shipped_templates_load_and_build(ws, con):
    found = templates.listing(ws)
    assert found["broken"] == []
    assert {t["name"] for t in found["templates"]} == STARTERS
    for t in found["templates"]:
        assert t["about"] and t["source"] == "starter"
        _, made = templates.create_campaign(con, t["id"], t["name"], "2027-06-01", now=NOW)
        assert len(made) == len(t["steps"])
        for p, s in zip(made, t["steps"]):
            assert p["title"] == s["role"] and p["note"] == s["brief"] and p["status"] == "draft"
            hard = [f for f in posts.checks(p)["findings"] if f["severity"] == "hard" and f["rule"] != "placeholder"]
            assert not hard, (t["name"], s["role"], hard)
        words = json.dumps(t)
        assert "[NEED:" in words and "algorithm" not in words.lower() and "—" not in words and "!" not in words


def test_days_cross_months_and_years(ws, con):
    put(ws, "mine", tpl(steps=[step(day=-3), step(day=0), step(day=31)]))
    _, made = build(con, anchor="2027-01-01")
    assert [p["local_date"] for p in made] == ["2026-12-29", "2027-01-01", "2027-02-01"]


def test_clock_time_stays_the_same_across_a_us_clock_change(ws, con):
    ws.save_settings({"tz": "America/New_York"})
    put(ws, "mine", tpl(steps=[step(day=0), step(day=1)]))
    _, made = build(con, anchor="2026-03-07")
    assert [p["local_time"] for p in made] == ["09:00", "09:00"]
    assert [p["scheduled_at"] for p in made] == ["2026-03-07T14:00:00Z", "2026-03-08T13:00:00Z"]


def test_a_time_the_clocks_skip_creates_nothing(ws, con):
    ws.save_settings({"tz": "America/New_York"})
    put(ws, "mine", tpl(steps=[step(), step(day=1, time="02:30", role="Skipped hour")]))
    with pytest.raises(Invalid, match="Skipped hour.*does not exist"):
        build(con, anchor="2026-03-07")
    assert posts.sequences(con) == [] and posts.load_many(con) == []


def test_past_steps_are_named_and_nothing_is_made(ws, con):
    put(ws, "mine", tpl(steps=[step(day=-7, role="Teaser"), step(day=-6, role="Demo"), step(day=0)]))
    with pytest.raises(Invalid) as e:
        build(con, anchor="2026-01-15")
    assert "Teaser" in str(e.value) and "Demo" in str(e.value) and "Launch" not in str(e.value)
    assert posts.sequences(con) == [] and posts.load_many(con) == []


def test_a_failure_half_way_leaves_nothing(ws, con, monkeypatch):
    put(ws, "mine", tpl(steps=[step(), step(day=1), step(day=2)]))
    real, calls = posts.create, []

    def flaky(*a, **k):
        calls.append(1)
        if len(calls) == 3:
            raise RuntimeError("disk")
        return real(*a, **k)
    monkeypatch.setattr(posts, "create", flaky)
    with pytest.raises(RuntimeError):
        build(con)
    assert posts.sequences(con) == [] and posts.load_many(con) == []


def test_chosen_times_replace_a_platforms_times(ws, con):
    put(ws, "mine", tpl(steps=[step(), step(platform="linkedin", time="10:00")]))
    _, made = build(con, times={"x": "18:45"})
    assert sorted((p["platform"], p["local_time"]) for p in made) == [("linkedin", "10:00"), ("x", "18:45")]
    for bad in ({"x": "25:00"}, {"x": "9:00"}, {"mastodon": "10:00"}):
        with pytest.raises(Invalid):
            build(con, times=bad)


@pytest.mark.parametrize("anchor", ["", "soon", "2026-13-01", "20260301", "9999-12-31"])
def test_an_odd_first_day_is_refused(ws, con, anchor):
    put(ws, "mine", tpl(steps=[step(day=3)]))
    with pytest.raises(Invalid):
        build(con, anchor=anchor)


@pytest.mark.parametrize("bad", [
    "{oops", "[]", "null", {"name": "x"}, tpl(name=" "), tpl(steps=[]), tpl(steps="no"), tpl(steps=[3]),
    tpl(steps=[step(day="1")]), tpl(steps=[step(day=True)]), tpl(steps=[step(day=10**9)]), tpl(steps=[step(time="9am")]),
    tpl(steps=[step(platform="tiktok")]), tpl(steps=[step(role="")]), tpl(steps=[step(parts="hello")]),
    tpl(steps=[step(parts=[5])]), tpl(steps=[step(parts=[{"role": "body", "text": 5}])]),
    tpl(steps=[step(parts=[{"role": "body", "text": "a", "delay_min": "soon"}])]),
    tpl(steps=[step(parts=[{"role": "body", "text": "a"}, {"role": "first_comment", "text": "b"}])]),
    tpl(steps=[step(parts=[{"role": "body", "text": "a", "media": [{"asset_id": 1}]}])]),
])
def test_a_broken_project_template_is_reported_and_never_fatal(client, ws, bad):
    put(ws, "broken-one", bad)
    put(ws, "mine", tpl())
    r = client.get(f"{P}/templates")
    assert r.status_code == 200, r.text
    assert [b["id"] for b in r.json()["broken"]] == ["broken-one"] and r.json()["broken"][0]["error"]
    assert {t["name"] for t in r.json()["templates"]} == STARTERS | {"Mine"}


def test_unreadable_entries_are_reported(ws):
    d = ws.memory / "templates"
    d.mkdir()
    (d / "folder.json").mkdir()
    (d / "bytes.json").write_bytes(b"\xff\xfe\x00")
    (d / "huge.json").write_text(" " * 300_000 + json.dumps(tpl()))
    os.symlink("/etc/hosts", d / "outside.json")
    assert {b["id"] for b in templates.listing(ws)["broken"]} == {"folder", "bytes", "huge", "outside"}


@pytest.mark.parametrize("tid", ["../project", "../../x", "/etc/passwd", "a/b", "..", "", "nope"])
def test_a_template_is_only_ever_looked_up_by_a_listed_name(con, tid):
    with pytest.raises(Invalid):
        build(con, tid=tid)


def campaign(con):
    sid = posts.sequence_create(con, "Old", "private notes")["id"]
    a = posts.create(con, "x", sequence_id=sid, local_date="2026-01-30", local_time="09:00", title="Teaser", now=NOW,
                     parts=[{"role": "body", "text": "Secret words"}, {"role": "reply", "text": "More secrets", "delay_min": 5}])
    b = posts.create(con, "linkedin", sequence_id=sid, local_date="2026-02-02", local_time="11:30", now=NOW,
                     parts=[{"role": "body", "text": "Private opening line"}, {"role": "first_comment", "text": "link", "delay_min": 2}])
    posts.update(con, b["id"], b["version"], {"note": "Tell the story"}, NOW)
    posts.create(con, "x", sequence_id=sid, parts=[{"role": "body", "text": "no day yet"}])
    return sid, a


def test_saving_a_campaign_keeps_its_shape_without_its_words(ws, con):
    sid, _ = campaign(con)
    saved = templates.save_campaign(con, sid, "My shape: v2")
    assert saved["id"] == "my-shape-v2" and saved["left_out"] == 1
    text = (ws.memory / "templates" / "my-shape-v2.json").read_text()
    for secret in ("Secret", "secrets", "Private opening", "private notes", "no day yet"):
        assert secret not in text
    t = next(t for t in templates.listing(ws)["templates"] if t["id"] == "my-shape-v2")
    assert [(s["day"], s["time"], s["platform"], s["role"], s["brief"]) for s in t["steps"]] == [
        (0, "09:00", "x", "Teaser", ""), (3, "11:30", "linkedin", "Post 2", "Tell the story")]
    assert [(p["role"], p["delay_min"]) for p in t["steps"][0]["parts"]] == [("body", 0), ("reply", 5)]
    _, made = build(con, tid="my-shape-v2")
    assert [p["local_date"] for p in made] == ["2026-03-01", "2026-03-04"]


@pytest.mark.parametrize("name,tid", [("../../project", "project"), ("/etc/passwd", "etc-passwd"), ("日本", "template")])
def test_a_saved_name_can_never_leave_the_templates_folder(ws, con, name, tid):
    sid, _ = campaign(con)
    before = (ws.root / "project.json").read_text()
    assert templates.save_campaign(con, sid, name)["id"] == tid
    assert (ws.memory / "templates" / f"{tid}.json").is_file() and (ws.root / "project.json").read_text() == before


def test_saving_never_overwrites(ws, con):
    sid, _ = campaign(con)
    templates.save_campaign(con, sid, "Once")
    for name in ("Once", "once!", "Release note", " "):
        with pytest.raises(Invalid):
            templates.save_campaign(con, sid, name)


def test_saving_refuses_a_templates_folder_that_points_elsewhere(ws, con, tmp_path):
    sid, _ = campaign(con)
    (tmp_path / "elsewhere").mkdir()
    os.symlink(tmp_path / "elsewhere", ws.memory / "templates")
    with pytest.raises(Invalid):
        templates.save_campaign(con, sid, "Out")
    assert list((tmp_path / "elsewhere").iterdir()) == []


def test_routes(client):
    body = {"template": "release-note", "name": "Next release", "anchor_date": "2099-05-04", "times": {"x": "17:00"}}
    r = client.post(f"{P}/sequences/from-template", json=body)
    assert r.status_code == 201, r.text
    sid = r.json()["sequence"]["id"]
    assert r.json()["posts"] and all(p["sequence_id"] == sid and "checks" in p for p in r.json()["posts"])
    assert client.post(f"{P}/sequences/{sid}/save-as-template", json={"name": "Ours"}).status_code == 201
    assert "Ours" in [t["name"] for t in client.get(f"{P}/templates").json()["templates"]]
    r = client.post(f"{P}/sequences/from-template", json=body | {"anchor_date": "2020-01-01"})
    assert r.status_code == 422 and "past" in r.json()["detail"]
    assert client.post(f"{P}/sequences/from-template", json=body | {"extra": 1}).status_code == 422
    assert client.post(f"{P}/sequences/999/save-as-template", json={"name": "x"}).status_code == 404
