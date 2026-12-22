"""What happened to a post stays true: when it went out, where its link points, which campaign it was in."""

import time
from datetime import UTC, datetime, timedelta

import pytest

from soonfeed import db, numbers, posts
from soonfeed.posts import Conflict, Invalid

NOW = datetime(2030, 1, 7, 6, 0, tzinfo=UTC)
LATE = NOW + timedelta(days=20)
P = "/api/p/acorn"


def url(n):
    return f"https://x.com/alexbuilds/status/{n}"


def make(con, **k):
    return posts.create(con, "x", parts=[{"role": "body", "text": "Acorn is out."}], now=NOW, **k)


def planned(con, **k):
    p = make(con, local_date="2030-01-08", local_time="21:30", **k)
    return posts.approve(con, p["id"], p["version"], NOW)


# ---------------------------------------------------------------- when it went out

def test_posted_late_by_hand_is_dated_when_the_link_was_pasted(con):
    p = planned(con)
    p = posts.mark_published(con, p["id"], p["version"], url(1), now=LATE)
    assert p["published_at"] == posts.iso(LATE)
    assert [d["post_id"] for d in numbers.due(con, LATE + timedelta(hours=25))] == [p["id"]]


def test_sent_by_the_platforms_scheduler_is_dated_at_its_time(con):
    p = planned(con)
    p = posts.hand_over(con, p["id"], p["version"], NOW)
    p = posts.mark_published(con, p["id"], p["version"], url(1), now=LATE)
    assert p["published_at"] == "2030-01-08T16:00:00Z"


def test_a_posted_posts_date_and_link_can_be_corrected(con):
    p = planned(con)
    p = posts.mark_published(con, p["id"], p["version"], url(1), now=LATE)
    first = p["version"]
    p = posts.mark_published(con, p["id"], first, url(1), "2030-01-20T10:00:00Z", now=LATE)
    assert (p["published_at"], p["url"], p["status"]) == ("2030-01-20T10:00:00Z", url(1), "published")
    p = posts.mark_published(con, p["id"], p["version"], url(2), now=LATE + timedelta(days=3))
    assert (p["published_at"], p["url"]) == ("2030-01-20T10:00:00Z", url(2))  # a new link does not move the date
    with pytest.raises(Conflict, match="Reload"):
        posts.mark_published(con, p["id"], first, url(3), now=LATE)
    with pytest.raises(Invalid, match="future"):
        posts.mark_published(con, p["id"], p["version"], url(2), posts.iso(LATE + timedelta(days=9)), now=LATE)
    other = make(con)
    posts.mark_published(con, other["id"], other["version"], url(9), now=LATE)
    with pytest.raises(Conflict, match="already logged"):
        posts.mark_published(con, p["id"], p["version"], url(9), now=LATE)
    assert posts.load(con, p["id"], LATE)["url"] == url(2)


def test_an_imported_posts_unclear_date_can_be_set_without_a_link(con):
    pid = posts.import_published(con, "linkedin", "An old post", "", published_at_raw="5mo", key="old:1")
    p = posts.mark_published(con, pid, 1, "", "2029-08-01T09:00:00Z", now=NOW)
    assert (p["published_at"], p["url"]) == ("2029-08-01T09:00:00Z", "")
    draft = make(con)
    with pytest.raises(Invalid, match="full link"):
        posts.mark_published(con, draft["id"], draft["version"], "", now=NOW)


def test_correcting_over_http(client, con):
    p = make(con)
    r = client.post(f"{P}/posts/{p['id']}/published", json={"version": p["version"], "url": url(1), "published_at": None})
    p = r.json()
    r = client.post(f"{P}/posts/{p['id']}/published", json={"version": p["version"], "url": url(1), "published_at": "2020-01-02T03:04:00Z"})
    assert r.status_code == 200 and r.json()["published_at"] == "2020-01-02T03:04:00Z"
    for bad in ("2999-01-01T00:00:00Z", "yesterday", "0001-01-01T00:00:00+14:00"):
        r = client.post(f"{P}/posts/{p['id']}/published", json={"version": p["version"] + 1, "url": url(1), "published_at": bad})
        assert r.status_code == 422, bad


# ---------------------------------------------------------------- bringing a post back

def test_bringing_back_a_post_whose_link_moved_says_so(client, con):
    a, b = make(con), make(con)
    posts.mark_published(con, a["id"], a["version"], url(1), now=NOW)
    posts.delete(con, a["id"])
    b = posts.mark_published(con, b["id"], b["version"], url(1), now=NOW)
    r = client.post(f"{P}/posts/{a['id']}/restore")
    assert r.status_code == 409 and f"#{b['id']}" in r.json()["detail"] and "UNIQUE" not in r.json()["detail"]
    posts.mark_published(con, b["id"], b["version"], url(2), now=NOW)
    assert client.post(f"{P}/posts/{a['id']}/restore").json()["url"] == url(1)


# ---------------------------------------------------------------- campaigns

def test_a_deleted_campaign_comes_back_with_its_posts(client, con):
    s = posts.sequence_create(con, "Launch")
    ids = [make(con, sequence_id=s["id"])["id"] for _ in range(3)]
    moved_to = posts.sequence_create(con, "Other")["id"]
    assert client.delete(f"{P}/sequences/{s['id']}").status_code == 204
    got = {p["id"]: p for p in client.get(f"{P}/posts").json()}
    assert [got[i]["sequence_id"] for i in ids] == [None] * 3
    assert client.get(f"{P}/posts/{ids[0]}").json()["sequence_id"] is None
    assert [x["id"] for x in client.get(f"{P}/sequences").json()] == [moved_to]
    p = got[ids[1]]
    client.patch(f"{P}/posts/{ids[1]}", json={"version": p["version"], "changes": {"sequence_id": moved_to}})
    p = got[ids[2]]
    client.patch(f"{P}/posts/{ids[2]}", json={"version": p["version"], "changes": {"sequence_id": None, "note": "same as shown"}})
    r = client.post(f"{P}/sequences/{s['id']}/restore")
    assert r.status_code == 200 and (r.json()["id"], r.json()["name"]) == (s["id"], "Launch")
    assert [posts.load(con, i)["sequence_id"] for i in ids] == [s["id"], moved_to, s["id"]]
    assert client.post(f"{P}/sequences/{s['id']}/restore").status_code == 200  # twice is harmless
    assert client.post(f"{P}/sequences/999/restore").status_code == 404


def test_a_deleted_campaign_can_not_be_used(con):
    s = posts.sequence_create(con, "Launch")
    p = make(con, local_date="2030-01-08", local_time="21:30", sequence_id=s["id"])
    posts.sequence_delete(con, s["id"])
    with pytest.raises(KeyError):
        posts.shift(con, s["id"], 2, None, NOW)
    assert posts.load(con, p["id"], NOW)["local_date"] == "2030-01-08"
    assert posts.duplicate(con, p["id"], NOW)["sequence_id"] is None


# ---------------------------------------------------------------- time zones

@pytest.mark.parametrize("tz", ["Mars/Base", "IST", "Europe", 5])
def test_a_time_zone_is_checked_without_a_day(client, con, tz):
    p = make(con)
    r = client.patch(f"{P}/posts/{p['id']}", json={"version": p["version"], "changes": {"tz": tz}})
    assert r.status_code == 422 and "time zone" in r.json()["detail"]
    with pytest.raises(Invalid, match="time zone"):
        make(con, tz=tz)
    assert posts.load(con, p["id"])["tz"] == "Asia/Kolkata" and len(posts.load_many(con)) == 1
    assert posts.update(con, p["id"], p["version"], {"tz": "Europe/Berlin"})["tz"] == "Europe/Berlin"


# ---------------------------------------------------------------- who typed what

def words(text):
    return [{"role": "body", "text": text}]


def kept(con, p):
    return [r["content"]["parts"][0]["text"] for r in posts.revisions(con, p["id"])]


def edit(con, p, text, editor=""):
    return posts.update(con, p["id"], p["version"], {"parts": words(text)}, NOW, editor=editor)


def test_typing_in_one_tab_shares_one_entry(con):
    p = make(con)
    for text in ("Ac", "Acorn 1", "Acorn 1.0 is out."):
        p = edit(con, p, text, "tab-a")
    assert kept(con, p) == ["Acorn is out."]
    con.execute("UPDATE post_revisions SET at = '2020-01-01T00:00:00Z'")
    p = edit(con, p, "Acorn 1.0 is out today.", "tab-a")
    assert kept(con, p) == ["Acorn is out.", "Acorn 1.0 is out."]


@pytest.mark.parametrize("other", ["", "tab-b"])
def test_an_edit_by_anyone_else_keeps_the_words_it_replaces(con, other):
    p = edit(con, make(con), "Half a sent", "tab-a")
    p = edit(con, p, "My finished words.", "tab-a")
    p = edit(con, p, "Someone else's words.", other)
    assert kept(con, p) == ["Acorn is out.", "My finished words."]
    p = edit(con, p, "Mine again.", "tab-a")
    assert kept(con, p)[-1] == "Someone else's words."


def test_callers_without_an_editor_each_get_an_entry(con):
    p = make(con)
    for text in ("One.", "Two.", "Three."):
        p = edit(con, p, text)
    assert kept(con, p) == ["Acorn is out.", "One.", "Two."]


def test_words_changed_in_between_are_kept_even_when_no_entry_was_needed(con):
    """The tab puts the first words back, so the next writer replaces words History already ends with."""
    p = edit(con, make(con), "Typed.", "tab-a")
    p = edit(con, p, "Acorn is out.", "tab-a")
    p = edit(con, p, "The agent's words.")
    p = edit(con, p, "Typed again.", "tab-a")
    assert kept(con, p) == ["Acorn is out.", "The agent's words."]


def test_the_editor_of_a_change_over_http(client, con):
    p = make(con)

    def patch(text, **k):
        nonlocal p
        r = client.patch(f"{P}/posts/{p['id']}", json={"version": p["version"], "changes": {"parts": words(text)}} | k)
        if r.status_code == 200:
            p = r.json()
        return r

    for text in ("One.", "Two."):
        assert "secret-tab" not in patch(text, editor="secret-tab").text
    patch("Three.")
    patch("Four.", editor=None)
    got = client.get(f"{P}/posts/{p['id']}/revisions")
    assert [r["content"]["parts"][0]["text"] for r in got.json()] == ["Acorn is out.", "Two.", "Three."]
    assert "secret-tab" not in got.text and "editor" not in got.text
    assert patch("Five.", editor="x" * 65).status_code == 422 and patch("Five.", editor=5).status_code == 422
    assert patch("Five.", editor="x" * 64).status_code == 200


# ---------------------------------------------------------------- one post, one link

X_LINKS = ["https://x.com/acorn/status/123", "https://x.com/acorn/status/123?s=20", "https://twitter.com/acorn/status/123", "https://mobile.x.com/i/web/status/123/"]
IN_LINKS = ["https://www.linkedin.com/feed/update/urn:li:activity:7001", "https://www.linkedin.com/posts/acorn_share-5-tips-activity-7001-AbCd?utm_source=share"]


@pytest.mark.parametrize("platform,links", [("x", X_LINKS), ("linkedin", IN_LINKS)])
def test_a_published_link_is_known_in_any_form(con, platform, links):
    first, other, gone = (posts.create(con, platform, parts=words("Acorn is out."), now=NOW) for _ in range(3))
    gone = posts.mark_published(con, gone["id"], gone["version"], links[-1], now=NOW)
    posts.delete(con, gone["id"])
    first = posts.mark_published(con, first["id"], first["version"], links[0], now=NOW)
    for link in links:
        with pytest.raises(Conflict, match=f"#{first['id']}"):
            posts.mark_published(con, other["id"], other["version"], link, now=NOW)
    with pytest.raises(Conflict, match=f"#{first['id']}"):
        posts.restore(con, gone["id"])
    assert posts.mark_published(con, first["id"], first["version"], links[1], now=NOW)["url"] == links[1]


def test_links_of_different_posts_stay_different(con):
    links = ["https://www.linkedin.com/posts/acorn_share-5-tips-activity-7001-AbCd", "https://www.linkedin.com/posts/acorn_share-5-tips-activity-7002-EfGh",
             "https://www.linkedin.com/feed/?highlightedUpdateUrn=1", "https://www.linkedin.com/feed/?highlightedUpdateUrn=2"]
    for link in links:
        p = posts.create(con, "linkedin", parts=words("Acorn is out."), now=NOW)
        assert posts.mark_published(con, p["id"], p["version"], link, now=NOW)["url"] == link


def test_a_link_logged_twice_long_ago_does_not_stop_a_date_from_being_put_right(con):
    a, b = make(con), make(con)
    posts.mark_published(con, a["id"], a["version"], X_LINKS[0], now=NOW)
    b = posts.mark_published(con, b["id"], b["version"], url(5), now=NOW)
    con.execute("UPDATE posts SET url = ? WHERE id = ?", (X_LINKS[1], b["id"]))
    assert posts.mark_published(con, b["id"], b["version"], "", "2029-12-01T09:00:00Z", now=NOW)["published_at"] == "2029-12-01T09:00:00Z"


# ---------------------------------------------------------------- two changes to a campaign at once

def test_renaming_a_campaign_keeps_notes_saved_at_the_same_moment(con, monkeypatch):
    s = posts.sequence_create(con, "Launch", "old notes")
    other = db.sqlite3.connect(con.ws.db_path, isolation_level=None)
    plain = db.tx

    def tx(c):
        if not other.execute("SELECT 1 FROM sequences WHERE notes = 'new notes'").fetchone():
            other.execute("UPDATE sequences SET notes = 'new notes'")
        return plain(c)

    monkeypatch.setattr(db, "tx", tx)
    got = posts.sequence_update(con, s["id"], name="Launch 2")
    assert (got["name"], got["notes"]) == ("Launch 2", "new notes")
    with pytest.raises(KeyError):
        posts.sequence_update(con, 999, name="Nothing")
    other.close()


def test_a_very_long_address_is_read_at_once():
    start = time.monotonic()
    posts.link_key("https://www.linkedin.com/" + "z" * 40_000)
    assert time.monotonic() - start < 0.5
