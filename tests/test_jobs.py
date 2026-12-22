import os
import subprocess
import sys
import threading
import time

import pytest

from soonfeed import db, jobs
from soonfeed.posts import Invalid


@pytest.fixture
def kinds(monkeypatch):
    monkeypatch.setattr(jobs, "_kinds", {})


def wait(con, jid, seconds=3):
    end = time.time() + seconds
    while time.time() < end:
        j = jobs.get(con, jid)
        if j["status"] not in ("queued", "running"):
            return j
        time.sleep(0.01)
    raise AssertionError(jobs.get(con, jid))


def test_result_error_and_bug(con, kinds):
    jobs.job("ok")(lambda c, i, tell: {"n": i["n"] + 1})

    @jobs.job("sad")
    def sad(c, i, tell):
        raise jobs.JobError("The site is down. Try later.")
    jobs.job("bug")(lambda c, i, tell: 1 / 0)
    assert wait(con, jobs.start(con, "ok", {"n": 1})["id"])["result"] == {"n": 2}
    assert wait(con, jobs.start(con, "sad", {})["id"])["error"] == "The site is down. Try later."
    bug = wait(con, jobs.start(con, "bug", {})["id"])
    assert bug["status"] == "error" and "ZeroDivisionError" in bug["error"]


def test_cancel_running_and_waiting(con, kinds):
    go = threading.Event()

    @jobs.job("slow")
    def slow(c, i, tell):
        go.set()
        while True:
            tell("Working")
            time.sleep(0.01)
    first, second = jobs.start(con, "slow", {}), jobs.start(con, "slow", {})
    assert go.wait(2)
    jobs.cancel(con, second["id"])
    jobs.cancel(con, first["id"])
    assert wait(con, first["id"])["status"] == "cancelled" and wait(con, second["id"])["status"] == "cancelled"


def test_bad_input_is_refused_before_it_starts(con, kinds):
    def check(c, i):
        raise Invalid("say what to look for")
    jobs.job("picky", check)(lambda *a: {})
    with pytest.raises(Invalid):
        jobs.start(con, "picky", {})
    with pytest.raises(Invalid):
        jobs.start(con, "nothing", {})
    assert jobs.recent(con) == []


def elsewhere(code: str, **kw) -> subprocess.Popen:
    """Another Soonfeed on the same folder. It says ready, then waits for a line."""
    head = "import os, sys\nfrom soonfeed import db, jobs, workspace\ncon = db.connect(workspace.get('acorn'))\n"
    p = subprocess.Popen([sys.executable, "-c", head + code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=dict(os.environ), **kw)
    assert p.stdout.readline().strip() == "ready"
    return p


RUNNING = """
@jobs.job("long")
def long(c, i, tell):
    print("ready", flush=True)
    sys.stdin.readline()
    tell.check()
    return {"n": 1}
jobs.run_now(con, jobs.create(con, "long", {}))
"""


def test_restart_says_what_was_cut_off(con):
    p = elsewhere(RUNNING)
    p.kill()  # a real crash: nothing gets to clean up
    p.wait()
    jobs.tidy(con)
    j = jobs.recent(con)[0]
    assert j["status"] == "error" and "again" in j["error"]


def test_a_second_start_leaves_a_running_job_alone(con):
    p = elsewhere(RUNNING)
    jobs.tidy(con)
    assert jobs.recent(con)[0]["status"] == "running"
    p.communicate("go\n", timeout=20)
    j = jobs.recent(con)[0]
    assert j["status"] == "done" and j["error"] == "" and j["result"] == {"n": 1}


def test_a_waiting_job_in_this_program_is_left_alone(con, kinds):
    go, started = threading.Event(), threading.Event()

    @jobs.job("slow")
    def slow(c, i, tell):
        started.set()
        go.wait(5)
        return {}
    ids = [jobs.start(con, "slow", {})["id"] for _ in range(2)]
    assert started.wait(2)
    jobs.tidy(con)
    assert {jobs.get(con, i)["status"] for i in ids} == {"queued", "running"}
    go.set()
    assert [wait(con, i)["status"] for i in ids] == ["done", "done"]


def test_a_job_that_ends_well_keeps_no_old_error(con, kinds):
    @jobs.job("x")
    def x(c, i, tell):
        c.execute("UPDATE jobs SET status = 'error', error = 'old words'")
        return {}
    j = jobs.run_now(con, jobs.create(con, "x", {}))
    assert (j["status"], j["error"]) == ("done", "")


def test_a_number_too_large_for_the_database_is_bad_input(client):
    for kind, given in (("write", {"idea_id": 10**30}), ("improve", {"post_id": 10**30, "wish": "shorter"})):
        assert client.post("/api/p/acorn/jobs", json={"kind": kind, "input": given}).status_code == 422, kind
    for sid in (10**30, 2**63, -1, 0):
        assert client.post("/api/p/acorn/ideas", json={"title": "An idea", "source_id": sid}).status_code == 422, sid


def test_a_job_whose_program_died_is_closed_when_anyone_looks(con, client):
    looks = {
        "listed": lambda jid: client.get("/api/p/acorn/jobs").json()[0],
        "read": lambda jid: client.get(f"/api/p/acorn/jobs/{jid}").json(),
        "cancelled": lambda jid: client.post(f"/api/p/acorn/jobs/{jid}/cancel").json(),
    }
    for name, look in looks.items():
        p = elsewhere(RUNNING)
        jid = client.get("/api/p/acorn/jobs").json()[0]["id"]
        assert jobs.get(con, jid)["status"] == "running"
        p.kill()
        p.wait()
        j = look(jid)
        assert j["id"] == jid and j["status"] == "error" and "again" in j["error"] and j["progress"] == "", name
    assert not list((con.ws.root / ".jobs").iterdir())


STEPS = """
import time
@jobs.job("long")
def long(c, i, tell):
    tell("Step one")
    print("ready", flush=True)
    for _ in range(200):
        tell.check()
        time.sleep(0.05)
    return {"n": 1}
print(jobs.run_now(con, jobs.create(con, "long", {}))["status"], flush=True)
"""


def test_cancel_reaches_a_job_that_another_program_runs(con, client):
    p = elsewhere(STEPS)
    jid = jobs.recent(con)[0]["id"]
    asked = client.post(f"/api/p/acorn/jobs/{jid}/cancel").json()
    assert asked["status"] in ("running", "cancelled")
    if asked["status"] == "running":
        assert asked["progress"] == "Stopping"
    assert p.communicate(timeout=5)[0].strip() == "cancelled"
    j = jobs.get(con, jid)
    assert (j["status"], j["progress"], j["result"]) == ("cancelled", "", {})
    assert not list((con.ws.root / ".jobs").iterdir())


def test_only_the_program_that_runs_a_job_says_it_stopped(con):
    p = elsewhere(RUNNING)  # this one looks at nothing until it has read a line
    jid = jobs.recent(con)[0]["id"]
    for _ in range(3):
        j = jobs.cancel(con, jid)
        assert (j["status"], j["progress"]) == ("running", "Stopping")
    p.communicate("go\n", timeout=20)
    assert jobs.get(con, jid)["status"] == "cancelled"


def test_a_job_that_was_told_to_stop_and_then_died_was_cancelled(con):
    p = elsewhere(RUNNING)
    jid = jobs.recent(con)[0]["id"]
    jobs.cancel(con, jid)
    p.kill()
    p.wait()
    assert jobs.get(con, jid)["status"] == "cancelled"
    assert not list((con.ws.root / ".jobs").iterdir())


def test_cancel_after_the_end_changes_nothing(con, kinds):
    jobs.job("x")(lambda c, i, tell: {"n": 1})
    done = jobs.run_now(con, jobs.create(con, "x", {}))
    assert jobs.cancel(con, done["id"]) == done
    assert not list((con.ws.root / ".jobs").iterdir())


def test_an_old_request_to_stop_does_not_stop_a_new_job(con, kinds):
    (con.ws.root / ".jobs").mkdir()
    (con.ws.root / ".jobs" / "1.cancel").touch()
    jobs.job("x")(lambda c, i, tell: {"n": 1})
    jid = jobs.create(con, "x", {})
    assert jid == 1 and jobs.run_now(con, jid)["status"] == "done"


MAKES_MANY = """
jobs.job("quick")(lambda c, i, tell: tell("Step") or {"n": 1})
print("ready", flush=True)
sys.stdin.readline()
print([j for j in (jobs.run_now(con, jobs.create(con, "quick", {})) for _ in range(150)) if j["status"] != "done"], flush=True)
"""


def test_looking_never_closes_a_job_that_is_just_starting_or_ending(con, kinds):
    p = elsewhere(MAKES_MANY)
    p.stdin.write("go\n")
    p.stdin.flush()
    jobs.job("quick")(lambda c, i, tell: tell("Step") or {"n": 1})
    mine = []
    while p.poll() is None:
        jobs.recent(con)
        mine.append(jobs.run_now(con, jobs.create(con, "quick", {}))["status"])
    assert p.stdout.read().strip() == "[]" and set(mine) == {"done"}
    assert {r["status"] for r in jobs.recent(con, 1000)} == {"done"}


def test_a_disk_that_cannot_say_who_holds_a_file_closes_nothing(con, monkeypatch):
    fcntl = pytest.importorskip("fcntl")
    p = elsewhere(RUNNING)

    def cannot(*a):
        raise OSError(45, "not supported")
    monkeypatch.setattr(fcntl, "flock", cannot)
    assert jobs.recent(con)[0]["status"] == "running"
    p.communicate("go\n", timeout=20)


@pytest.mark.parametrize("why", [KeyboardInterrupt, SystemExit])
def test_a_job_cut_off_by_the_end_of_the_program_says_so(con, kinds, why):
    @jobs.job("x")
    def x(c, i, tell):
        raise why
    jid = jobs.create(con, "x", {})
    with pytest.raises(why):
        jobs.run_now(con, jid)
    [j] = db.rows(con, "SELECT status, progress, error FROM jobs")
    assert j["status"] == "error" and j["progress"] == "" and "again" in j["error"]


@pytest.mark.parametrize("word", ["NaN", "Infinity", "-Infinity", "1e999", '[{"deep": NaN}]', '"\\ud800"'])
def test_input_that_json_cannot_carry_is_refused(client, con, word):
    for body in ('{"kind": "video_plan", "input": {"brief": %s}}', '{"kind": "video_plan", "input": %s}', '{"kind": "nothing", "input": {"x": %s}}'):
        r = client.post("/api/p/acorn/jobs", content=body % word, headers={"content-type": "application/json"})
        assert r.status_code == 422, body
    assert client.get("/api/p/acorn/jobs").json() == []


def test_a_damaged_row_does_not_hide_the_others(client, con, kinds):
    jobs.job("x")(lambda c, i, tell: {"n": 1})
    ids = [jobs.run_now(con, jobs.create(con, "x", {}))["id"] for _ in range(5)]
    for jid, text in zip(ids, ('{"brief": NaN, "n": [Infinity, 2]}', '{"brief": "\\ud800"}', '{"bri', "[1]"), strict=False):
        con.execute("UPDATE jobs SET input = ?, result = ? WHERE id = ?", (text, text, jid))
    r = client.get("/api/p/acorn/jobs")
    assert r.status_code == 200
    assert [j["input"] for j in reversed(r.json())] == [{"brief": None, "n": [None, 2]}, {"brief": "?"}, {}, {}, {}]
    assert r.json()[0]["result"] == {"n": 1} and client.get(f"/api/p/acorn/jobs/{ids[0]}").status_code == 200


def test_closing_the_app_lets_jobs_clean_up_and_says_so(con, kinds, tmp_path):
    from fastapi.testclient import TestClient

    from soonfeed.server import create_app
    begun, left = threading.Event(), tmp_path / "work"

    @jobs.job("draw")
    def draw(c, i, tell):
        left.mkdir()
        try:
            begun.set()
            while True:
                tell.check()
                time.sleep(0.01)
        finally:
            left.rmdir()
    with TestClient(create_app()):
        first, second = jobs.start(con, "draw", {}), jobs.start(con, "draw", {})
        assert begun.wait(2)
    assert not left.exists()
    rows = db.rows(con, "SELECT status, error FROM jobs WHERE id IN (?,?)", first["id"], second["id"])  # as they are kept, before anyone tidies
    assert [r["status"] for r in rows] == ["error", "error"] and all("closed before this finished" in r["error"] for r in rows)
    jobs.job("ok")(lambda c, i, tell: {"n": 1})
    assert wait(con, jobs.start(con, "ok", {})["id"])["status"] == "done"


@pytest.mark.parametrize("how", ["close", "cancel"])
def test_finished_work_is_never_called_unfinished(con, kinds, how):
    begun, go = threading.Event(), threading.Event()

    @jobs.job("paid")
    def paid(c, i, tell):  # one long request, nowhere to stop
        begun.set()
        assert (jobs._closing if how == "close" else go).wait(2)
        return {"assets": [1]}
    j = jobs.start(con, "paid", {})
    assert begun.wait(2)
    if how == "close":
        jobs.end_all()
    else:
        jobs.cancel(con, j["id"])
        go.set()
    j = wait(con, j["id"])
    assert (j["status"], j["result"]) == ("done", {"assets": [1]})
