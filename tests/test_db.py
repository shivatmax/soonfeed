import subprocess
import sys
import time

from soonfeed import db, posts, workspace

OPEN = """
import sys, time
from soonfeed import db, workspace
ws = workspace.get(sys.argv[1])
time.sleep(max(0, float(sys.argv[2]) - time.time()))
con = db.connect(ws)
assert con.execute("SELECT count(*) FROM posts").fetchone()[0] == 0
"""


def test_a_new_project_can_be_opened_by_many_programs_at_once(home):
    for n in range(4):
        ws = workspace.create(f"Fresh {n}")
        at = str(time.time() + 1.0)
        runs = [subprocess.Popen([sys.executable, "-c", OPEN, ws.slug, at], stderr=subprocess.PIPE, text=True) for _ in range(5)]
        errors = [r.communicate(timeout=60)[1] for r in runs]
        assert [r.returncode for r in runs] == [0] * 5, "\n".join(errors)


def test_a_read_never_mixes_before_and_after_a_save(con, monkeypatch):
    """Another program saves between two of the read's steps: the read shows the post as it was, whole."""
    p = posts.create(con, "x", parts=[{"role": "body", "text": "Before, one."}, {"role": "reply", "text": "Before, two."}])
    other = db.sqlite3.connect(con.ws.db_path, isolation_level=None, timeout=5)
    plain, calls = db.rows, []

    def rows(c, sql, *args):
        if sql.startswith("SELECT * FROM post_parts") and not calls:
            calls.append(1)
            other.execute("BEGIN IMMEDIATE")
            other.execute("UPDATE post_parts SET text = 'After.' WHERE post_id = ?", (p["id"],))
            other.execute("UPDATE posts SET version = 9 WHERE id = ?", (p["id"],))
            other.execute("COMMIT")
        return plain(c, sql, *args)

    monkeypatch.setattr(db, "rows", rows)
    got = posts.load(con, p["id"])
    assert calls and (got["version"], [x["text"] for x in got["parts"]]) == (1, ["Before, one.", "Before, two."])
    got = posts.load(con, p["id"])
    assert (got["version"], got["parts"][0]["text"]) == (9, "After.")
    other.close()


def test_a_failed_read_leaves_the_connection_usable(con):
    import pytest
    with pytest.raises(db.sqlite3.OperationalError):
        posts.load_many(con, "no_such_column = 1")
    assert not con.in_transaction
    assert posts.create(con, "x")["id"]


def test_a_project_from_an_earlier_version_opens_with_everything_kept(ws):
    con = db.connect(ws)
    p = posts.create(con, "x", parts=[{"role": "body", "text": "First."}])
    p = posts.update(con, p["id"], p["version"], {"parts": [{"role": "body", "text": "Second."}]})
    before = posts.revisions(con, p["id"])
    con.execute("ALTER TABLE post_revisions DROP COLUMN editor")
    con.execute("PRAGMA user_version = 1")
    db.close_all()

    con = db.connect(ws)
    assert posts.load(con, p["id"])["parts"][0]["text"] == "Second." and posts.revisions(con, p["id"]) == before
    assert posts.update(con, p["id"], p["version"], {"parts": [{"role": "body", "text": "Third."}]}, editor="tab")["parts"][0]["text"] == "Third."
    [copy] = (ws.root / "backups").iterdir()  # as it was, in case the change goes wrong
    old = db.sqlite3.connect(copy)
    assert old.execute("PRAGMA user_version").fetchone()[0] == 1 and old.execute("SELECT text FROM post_parts").fetchone()[0] == "Second."
    old.close()

    db.close_all()
    copy.replace(ws.db_path)  # an older backup put back is brought up to date the same way
    con = db.connect(ws)
    assert posts.load(con, p["id"])["parts"][0]["text"] == "Second." and posts.revisions(con, p["id"]) == before


def test_a_change_of_tables_that_fails_leaves_the_project_as_it_was(ws, monkeypatch):
    import pytest
    con = db.connect(ws)
    con.execute("ALTER TABLE post_revisions DROP COLUMN editor")
    con.execute("PRAGMA user_version = 1")
    db.close_all()
    good = db.CHANGES
    monkeypatch.setattr(db, "CHANGES", [good[0], [*good[1], "ALTER TABLE nowhere ADD COLUMN x"]])
    with pytest.raises(db.sqlite3.OperationalError):
        db.connect(ws)
    monkeypatch.setattr(db, "CHANGES", good)
    assert posts.create(db.connect(ws), "x")["id"]


def test_a_new_project_needs_no_backup(ws):
    db.connect(ws)
    assert not (ws.root / "backups").exists()
