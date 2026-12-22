"""`soonfeed post` and `soonfeed campaign`: everything an agent needs to plan with its own words, and nothing that goes live."""

import io
import json
from datetime import date, timedelta

import pytest

from soonfeed import cli, db, library, posts, workspace

DAY = (date.today() + timedelta(days=60)).isoformat()
LATER = (date.today() + timedelta(days=61)).isoformat()


@pytest.fixture
def run(ws, capsys, monkeypatch):
    """Run a command and give back its JSON."""
    def go(*argv, stdin=None):
        if stdin is not None:
            monkeypatch.setattr("sys.stdin", io.StringIO(stdin if isinstance(stdin, str) else json.dumps(stdin)))
        code = cli.main([str(a) for a in argv])
        got = capsys.readouterr()
        assert code == 0, got.err
        return json.loads(got.out)
    return go


@pytest.fixture
def fail(ws, capsys, monkeypatch):
    """Run a command that must be refused: exit code 1, one plain sentence, nothing on stdout."""
    def go(*argv, stdin=None):
        if stdin is not None:
            monkeypatch.setattr("sys.stdin", io.StringIO(stdin if isinstance(stdin, str) else json.dumps(stdin)))
        try:
            code = cli.main([str(a) for a in argv])
        except SystemExit as e:
            code = e.code
        got = capsys.readouterr()
        assert code == 1 and got.out == "" and got.err.count("\n") == 1 and "usage:" not in got.err, (code, got)
        return got.err.strip()
    return go


def text_of(post):
    return [p["text"] for p in post["parts"]]


def test_a_draft_from_plain_words(run, con):
    p = run("post", "draft", "acorn", "--platform", "linkedin", "--text", "Search works offline.\n\nTry it.", "--title", "Offline", "--note", "Ask Alex",
            "--date", DAY, "--time", "09:30")
    assert p["status"] == "draft" and p["ready"] and p["findings"] == []
    assert (p["title"], p["note"], p["date"], p["time"], p["tz"]) == ("Offline", "Ask Alex", DAY, "09:30", "Asia/Kolkata")
    assert text_of(posts.load(con, p["id"])) == ["Search works offline.\n\nTry it."]


def test_a_thread_with_pictures_from_stdin_and_from_a_file(run, con, picture, tmp_path):
    a = library.add(con, picture)["id"]
    s = run("campaign", "new", "acorn", "Acorn 1.0", "--notes", "First release")["campaign"]
    given = {"platform": "x", "title": "How it works", "note": "Three steps", "date": DAY, "time": "17:45", "campaign": s["id"], "parts": [
        {"text": "Search in three steps.", "media": [{"asset_id": a, "alt_text": "The search window"}]},
        {"role": "reply", "text": "It is a small index.", "delay_min": 5}]}
    p = run("post", "draft", "acorn", "--json", "-", stdin=given)
    assert text_of(p) == ["Search in three steps.", "It is a small index."] and p["parts"][1]["delay_min"] == 5
    assert p["parts"][0]["media"][0]["alt_text"] == "The search window" and p["campaign"] == s["id"] and p["note"] == "Three steps"
    f = tmp_path / "post.json"
    f.write_text(json.dumps(given), encoding="utf-8")
    assert text_of(run("post", "draft", "acorn", "--json", f)) == text_of(p)


def test_pictures_from_flags(run, con, picture):
    a = library.add(con, picture)["id"]
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "Look", "--media", f"{a}=Notes = files")
    assert [(m["asset_id"], m["alt_text"]) for m in p["parts"][0]["media"]] == [(a, "Notes = files")]
    p = run("post", "edit", "acorn", p["id"], "--version", 1, "--media", a)
    assert p["parts"][0]["media"][0]["alt_text"] == "" and text_of(p) == ["Look"]
    assert [f["rule"] for f in p["findings"]] == ["alt-text"]


def test_list_is_short_and_can_be_narrowed(run, con):
    s = run("campaign", "new", "acorn", "Launch")["campaign"]["id"]
    one = run("post", "draft", "acorn", "--platform", "x", "--text", "One", "--date", DAY, "--time", "10:00", "--campaign", s)
    two = run("post", "draft", "acorn", "--platform", "linkedin", "--text", "Two [NEED: a number]")
    got = run("post", "list", "acorn")
    assert [p["id"] for p in got] == [one["id"], two["id"]]
    assert got[0] == {"id": one["id"], "platform": "x", "state": "needs", "status": "draft", "title": "One", "date": DAY, "time": "10:00", "tz": "Asia/Kolkata",
                      "campaign": s, "version": 1, "ready": True, "needs": ["Approve it before its time"]}
    assert not got[1]["ready"] and got[1]["date"] is None
    assert [p["id"] for p in run("post", "list", "acorn", "--campaign", s)] == [one["id"]]
    assert [p["id"] for p in run("post", "list", "acorn", "--platform", "linkedin")] == [two["id"]]
    assert run("post", "show", "acorn", two["id"])["parts"][0]["text"] == "Two [NEED: a number]"


def test_edit_changes_only_what_is_named(run, con, picture):
    a = library.add(con, picture)["id"]
    p = run("post", "draft", "acorn", "--json", "-", stdin={"platform": "x", "date": DAY, "time": "10:00", "note": "keep", "parts": [
        {"text": "One", "media": [{"asset_id": a, "alt_text": "a"}]}, {"text": "Two"}]})
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--text", "First")
    assert text_of(p) == ["First", "Two"] and p["parts"][0]["media"][0]["asset_id"] == a and p["note"] == "keep" and p["date"] == DAY
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--date", LATER)
    assert (p["date"], p["time"]) == (LATER, "10:00")
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--no-time", "--title", "Named", "--note", "")
    assert p["date"] is None and p["title"] == "Named" and p["note"] == ""
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--json", "-", stdin={"parts": [{"text": "Only"}], "date": DAY, "time": "11:00"})
    assert text_of(p) == ["Only"] and p["time"] == "11:00" and p["title"] == "Named"


def test_a_new_day_or_time_is_in_the_projects_zone(run, ws):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One", "--date", DAY, "--time", "10:00")
    ws.save_settings({"tz": "America/New_York"})
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--title", "Still there")
    assert (p["time"], p["tz"]) == ("10:00", "Asia/Kolkata")
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--no-time")
    assert (p["time"], p["tz"]) == (None, "Asia/Kolkata")
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--date", DAY, "--time", "10:00")
    assert (p["date"], p["time"], p["tz"]) == (DAY, "10:00", "America/New_York")
    ws.save_settings({"tz": "Europe/Berlin"})
    p = run("post", "edit", "acorn", p["id"], "--version", p["version"], "--json", "-", stdin={"date": LATER})
    assert (p["date"], p["time"], p["tz"]) == (LATER, "16:00", "Europe/Berlin")


def test_the_part_that_is_not_typed_is_read_in_the_projects_zone_too(run, ws):
    ws.save_settings({"tz": "Asia/Tokyo"})
    a, b = (run("post", "draft", "acorn", "--platform", "x", "--text", t, "--date", "2027-01-10", "--time", "08:00") for t in ("One", "Two"))
    ws.save_settings({"tz": "America/Los_Angeles"})  # there it is 9 January, 15:00
    a = run("post", "edit", "acorn", a["id"], "--version", a["version"], "--time", "16:00")
    assert (a["date"], a["time"], a["tz"]) == ("2027-01-09", "16:00", "America/Los_Angeles")
    b = run("post", "edit", "acorn", b["id"], "--version", b["version"], "--date", "2027-01-20")
    assert (b["date"], b["time"], b["tz"]) == ("2027-01-20", "15:00", "America/Los_Angeles")


@pytest.mark.parametrize("what", ["draft", "edit"])
def test_help_says_which_zone(capsys, what):
    with pytest.raises(SystemExit):
        cli.main(["post", what, "--help"])
    got = " ".join(capsys.readouterr().out.split())
    assert got.count("in the project's time zone") == 3 and ("moves the post to the project's time zone" in got) == (what == "edit")


def test_an_agents_edit_never_replaces_words_unseen(run, client, con):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "First rough line")
    for text in ("My fin", "My finished words"):
        p = client.patch(f"/api/p/acorn/posts/{p['id']}", json={"version": p["version"], "changes": {"parts": [{"role": "body", "text": text}]}, "editor": "tab"}).json()
    run("post", "edit", "acorn", p["id"], "--version", p["version"], "--text", "The agent's words")
    assert [r["content"]["parts"][0]["text"] for r in posts.revisions(con, p["id"])] == ["First rough line", "My finished words"]


def test_edit_moves_a_post_in_and_out_of_a_campaign(run):
    s = run("campaign", "new", "acorn", "Launch")["campaign"]["id"]
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One")
    p = run("post", "edit", "acorn", p["id"], "--version", 1, "--campaign", s)
    assert p["campaign"] == s and run("campaign", "list", "acorn")[0]["posts"] == [p["id"]]
    p = run("post", "edit", "acorn", p["id"], "--version", 2, "--no-campaign")
    assert p["campaign"] is None and run("campaign", "list", "acorn")[0]["posts"] == []


def test_edit_with_an_old_version_changes_nothing(run, fail, con):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One")
    run("post", "edit", "acorn", p["id"], "--version", 1, "--text", "Two")
    assert "changed somewhere else" in fail("post", "edit", "acorn", p["id"], "--version", 1, "--text", "Three")
    assert text_of(posts.load(con, p["id"])) == ["Two"]


def test_edit_takes_an_approval_back(run, con):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One")
    p = posts.approve(con, p["id"], p["version"])
    assert run("post", "edit", "acorn", p["id"], "--version", p["version"], "--text", "Two")["status"] == "draft"


def test_check_prints_what_is_wrong(run):
    p = run("post", "draft", "acorn", "--platform", "linkedin", "--text", "We delve into [NEED: what]")
    got = run("post", "check", "acorn", p["id"])
    assert got["id"] == p["id"] and got["ready"] is False and {f["rule"] for f in got["findings"]} == {"ai-word", "placeholder"}
    assert got["needs"] == ["Fill in the [NEED] gap"]


def test_check_uses_the_words_the_person_never_says(run, ws):
    ws.save_settings({"never_say": ["Globex"]})
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "Better than Globex")
    assert [f["rule"] for f in run("post", "check", "acorn", p["id"])["findings"]] == ["banned-name"]


def test_kit_is_for_reading(run, con):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One", "--date", DAY, "--time", "10:00")
    assert "Approve it first" in run("post", "kit", "acorn", p["id"])["blocked"]
    posts.approve(con, p["id"], p["version"])
    kit = run("post", "kit", "acorn", p["id"])
    assert kit["steps"][0]["value"] == "One" and posts.load(con, p["id"])["status"] == "approved"


@pytest.mark.parametrize("verb", ["approve", "hand-over", "published", "publish"])
def test_only_a_person_lets_a_post_out(run, fail, con, verb):
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One", "--date", DAY, "--time", "10:00")
    said = fail("post", verb, "acorn", p["id"], "--version", 1, "--url", "https://x.com/a/status/1")
    assert "Only a person" in said and "soonfeed serve" in said
    assert "Only a person" in fail("post", verb)
    assert posts.load(con, p["id"])["status"] == "draft"


@pytest.mark.parametrize("field", ["status", "approved_at", "published_at", "url"])
def test_a_file_can_not_let_a_post_out_either(run, fail, field):
    assert "Only a person" in fail("post", "draft", "acorn", "--json", "-", stdin={"platform": "x", "parts": [{"text": "One"}], field: "approved"})
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One")
    assert "Only a person" in fail("post", "edit", "acorn", p["id"], "--version", 1, "--json", "-", stdin={field: "approved"})


def test_help_says_who_approves(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["post", "--help"])
    assert e.value.code == 0 and "Only a person" in capsys.readouterr().out


@pytest.mark.parametrize(("given", "words"), [
    ("{oops", "not JSON"), ("[]", "one JSON object"), ({"platform": "x"}, "words"), ({"parts": [{"text": "a"}]}, "platform"),
    ({"platform": "x", "parts": []}, "parts"), ({"platform": "x", "parts": ["a"]}, "part 1"), ({"platform": "x", "parts": [{"txt": "a"}]}, "txt"),
    ({"platform": "x", "parts": [{"text": 3}]}, "text"), ({"platform": "x", "parts": [{"text": "a", "delay_min": "soon"}]}, "delay_min"),
    ({"platform": "x", "parts": [{"text": "a", "media": [3]}]}, "media"), ({"platform": "x", "parts": [{"text": "a", "media": [{"asset_id": 99}]}]}, "no file #99"),
    ({"platform": "x", "parts": [{"text": "a", "media": [{"asset_id": 1, "alt": "x"}]}]}, "alt"),
    ({"platform": "x", "parts": [{"text": "a"}], "when": "soon"}, "when"), ({"platform": "x", "parts": [{"text": "a"}], "date": DAY}, "day and a time"),
    ({"platform": "x", "parts": [{"text": "a"}], "date": "2020-01-01", "time": "09:00"}, "passed"), ({"platform": "x", "parts": [{"text": "a"}], "date": 5, "time": 6}, "date"),
    ({"platform": "x", "parts": [{"text": "a"}], "campaign": 9}, "campaign"), ({"platform": "x", "parts": [{"text": "a"}], "campaign": "Launch"}, "campaign"),
    ({"platform": "x", "parts": [{"text": "a"}], "title": ["a"]}, "title"), ({"platform": "mastodon", "parts": [{"text": "a"}]}, "platform"),
])
def test_a_bad_file_is_refused_whole(fail, con, given, words):
    assert words in fail("post", "draft", "acorn", "--json", "-", stdin=given)
    assert posts.load_many(con) == []


def test_other_mistakes_are_one_sentence(run, fail, con):
    assert "can't read" in fail("post", "draft", "acorn", "--json", "/nowhere/post.json")
    assert "--text" in fail("post", "draft", "acorn", "--platform", "x")
    assert "not both" in fail("post", "draft", "acorn", "--text", "a", "--json", "-", stdin={"platform": "x", "parts": [{"text": "b"}]})
    assert "--version" in fail("post", "edit", "acorn", 1, "--text", "x")
    assert "not found" in fail("post", "show", "acorn", 99)
    assert "not found" in fail("post", "list", "nope")
    assert "campaign" in fail("post", "list", "acorn", "--campaign", 99)
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One")
    assert "nothing to change" in fail("post", "edit", "acorn", p["id"], "--version", 1)
    assert "platform" in fail("post", "edit", "acorn", p["id"], "--version", 1, "--json", "-", stdin={"platform": "linkedin"})
    assert "3=" in fail("post", "edit", "acorn", p["id"], "--version", 1, "--media", "shot.png")
    assert posts.load(con, p["id"])["version"] == 1


def test_a_note_and_its_post_are_saved_together(fail, con, monkeypatch):
    def broken(*a, **k):
        raise posts.Invalid("no")
    monkeypatch.setattr(posts, "update", broken)
    fail("post", "draft", "acorn", "--platform", "x", "--text", "One", "--note", "n")
    assert posts.load_many(con) == []


def test_templates_and_a_campaign_from_one(run, fail, con):
    got = run("campaign", "templates", "acorn")
    t = next(t for t in got["templates"] if t["id"] == "launch-two-weeks")
    assert t["anchor"] == "Launch day" and len(t["steps"]) == 8
    made = run("campaign", "new", "acorn", "Acorn 1.0", "--template", "launch-two-weeks", "--date", DAY, "--time", "linkedin=08:15", "--notes", "Spring")
    assert made["campaign"]["name"] == "Acorn 1.0" and made["campaign"]["notes"] == "Spring" and len(made["posts"]) == 8
    assert {p["status"] for p in made["posts"]} == {"draft"} and {p["time"] for p in made["posts"] if p["platform"] == "linkedin"} == {"08:15"}
    assert run("campaign", "list", "acorn")[0]["posts"] == [p["id"] for p in made["posts"]]
    before = len(posts.load_many(con))
    assert "no such template" in fail("campaign", "new", "acorn", "B", "--template", "nope", "--date", DAY)
    assert "--date" in fail("campaign", "new", "acorn", "B", "--template", "launch-two-weeks")
    assert "--template" in fail("campaign", "new", "acorn", "B", "--date", DAY)
    assert "past" in fail("campaign", "new", "acorn", "B", "--template", "launch-two-weeks", "--date", "2020-01-01")
    assert "linkedin=09:30" in fail("campaign", "new", "acorn", "B", "--template", "launch-two-weeks", "--date", DAY, "--time", "09:30")
    assert len(posts.load_many(con)) == before and len(posts.sequences(con)) == 1


def test_a_deleted_campaign_is_not_listed(run, fail, con):
    s = run("campaign", "new", "acorn", "Launch")["campaign"]["id"]
    p = run("post", "draft", "acorn", "--platform", "x", "--text", "One", "--campaign", s)
    posts.sequence_delete(con, s)
    assert run("campaign", "list", "acorn") == [] and run("post", "list", "acorn")[0]["campaign"] is None
    assert "campaign" in fail("post", "list", "acorn", "--campaign", s) and posts.load(con, p["id"])


def test_projects_stay_apart(run):
    workspace.create("Second")
    run("post", "draft", "second", "--platform", "x", "--text", "One")
    assert run("post", "list", "acorn") == [] and len(run("post", "list", "second")) == 1
    db.close_all()
