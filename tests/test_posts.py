from datetime import UTC, datetime, timedelta

import pytest

from soonfeed import db, library, posts
from soonfeed.posts import Conflict, Invalid

NOW = datetime(2030, 1, 7, 6, 0, tzinfo=UTC)  # Monday 11:30 in Kolkata
TEXT = "Acorn keeps every note on your own Mac.\n\nIt opens in the time it takes to press two keys."


def body(text=TEXT, **k):
    return [{"role": "body", "text": text, **k}]


def make(con, platform="linkedin", text=TEXT, **k):
    return posts.create(con, platform, parts=body(text), now=NOW, **k)


def planned(con, day="2030-01-08", time="21:30", **k):
    p = make(con, local_date=day, local_time=time, **k)
    return posts.approve(con, p["id"], p["version"], NOW)


def test_time_is_kept_as_chosen_and_in_utc(con):
    p = make(con, local_date="2030-01-08", local_time="21:30")
    assert (p["local_date"], p["local_time"], p["tz"], p["scheduled_at"]) == ("2030-01-08", "21:30", "Asia/Kolkata", "2030-01-08T16:00:00Z")


def test_a_time_the_clocks_skip_is_refused():
    with pytest.raises(Invalid, match="does not exist"):
        posts.to_utc("2027-03-14", "02:30", "America/New_York")
    assert posts.to_utc("2027-03-14", "03:30", "America/New_York") == "2027-03-14T07:30:00Z"
    assert posts.to_utc("2027-11-07", "01:30", "America/New_York") == "2027-11-07T05:30:00Z"  # happens twice: the first one


@pytest.mark.parametrize("d,t", [("2030-01-08", None), (None, "21:30"), ("2030-13-01", "10:00"), ("2030-01-08", "25:00"), ("tomorrow", "10:00")])
def test_bad_times_are_refused(con, d, t):
    with pytest.raises(Invalid):
        make(con, local_date=d, local_time=t)


def test_no_planning_into_the_past(con):
    p = make(con)
    with pytest.raises(Invalid, match="passed"):
        posts.update(con, p["id"], p["version"], {"local_date": "2030-01-06", "local_time": "10:00"}, NOW)
    assert posts.load(con, p["id"], NOW)["scheduled_at"] is None


def test_states_through_a_posts_life(con):
    p = make(con)
    assert p["state"] == "draft"
    p = posts.update(con, p["id"], p["version"], {"local_date": "2030-01-08", "local_time": "21:30"}, NOW)
    assert p["state"] == "needs" and p["needs"] == ["Approve it before its time"]
    p = posts.approve(con, p["id"], p["version"], NOW)
    assert p["state"] == "planned"
    p = posts.hand_over(con, p["id"], p["version"], NOW)
    assert p["state"] == "handed_over"
    later = datetime(2030, 1, 8, 17, 0, tzinfo=UTC)
    p = posts.load(con, p["id"], later)
    assert p["state"] == "needs" and "paste the link" in p["needs"][0]
    p = posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/someone_activity-1", now=later)
    assert p["state"] == "posted" and p["published_at"] == "2030-01-08T16:00:00Z"


def test_a_passed_time_is_missed_never_sent_late(con):
    p = planned(con)
    late = datetime(2030, 1, 8, 16, 31, tzinfo=UTC)
    assert posts.load(con, p["id"], late - timedelta(minutes=2))["state"] == "planned"
    p = posts.load(con, p["id"], late)
    assert p["state"] == "missed"
    with pytest.raises(Conflict, match="passed"):
        posts.hand_over(con, p["id"], p["version"], late)
    p = posts.update(con, p["id"], p["version"], {"local_date": "2030-01-09"}, late)
    assert p["state"] == "planned"  # the words were already approved


def test_editing_words_undoes_approval_but_moving_does_not(con):
    p = planned(con)
    p = posts.update(con, p["id"], p["version"], {"local_time": "20:00"}, NOW)
    assert p["status"] == "approved" and not p["changed_since_approved"]
    p = posts.update(con, p["id"], p["version"], {"parts": body(TEXT + " New.")}, NOW)
    assert p["status"] == "draft" and p["changed_since_approved"]
    p = posts.update(con, p["id"], p["version"], {"parts": body()}, NOW)
    assert not p["changed_since_approved"]


def test_change_after_hand_over_says_update_the_other_scheduler(con):
    p = planned(con)
    p = posts.hand_over(con, p["id"], p["version"], NOW)
    p = posts.update(con, p["id"], p["version"], {"local_time": "20:00"}, NOW)
    assert p["status"] == "approved" and p["state"] == "needs" and "LinkedIn's scheduler" in p["needs"][0]
    p = posts.hand_over(con, p["id"], p["version"], NOW)
    assert p["state"] == "handed_over" and not p["needs"]


def test_old_copy_cannot_overwrite_newer(con):
    p = make(con)
    posts.update(con, p["id"], p["version"], {"note": "from the phone"}, NOW)
    with pytest.raises(Conflict):
        posts.update(con, p["id"], p["version"], {"parts": body("older words")}, NOW)
    assert posts.load(con, p["id"], NOW)["parts"][0]["text"] == TEXT


def test_failed_change_leaves_everything_as_it_was(con):
    p = make(con)
    with pytest.raises(Invalid):
        posts.update(con, p["id"], p["version"], {"parts": [{"role": "body", "text": "x", "media": [{"asset_id": 999}]}], "title": "new"}, NOW)
    again = posts.load(con, p["id"], NOW)
    assert again["parts"] == p["parts"] and again["version"] == p["version"]


def test_approval_is_blocked_by_gaps_and_missing_alt_text(con, picture):
    a = library.add(con, picture)
    p = posts.create(con, "linkedin", parts=body("We have [NEED: number] readers.", media=[{"asset_id": a["id"], "alt_text": ""}]), now=NOW)
    assert p["state"] == "needs"
    rules = {f["rule"] for f in posts.checks(p)["findings"] if f["severity"] == "hard"}
    assert {"placeholder", "alt-text"} <= rules
    with pytest.raises(Invalid, match="Fix this first"):
        posts.approve(con, p["id"], p["version"], NOW)


def test_project_words_never_to_use(con):
    con.ws.save_settings({"never_say": ["Oakley"]})
    p = make(con, text="Thanks to Oakley for testing Acorn this week.")
    with pytest.raises(Invalid):
        posts.approve(con, p["id"], p["version"], NOW)


def test_x_thread_counts_each_post_on_its_own(con):
    long_link = "a" * 250 + " https://example.com/a/very/long/path/that/goes/on/and/on"
    p = posts.create(con, "x", parts=[*body(long_link), {"role": "reply", "text": "👍" * 141}], now=NOW)
    msgs = [f["message"] for f in posts.checks(p)["findings"] if f["rule"] == "too-long"]
    assert len(msgs) == 1 and "282" in msgs[0]


@pytest.mark.parametrize("parts", [[], [{"role": "reply", "text": "x"}], [*body(), *body()], [*body(), {"role": "first_comment", "text": "a"}, {"role": "first_comment", "text": "b"}]])
def test_impossible_shapes_are_refused(con, parts):
    p = make(con)
    with pytest.raises(Invalid):
        posts.update(con, p["id"], p["version"], {"parts": parts}, NOW)


def test_x_has_no_first_comment(con):
    with pytest.raises(Invalid):
        posts.create(con, "x", parts=[*body(), {"role": "first_comment", "text": "link"}], now=NOW)


def test_versions_can_be_seen_and_brought_back(con):
    p = make(con)
    p = posts.update(con, p["id"], p["version"], {"parts": body("Second try, with enough words to read.")}, NOW)
    revs = posts.revisions(con, p["id"])
    assert revs[0]["content"]["parts"][0]["text"] == TEXT
    p = posts.restore_revision(con, p["id"], revs[0]["id"], p["version"], NOW)
    assert p["parts"][0]["text"] == TEXT


def test_bringing_back_a_version_keeps_the_words_it_replaces(con):
    p = make(con)
    for text in ("Second try, with enough words to read.", "Third try, the newest words, typed a moment ago."):
        p = posts.update(con, p["id"], p["version"], {"parts": body(text)}, NOW)
    first = posts.revisions(con, p["id"])[0]
    posts.restore_revision(con, p["id"], first["id"], p["version"], NOW)
    kept = [r["content"]["parts"][0]["text"] for r in posts.revisions(con, p["id"])]
    assert "Third try, the newest words, typed a moment ago." in kept


def test_bringing_back_a_version_on_a_stale_page_changes_nothing(con):
    p = make(con)
    p = posts.update(con, p["id"], p["version"], {"parts": body("Second try, with enough words to read.")}, NOW)
    before = posts.revisions(con, p["id"])
    with pytest.raises(Conflict):
        posts.restore_revision(con, p["id"], before[0]["id"], p["version"] - 1, NOW)
    assert posts.revisions(con, p["id"]) == before


def test_link_must_be_a_real_post_and_used_once(con):
    a, b = make(con), make(con)
    for bad in ("https://example.com/x", "linkedin.com/posts/1", "javascript:alert(1)", "https://linkedin.com.evil.example/posts/1"):
        with pytest.raises(Invalid):
            posts.mark_published(con, a["id"], a["version"], bad, now=NOW)
    url = "https://www.linkedin.com/posts/someone_activity-7"
    posts.mark_published(con, a["id"], a["version"], url, now=NOW)
    with pytest.raises(Conflict, match="already logged"):
        posts.mark_published(con, b["id"], b["version"], url, now=NOW)


def test_published_post_is_locked(con):
    p = make(con)
    p = posts.mark_published(con, p["id"], p["version"], "https://www.linkedin.com/posts/someone_activity-8", now=NOW)
    with pytest.raises(Conflict):
        posts.update(con, p["id"], p["version"], {"parts": body("rewrite history")}, NOW)
    with pytest.raises(Conflict):
        posts.update(con, p["id"], p["version"], {"local_date": "2030-02-01", "local_time": "10:00"}, NOW)


def test_import_keeps_unclear_dates_as_written_and_runs_once(con):
    a = posts.import_published(con, "linkedin", "An old post", "", published_at_raw="5mo", key="old:1")
    assert posts.import_published(con, "linkedin", "An old post", "", published_at_raw="5mo", key="old:1") == a
    p = posts.load(con, a, NOW)
    assert p["published_at"] is None and p["published_at_raw"] == "5mo" and p["state"] == "posted"


def test_pick_sets_siblings_aside_on_that_platform_only(con):
    ids = []
    for platform in ("linkedin", "linkedin", "x"):
        p = make(con, platform, status="idea")
        con.execute("UPDATE posts SET option_group = 'g1' WHERE id = ?", (p["id"],))
        ids.append(p["id"])
    posts.pick(con, ids[0], 1, NOW)
    assert [posts.load(con, i, NOW)["status"] for i in ids] == ["draft", "skipped", "idea"]


def test_shift_moves_later_posts_together_or_not_at_all(con):
    s = posts.sequence_create(con, "Launch")
    days = ["2030-01-08", "2030-01-10", "2030-01-12"]
    ids = [make(con, local_date=d, local_time="10:00", sequence_id=s["id"])["id"] for d in days]
    moved = posts.shift(con, s["id"], 2, ids[1], NOW)
    assert [m["local_date"] for m in moved] == ["2030-01-12", "2030-01-14"]
    assert posts.load(con, ids[0], NOW)["local_date"] == "2030-01-08"
    with pytest.raises(Invalid):
        posts.shift(con, s["id"], -5, None, NOW)  # the first would land in the past
    assert [posts.load(con, i, NOW)["local_date"] for i in ids] == ["2030-01-08", "2030-01-12", "2030-01-14"]


def test_deleting_a_campaign_keeps_its_posts(con):
    s = posts.sequence_create(con, "Launch")
    p = make(con, sequence_id=s["id"])
    posts.sequence_delete(con, s["id"])
    assert posts.load(con, p["id"], NOW)["sequence_id"] is None


def test_delete_and_restore(con):
    p = make(con)
    posts.delete(con, p["id"])
    with pytest.raises(KeyError):
        posts.load(con, p["id"])
    assert posts.restore(con, p["id"])["parts"][0]["text"] == TEXT


def test_nested_transaction_undoes_only_its_own_step(con):
    with db.tx(con):
        con.execute("INSERT INTO ideas(title, created) VALUES ('keep', 'x')")
        with pytest.raises(RuntimeError), db.tx(con):
            con.execute("INSERT INTO ideas(title, created) VALUES ('drop', 'x')")
            raise RuntimeError
    assert [r["title"] for r in db.rows(con, "SELECT title FROM ideas")] == ["keep"]
