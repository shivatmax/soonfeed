"""Soonfeed told to end from outside: its window closes, or someone ends the program. The writing engine here is a stand-in that never answers."""

import os
import signal
import socket
import subprocess
import sys
import time

import httpx
import pytest

from soonfeed import engine, jobs

pytestmark = pytest.mark.skipif(os.name == "nt", reason="looks at processes the Unix way")
CLAUDE = """#!/bin/sh
sleep 60 &
echo $$ $! > "$SOONFEED_HOME/pids.new"
mv "$SOONFEED_HOME/pids.new" "$SOONFEED_HOME/pids"
wait
"""


def until(what, seconds=15):
    end = time.monotonic() + seconds
    while not (got := what()):
        assert time.monotonic() < end, "waited too long"
        time.sleep(0.05)
    return got


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


@pytest.fixture
def begin(home, ws, tmp_path):
    """Start a real `soonfeed`. Whatever a failed test leaves running is ended here."""
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin" / "claude").write_text(CLAUDE)
    (tmp_path / "bin" / "claude").chmod(0o755)
    engine.save_config({"engine": "claude"})
    env = os.environ | {"PATH": f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}"}
    begun = []

    def go(*args, **kw):
        begun.append(subprocess.Popen([sys.executable, "-m", "soonfeed.cli", *args], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw))
        return begun[-1]
    yield go
    for p in begun:
        p.kill()
        p.communicate()
    if (home / "pids").exists():
        for pid in engine_pids(home):
            if alive(pid):
                os.kill(pid, signal.SIGKILL)


def engine_pids(home) -> list[int]:
    return [int(x) for x in until(lambda: (home / "pids").exists() and (home / "pids").read_text()).split()]


def write_job(con) -> dict:
    return next(j for j in jobs.recent(con) if j["kind"] == "write")


@pytest.mark.parametrize("name", ["SIGTERM", "SIGHUP", "SIGINT"])
def test_a_command_that_is_ended_takes_its_engine_along(begin, con, home, name):
    p = begin("write", "acorn", "--brief", "why notes should outlive the app")
    pids = engine_pids(home)
    assert len(pids) == 2 and all(map(alive, pids))
    p.send_signal(getattr(signal, name))
    assert p.wait(10) == -getattr(signal, name)  # whoever ended it sees that it worked
    until(lambda: not any(map(alive, pids)), 3)
    j = write_job(con)
    assert j["status"] == "error" and "again" in j["error"]


def test_cancel_in_the_app_ends_a_command_and_its_engine(begin, client, home):
    p = begin("write", "acorn", "--brief", "why notes should outlive the app")
    pids = engine_pids(home)
    [j] = client.get("/api/p/acorn/jobs").json()
    client.post(f"/api/p/acorn/jobs/{j['id']}/cancel")
    assert p.wait(5) == 1 and b"cancelled" in p.stderr.read()
    until(lambda: not any(map(alive, pids)), 3)
    assert client.get(f"/api/p/acorn/jobs/{j['id']}").json()["status"] == "cancelled"


def test_a_second_signal_does_not_cut_the_ending_short(begin, home):
    p = begin("write", "acorn", "--brief", "why notes should outlive the app")
    pids = engine_pids(home)
    p.send_signal(signal.SIGHUP)  # a closing window sends one, and the shell in it often another
    p.send_signal(signal.SIGHUP)
    p.send_signal(signal.SIGTERM)
    p.wait(10)
    until(lambda: not any(map(alive, pids)), 3)


def test_a_command_told_to_outlive_its_window_does(begin, home):
    p = begin("write", "acorn", "--brief", "why notes should outlive the app",
              preexec_fn=lambda: signal.signal(signal.SIGHUP, signal.SIG_IGN))  # what nohup does
    engine_pids(home)
    p.send_signal(signal.SIGHUP)
    time.sleep(1)
    assert p.poll() is None


@pytest.mark.parametrize("name", ["SIGTERM", "SIGHUP", "SIGINT"])
def test_an_app_that_is_ended_takes_its_engine_along(begin, home, name):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    p = begin("serve", "--port", str(port))
    at = f"http://127.0.0.1:{port}/api"

    def up():
        try:
            return httpx.get(f"{at}/app", trust_env=False).status_code == 200
        except httpx.HTTPError:
            return False
    until(up)
    assert httpx.post(f"{at}/p/acorn/jobs", json={"kind": "write", "input": {"brief": "why notes last"}}, trust_env=False).status_code == 201
    pids = engine_pids(home)
    p.send_signal(getattr(signal, name))
    assert p.wait(10) in ((0, 1, -signal.SIGINT) if name == "SIGINT" else (-signal.SIGTERM,))
    until(lambda: not any(map(alive, pids)), 3)


def test_running_a_command_inside_another_program_leaves_its_signals_alone(home, capsys):
    from soonfeed.cli import main
    before = [signal.getsignal(s) for s in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT)]
    assert main(["projects"]) == 0
    assert [signal.getsignal(s) for s in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT)] == before
