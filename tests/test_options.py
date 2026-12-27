"""Options: a post with status "idea". With a day it waits beside that day's plan; without one it is a spare."""

import json
from datetime import UTC, date, datetime, timedelta

import pytest

from soonfeed import cli, db, golive, posts, repeats, share, slots, templates
from soonfeed.commands.week import week
from soonfeed.posts import Conflict, Invalid

NOW = datetime(2030, 1, 7, 6, 0, tzinfo=UTC)  # Monday 11:30 in Kolkata
AFTER = datetime(2030, 1, 20, tzinfo=UTC)
TEXT = "Acorn keeps every note on your own Mac.\n\nIt opens in the time it takes to press two keys."
DAY, NEXT = "2030-01-08", "2030-01-09"
TAKEN = "Another post is planned for that day. Choose this one in Drafts first."
P = "/api/p/acorn"


def make(con, platform="linkedin", text=TEXT, day=None, time="09:00", **k):
    return posts.create(con, platform, parts=[{"role": "body", "text": text}], local_date=day, local_time=day and time, now=NOW, **k)


def option(con, platform="linkedin", **k):
    return make(con, platform, status="idea", **k)


def approved(con, platform="linkedin", **k):
    p = make(con, platform, **k)
    return posts.approve(con, p["id"], p["version"], NOW)


def ref(*ps):
    return [{"id": p["id"], "version": p["version"]} for p in ps]


def now(con, p, at=NOW):
    return posts.load(con, p["id"], at)


def group(con, *ps, name="g"):
    for p in ps:
        con.execute("UPDATE posts SET option_group = ? WHERE id = ?", (name, p["id"]))


def slot(p):
    return p["status"], p["local_date"], p["local_time"]


def kinds(con, p):
    return [r["kind"] for r in db.rows(con, "SELECT kind FROM post_events WHERE post_id = ? ORDER BY id", p["id"])]


def everything(con):
    return [db.rows(con, f"SELECT * FROM {t} ORDER BY rowid") for t in ("posts", "post_events", "post_revisions")]


# ---------------------------------------------------------------- choose

def test_choosing_an_option_swaps_it_with_the_plan(con):
    plan, other = approved(con, day=DAY, time="21:30"), option(con, day=DAY)
    got = posts.choose(con, ref(other), DAY, "21:30", ref(plan), NOW)
    assert [(p["id"], *slot(p)) for p in got] == [(other["id"], "draft", DAY, "21:30"), (plan["id"], "idea", DAY, "21:30")]
    was = now(con, plan)
    assert was["state"] == "idea" and was["approved_content"] and was["approved_at"]  # what was approved is remembered, as after taking it back
    assert kinds(con, plan)[-1] == "unapproved" and "moved" not in kinds(con, plan)
    assert {"picked", "moved"} <= set(kinds(con, other))
    assert golive.today(con, NOW)["next"] == [other["id"]]


def test_a_spare_and_a_set_aside_post_become_drafts_and_the_others_keep_their_state(con):
    spare, aside, draft, ok = option(con), make(con), make(con), approved(con)
    aside = posts.update(con, aside["id"], aside["version"], {"status": "skipped"}, NOW)
    got = posts.choose(con, ref(spare, aside, draft, ok), DAY, "10:00", now=NOW)
    assert [slot(p) for p in got] == [(s, DAY, "10:00") for s in ("draft", "draft", "draft", "approved")]


def test_the_time_is_the_projects_own(con):
    p = make(con, day=DAY, tz="America/New_York")
    p, = posts.choose(con, ref(p), DAY, "10:00", now=NOW)
    assert (p["tz"], p["scheduled_at"]) == ("Asia/Kolkata", "2030-01-08T04:30:00Z")


def test_both_platforms_of_a_story_move_together(con):
    a, b = option(con), option(con, "x")
    plan = make(con, day=DAY), make(con, "x", day=DAY)
    got = posts.choose(con, ref(a, b), DAY, "09:00", ref(*plan), NOW)
    assert [p["status"] for p in got] == ["draft", "draft", "idea", "idea"]


def handed(con):
    p = approved(con, day=DAY)
    return posts.hand_over(con, p["id"], p["version"], NOW)


def out(con):
    p = make(con)
    return posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/a_activity-71", now=NOW)


@pytest.mark.parametrize("held", [handed, out])
@pytest.mark.parametrize("as_new", [True, False])
def test_what_the_platform_holds_is_never_swapped(con, held, as_new):
    p, other = held(con), option(con)
    before = everything(con)
    with pytest.raises(Conflict, match=r"^[A-Z].*\.$"):
        posts.choose(con, ref(other, p) if as_new else ref(other), DAY, "10:00", [] if as_new else ref(p), NOW)
    assert everything(con) == before


def test_wrong_requests_change_nothing(con):
    a, b = option(con), make(con, day=DAY)
    before = everything(con)
    for chosen, d, t, replace in (([], DAY, "10:00", ref(b)), (ref(a, a), DAY, "10:00", []), (ref(a), DAY, "10:00", ref(b, b)), (ref(a), DAY, "10:00", ref(a)),
                                  (ref(a), "2030-01-06", "10:00", ref(b)), (ref(a), None, None, ref(b)), (ref(a), DAY, "", ref(b)), (ref(a), "soon", "10:00", [])):
        with pytest.raises(Invalid):
            posts.choose(con, chosen, d, t, replace, NOW)
    stale = [{"id": b["id"], "version": b["version"] + 1}]
    for chosen, replace in ((ref(a), stale), (stale, []), (ref(a) + stale, [])):
        with pytest.raises(Conflict, match="Reload"):
            posts.choose(con, chosen, DAY, "10:00", replace, NOW)
    with pytest.raises(KeyError):
        posts.choose(con, ref(a), DAY, "10:00", [{"id": 999, "version": 1}], NOW)
    assert everything(con) == before


def test_other_wordings_without_a_day_step_aside(con):
    a, b, c, dated, x = option(con), option(con), option(con), option(con, day=NEXT), option(con, "x")
    group(con, a, b, c, dated, x)
    got = posts.choose(con, ref(a), DAY, "10:00", now=NOW)
    assert {p["id"]: p["status"] for p in got} == {a["id"]: "draft", b["id"]: "skipped", c["id"]: "skipped"}
    assert [now(con, p)["status"] for p in (dated, x)] == ["idea", "idea"]


def test_the_swapped_out_wording_stays_an_option(con):
    a, b = make(con, day=DAY), option(con)
    undated = make(con)
    group(con, a, b, undated)
    posts.choose(con, ref(b), DAY, "10:00", ref(a, undated), NOW)
    assert [now(con, p)["status"] for p in (a, b, undated)] == ["idea", "draft", "idea"]


def test_moving_a_draft_leaves_spares_you_brought_back_alone(con):
    a, b = make(con, day=DAY), option(con)
    group(con, a, b)
    posts.choose(con, ref(a), NEXT, "10:00", now=NOW)
    assert now(con, b)["status"] == "idea"


def test_choose_over_http(client, con):
    day = (date.today() + timedelta(days=40)).isoformat()
    a = client.post(f"{P}/posts", json={"platform": "x", "status": "idea", "parts": [{"text": TEXT}]}).json()
    b = client.post(f"{P}/posts", json={"platform": "x", "parts": [{"text": TEXT}], "local_date": day, "local_time": "09:00"}).json()
    body = {"chosen": ref(a), "local_date": day, "local_time": "10:00", "replace": ref(b)}
    r = client.post(f"{P}/posts/choose", json=body)
    assert r.status_code == 200, r.text
    assert [(p["id"], p["status"]) for p in r.json()] == [(a["id"], "draft"), (b["id"], "idea")]
    assert r.json() == [client.get(f"{P}/posts/{p['id']}").json() for p in (a, b)]
    assert client.post(f"{P}/posts/choose", json=body).status_code == 409
    assert client.post(f"{P}/posts/choose", json=body | {"chosen": []}).status_code == 422
    assert client.post(f"{P}/posts/choose", json=body | {"chosen": [{"id": 1}]}).status_code == 422
    del body["replace"]
    assert client.post(f"{P}/posts/choose", json=body | {"chosen": [{"id": 999, "version": 1}]}).status_code == 404


def test_two_posts_can_be_paired_by_their_idea(client):
    idea = client.post(f"{P}/ideas", json={"title": "Offline search"}).json()["id"]
    for site in posts.PLATFORMS:
        r = client.post(f"{P}/posts", json={"platform": site, "status": "idea", "idea_id": idea})
        assert (r.status_code, r.json()["idea_id"], r.json()["status"]) == (201, idea, "idea")
    r = client.post(f"{P}/posts", json={"platform": "x", "idea_id": 999})
    assert r.status_code == 422 and "idea" in r.json()["detail"]


# ---------------------------------------------------------------- an option's own life

def test_an_option_is_never_missed(con):
    p = option(con, day=DAY)
    assert now(con, p)["state"] == now(con, p, AFTER)["state"] == "idea" and now(con, p, AFTER)["needs"] == []


def test_new_words_or_another_day_keep_a_dated_option_an_option(con):
    p = option(con, day=DAY)
    for changes in ({"parts": [{"role": "body", "text": "Better words"}]}, {"local_date": NEXT}, {"local_date": None, "local_time": None}):
        p = posts.update(con, p["id"], p["version"], changes, NOW)
        assert p["status"] == "idea"
    p = posts.update(con, p["id"], p["version"], {"parts": [{"role": "body", "text": "Now it is a spare"}]}, NOW)
    assert p["status"] == "draft"


def test_a_draft_can_become_an_option_while_its_words_change(con):
    p = approved(con, day=DAY)
    p = posts.update(con, p["id"], p["version"], {"status": "idea", "parts": [{"role": "body", "text": "Better words"}]}, NOW)
    assert slot(p) == ("idea", DAY, "09:00")


def test_a_handed_over_post_is_taken_back_before_it_is_an_option(con):
    p = handed(con)
    with pytest.raises(Conflict, match="LinkedIn"):
        posts.update(con, p["id"], p["version"], {"status": "idea"}, NOW)
    p = posts.unapprove(con, p["id"], p["version"], NOW)
    p = posts.update(con, p["id"], p["version"], {"status": "idea"}, NOW)
    assert p["state"] == "idea" and "scheduler" in p["needs"][0]  # the old one still goes out by itself


@pytest.mark.parametrize("act", [posts.approve, posts.pick])
def test_an_option_waits_while_its_day_is_taken(con, act):
    plan, p = make(con, day=DAY, time="21:00"), option(con, day=DAY)
    for change in (lambda q: q, lambda q: posts.approve(con, q["id"], q["version"], NOW), lambda q: posts.hand_over(con, q["id"], q["version"], NOW)):
        plan = change(plan)
        with pytest.raises(Conflict) as e:
            act(con, p["id"], p["version"], NOW)
        assert str(e.value) == TAKEN and now(con, p)["version"] == p["version"]


@pytest.mark.parametrize("act,status", [(posts.approve, "approved"), (posts.pick, "draft")])
def test_an_option_on_a_free_day_can_be_used_directly(con, act, status):
    p = option(con, day=DAY)
    make(con, "x", day=DAY), make(con, day=NEXT), option(con, day=DAY)
    assert act(con, p["id"], p["version"], NOW)["status"] == status


def test_the_day_is_the_projects_day(con):
    make(con, day=DAY, time="20:00", tz="America/New_York")  # already the 9th in Kolkata
    a, b = option(con, day=NEXT), option(con, day=DAY)
    with pytest.raises(Conflict):
        posts.approve(con, a["id"], a["version"], NOW)
    assert posts.approve(con, b["id"], b["version"], NOW)["status"] == "approved"


def test_an_option_whose_time_passed_is_not_approved(con):
    p = option(con, day=DAY)
    with pytest.raises(Conflict, match="passed"):
        posts.approve(con, p["id"], p["version"], AFTER)


def test_picking_leaves_the_options_of_a_day_on_their_day(con):
    a, b, c = option(con, day=DAY), option(con, day=DAY, time="12:00"), option(con)
    group(con, a, b, c)
    posts.pick(con, a["id"], a["version"], NOW)
    assert [now(con, p)["status"] for p in (a, b, c)] == ["draft", "idea", "skipped"]


# ---------------------------------------------------------------- the rest of the app stays quiet

def test_dated_options_ask_for_nothing(con):
    a, b, was = option(con, day=DAY), option(con, day=DAY, time="12:00"), approved(con, day=DAY)
    group(con, a, b)
    file = golive.ics(golive.alarm_posts(con, was["id"]), "acorn", NOW)
    assert "STATUS:CANCELLED" not in file
    posts.update(con, was["id"], was["version"], {"status": "idea"}, NOW)
    for at in (NOW, datetime(2030, 1, 8, 3, 0, tzinfo=UTC), AFTER):
        got = golive.today(con, at)
        assert (got["needs"], got["next"], got["headline_post_id"]) == ([], [], None)
    assert golive.alarm_posts(con, a["id"]) == [] and golive.kit(now(con, a), NOW)["blocked"]
    file = golive.ics(golive.alarm_posts(con), "acorn", NOW)  # only takes back what an earlier file holds
    assert file.count("BEGIN:VEVENT") == file.count("STATUS:CANCELLED") > 0 and "BEGIN:VALARM" not in file
    got = week(con, NOW)
    assert [got[k]["total"] for k in ("drafts", "planned", "needs_you")] == [0, 0, 0] and DAY in {g["date"] for g in got["gaps"]["items"]}
    assert "Acorn keeps" not in share.page(con, drafts=True, now=NOW)


def test_a_group_without_a_day_still_asks_to_be_picked(con):
    a, b = option(con, day=DAY), option(con)
    group(con, a, b)
    assert golive.today(con, NOW)["needs"] == [{"post_id": b["id"], "reason": "Pick an option"}]


def test_an_options_day_counts_as_free(con):
    option(con, day=DAY)
    p = make(con)
    assert slots.next_free(con, p["id"], datetime(2030, 1, 7, 18, 0, tzinfo=UTC))["local_date"] == DAY


def test_an_option_may_say_what_that_days_plan_says(con):
    plan, same, other = make(con, day=DAY), option(con, day=DAY), option(con, day=NEXT)
    every = posts.load_many(con, now=NOW)
    assert repeats.repeated(same, every) == [] and repeats.repeated(other, every)[0]["post"] == plan["id"]


def test_a_saved_shape_has_one_step_a_day_not_one_per_option(con):
    sid = posts.sequence_create(con, "Launch")["id"]
    a = make(con, day=DAY, time="21:00", title="Launch", sequence_id=sid)
    b = option(con, day=DAY, title="Other launch", sequence_id=sid)
    group(con, a, b)
    option(con, day=DAY, title="Third", sequence_id=sid)
    option(con, day=NEXT, title="To choose", sequence_id=sid), option(con, day=NEXT, time="10:00", title="Or this", sequence_id=sid)
    assert [(s["day"], s["time"], s["role"]) for s in templates.save_campaign(con, sid, "Shape")["steps"]] == [(0, "21:00", "Launch"), (1, "09:00", "To choose")]


def test_moving_a_campaign_takes_each_days_options_along(con):
    sid = posts.sequence_create(con, "Launch")["id"]
    li, x = make(con, day=DAY, sequence_id=sid), make(con, "x", day=DAY, time="12:00", sequence_id=sid)
    li_late, x_early = option(con, day=DAY, time="20:00", sequence_id=sid), option(con, "x", day=DAY, time="08:00", sequence_id=sid)
    later = option(con, day="2030-01-10", sequence_id=sid)
    posts.shift(con, sid, 2, x["id"], NOW)
    assert [now(con, p)["local_date"] for p in (li, li_late, x, x_early, later)] == [DAY, DAY, "2030-01-10", "2030-01-10", "2030-01-12"]
    assert {now(con, p)["status"] for p in (li_late, x_early, later)} == {"idea"}


def test_an_old_option_does_not_stop_a_campaign_from_moving(con):
    sid = posts.sequence_create(con, "Launch")["id"]
    old, plan = option(con, day=DAY, sequence_id=sid), make(con, day="2030-02-01", sequence_id=sid)
    assert [p["id"] for p in posts.shift(con, sid, 1, None, AFTER)] == [plan["id"]]
    assert now(con, old)["local_date"] == DAY


# ---------------------------------------------------------------- commands

@pytest.fixture
def run(ws, capsys):
    def go(*argv, code=0):
        assert cli.main([str(a) for a in argv]) == code
        got = capsys.readouterr()
        return got.err if code else json.loads(got.out)
    return go


def test_agents_can_save_and_list_options(run, con):
    day = (date.today() + timedelta(days=60)).isoformat()
    a = run("post", "draft", "acorn", "--platform", "x", "--text", TEXT, "--option", "--date", day, "--time", "09:00", "--note", "The short one")
    b = run("post", "draft", "acorn", "--platform", "x", "--text", TEXT, "--option")
    c = run("post", "draft", "acorn", "--platform", "x", "--text", TEXT, "--date", day, "--time", "10:00")
    assert [(p["status"], p["date"]) for p in (a, b, c)] == [("idea", day), ("idea", None), ("draft", day)]
    c = run("post", "edit", "acorn", c["id"], "--version", c["version"], "--option", "--text", "Shorter words")
    assert (c["status"], c["date"], c["parts"][0]["text"]) == ("idea", day, "Shorter words")
    assert {p["id"] for p in run("post", "list", "acorn", "--state", "idea")} == {a["id"], b["id"], c["id"]}


def test_a_handed_over_post_is_not_made_an_option_by_a_command(run, con):
    p = make(con, day=DAY)
    p = posts.approve(con, p["id"], p["version"])
    p = posts.hand_over(con, p["id"], p["version"])
    assert "scheduler" in run("post", "edit", "acorn", p["id"], "--version", p["version"], "--option", code=1)


# ---------------------------------------------------------------- the story link

def test_linking_a_post_to_its_story_keeps_the_yes(con):
    idea = con.execute("INSERT INTO ideas(title, created) VALUES ('Launch', '2030-01-01')").lastrowid
    p = approved(con, day=DAY)
    q = posts.update(con, p["id"], p["version"], {"idea_id": idea}, NOW)
    assert q["idea_id"] == idea and q["status"] == "approved" and slot(q) == slot(p)
    assert q["approved_at"] == p["approved_at"] and q["parts"] == p["parts"]
    q = posts.update(con, p["id"], q["version"], {"idea_id": None}, NOW)
    assert q["idea_id"] is None and q["status"] == "approved"


@pytest.mark.parametrize("bad", [999, 0, -1, 2**70, "1", True, [1]])
def test_a_story_that_does_not_exist_is_refused(con, bad):
    con.execute("INSERT INTO ideas(title, created) VALUES ('Launch', '2030-01-01')")
    p = make(con, day=DAY)
    before = everything(con)
    with pytest.raises(Invalid, match="no such idea"):
        posts.update(con, p["id"], p["version"], {"idea_id": bad}, NOW)
    assert everything(con) == before


# ---------------------------------------------------------------- what the audit found

def test_what_replaces_a_campaign_post_joins_the_campaign(con):
    sid, other = posts.sequence_create(con, "Launch")["id"], posts.sequence_create(con, "Other")["id"]
    li, x = make(con, day=DAY, sequence_id=sid), make(con, "x", day=DAY)
    spare, own = option(con, "x"), option(con, sequence_id=other)
    got = posts.choose(con, ref(spare, own), DAY, "09:00", ref(li, x), NOW)
    assert [p["sequence_id"] for p in got] == [sid, other, sid, None]  # a post keeps the campaign it has
    alone = option(con)
    assert posts.choose(con, ref(alone), NEXT, "09:00", [], NOW)[0]["sequence_id"] is None


def test_each_chosen_post_may_have_its_own_time(con):
    a, b = option(con), option(con, "x")
    got = posts.choose(con, [ref(a)[0], ref(b)[0] | {"local_time": "18:30"}], DAY, "09:00", [], NOW)
    assert [slot(p) for p in got] == [("draft", DAY, "09:00"), ("draft", DAY, "18:30")]


def test_undoing_a_campaign_move_moves_only_what_moved(con):
    sid = posts.sequence_create(con, "Launch")["id"]
    plan, early = make(con, day="2030-01-10", time="18:00", sequence_id=sid), option(con, day="2030-01-10", time="07:00", sequence_id=sid)
    gone = option(con, day=DAY, sequence_id=sid)
    at = datetime(2030, 1, 8, 6, 0, tzinfo=UTC)  # 11:30 on DAY: `gone` has passed, and `early` would land in the past
    moved = posts.shift(con, sid, -2, None, at)
    assert [p["id"] for p in moved] == [plan["id"]]
    posts.shift(con, sid, 2, None, at, only=[p["id"] for p in moved])
    assert [now(con, p)["local_date"] for p in (plan, early, gone)] == ["2030-01-10", "2030-01-10", DAY]
    assert gone["id"] not in [p["id"] for p in posts.shift(con, sid, 3, None, at)]


def test_several_changes_are_all_or_nothing(con, client):
    a, b = approved(con, day=DAY), approved(con, "x", day=DAY)
    before = everything(con)
    items = [r | {"changes": {"status": "idea"}} for r in ref(a, b)]
    with pytest.raises(Conflict):
        posts.update_all(con, [items[0], items[1] | {"version": 99}], NOW)
    for bad in ([], [items[0], items[0]]):
        with pytest.raises(Invalid):
            posts.update_all(con, bad, NOW)
    assert everything(con) == before
    r = client.post(P + "/posts/changes", json={"posts": items})
    assert r.status_code == 200 and [p["status"] for p in r.json()] == ["idea", "idea"]
    assert client.post(P + "/posts/changes", json={"posts": items}).status_code == 409


def test_an_option_the_site_may_still_send_is_named_in_today(con):
    p = approved(con, day=DAY)
    p = posts.hand_over(con, p["id"], p["version"], NOW)
    p = posts.unapprove(con, p["id"], p["version"], NOW)
    p = posts.update(con, p["id"], p["version"], {"status": "idea", "local_date": None, "local_time": None}, NOW)
    seen = posts.parse_iso(p["handed_over_at"])
    assert golive.today(con, seen)["needs"] == [{"post_id": p["id"], "reason": "You handed an earlier version to LinkedIn: take it out of its scheduler"}]
    assert golive.today(con, seen + timedelta(days=91))["needs"] == []


def test_an_option_is_not_approved_onto_a_day_whose_post_went_out(con):
    p, o, x = approved(con, day=DAY), option(con, day=DAY, time="20:00"), option(con, "x", day=DAY, time="20:00")
    at = datetime(2030, 1, 8, 6, 0, tzinfo=UTC)
    posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/", "2030-01-08T03:30:00Z", now=at)
    for act in (posts.approve, posts.pick):
        with pytest.raises(Conflict, match="already went out that day"):
            act(con, o["id"], o["version"], at)
    assert posts.approve(con, x["id"], x["version"], at)["status"] == "approved"  # the other site is free


def test_an_old_option_can_be_picked_whatever_went_out_on_its_day(con):
    p, o = approved(con, day=DAY), option(con, day=DAY, time="20:00")
    posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/", "2030-01-08T03:30:00Z", now=AFTER)
    with pytest.raises(Conflict, match="Its time has passed"):
        posts.approve(con, o["id"], o["version"], AFTER)
    assert posts.pick(con, o["id"], o["version"], AFTER)["status"] == "draft"


def test_an_option_at_a_time_the_clocks_skip_stays_and_stops_nothing(con):
    sid = posts.sequence_create(con, "Launch")["id"]
    plan, o = make(con, day="2030-03-09", sequence_id=sid), option(con, day="2030-03-09", time="02:30", sequence_id=sid)
    o = posts.update(con, o["id"], o["version"], {"tz": "America/New_York"}, NOW)  # 02:30 does not exist there on 10 March
    assert [p["id"] for p in posts.shift(con, sid, 1, None, NOW)] == [plan["id"]]
    assert now(con, o)["local_date"] == "2030-03-09"


def test_choosing_does_not_forget_a_deleted_campaign(con):
    gone, other = posts.sequence_create(con, "Launch")["id"], posts.sequence_create(con, "Spring")["id"]
    mine, theirs = option(con, day=DAY, sequence_id=gone), make(con, day=DAY, sequence_id=other)
    posts.sequence_delete(con, gone)
    posts.choose(con, [{"id": mine["id"], "version": posts.load(con, mine["id"])["version"]}], DAY, "09:00",
                 [{"id": theirs["id"], "version": theirs["version"]}], NOW)
    posts.sequence_restore(con, gone)
    assert posts.load(con, mine["id"])["sequence_id"] == gone
