import pytest

from soonfeed import db, engine, jobs, posts
from soonfeed.pipeline import learn


def published(con, n, text, views, platform="x", when="2026-12-07T10:00:00Z"):
    url = f"https://x.com/a/status/{n}" if platform == "x" else f"https://www.linkedin.com/posts/a-{n}"
    pid = posts.import_published(con, platform, text, url, published_at=when, key=str(n))
    with db.tx(con):
        con.execute("INSERT INTO metrics(post_id, captured_at, impressions, reactions) VALUES (?,?,?,?)", (pid, "2026-12-10T00:00:00Z", views, None))
    return pid


@pytest.fixture
def numbers(con, monkeypatch):
    monkeypatch.setattr(engine, "ready", lambda: (True, ""))
    jobs.load_kinds()
    for n, (text, views) in enumerate((("Is this on?", 100), ("I built it.", 300), ("I fixed it.", 2000)), 1):
        published(con, n, text, views)


def go(con, monkeypatch, *answers):
    seen = []
    it = iter(answers)

    def ask(prompt, **k):
        seen.append(prompt)
        return next(it)
    monkeypatch.setattr(engine, "ask", ask)
    return jobs.run_now(con, jobs.create(con, "learn", {})), seen


GOOD = "# Playbook\n\n## What works for us\n\n1. First person openings: median 1150 views, n 2, tentative.\n\n## Next experiments\n\n1. A question at 15:00.\n"


def test_the_table_is_computed_with_n(con, numbers):
    lines = learn.table(learn.own_posts(con))
    by = {(x["by"], x["value"]): x for x in lines}
    assert by[("all", "all posts")]["median_impressions"] == 300 and by[("all", "all posts")]["n"] == 3
    assert by[("opening", "first person")] == {"platform": "x", "by": "opening", "value": "first person", "n": 2, "median_impressions": 1150, "compared": "can't tell yet"}
    assert by[("opening", "question")]["n"] == 1 and by[("weekday", "Monday")]["n"] == 3 and by[("hour", "15:00")]["n"] == 3  # Kolkata
    assert "median_reactions" not in by[("all", "all posts")]


def test_it_rewrites_the_playbook_and_keeps_the_old_one(ws, con, numbers, monkeypatch):
    (ws.memory / "gold" / "mine.md").write_text("gold")
    old = ws.read("playbook.md")
    j, seen = go(con, monkeypatch, f"```markdown\n{GOOD}```")
    assert j["status"] == "done", j
    assert ws.read("playbook.md") == GOOD and (ws.root / "backups" / j["result"]["old"]).read_text() == old
    assert (ws.memory / "gold" / "mine.md").read_text() == "gold" and "median_impressions=1150" in seen[0]


@pytest.mark.parametrize("bad", ["Sure! Here are some thoughts.", "# Playbook\n\nNo sections.",
                                 GOOD + "\nQuestions get 40% more views.\n", GOOD + "\nPost at 09:30.\n", GOOD.replace("1150", "1,200")])
def test_refuses_what_is_not_a_playbook_or_states_new_numbers(ws, con, numbers, monkeypatch, bad):
    old = ws.read("playbook.md")
    j, seen = go(con, monkeypatch, bad, bad)
    assert j["status"] == "error" and "left as it was" in j["error"] and len(seen) == 2
    assert ws.read("playbook.md") == old and not list((ws.root / "backups").glob("playbook-*"))


def test_a_second_try_can_fix_it(ws, con, numbers, monkeypatch):
    j, seen = go(con, monkeypatch, GOOD + "\n99 views.\n", GOOD)
    assert j["status"] == "done" and "99" in seen[1]


def test_no_numbers_says_so(con, monkeypatch):
    monkeypatch.setattr(engine, "ready", lambda: (True, ""))
    jobs.load_kinds()
    with pytest.raises(posts.Invalid, match="No numbers"):
        jobs.create(con, "learn", {})
