import json
import os
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

from soonfeed import engine

KEY = "sk-test-SECRET-123456"


def serve(handler):
    engine.TRANSPORT = httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def reset(monkeypatch):
    monkeypatch.setattr(engine, "TRANSPORT", None)
    monkeypatch.setattr(engine.shutil, "which", lambda name: f"/usr/bin/{name}")  # not what this computer has
    monkeypatch.delenv("SOONFEED_TEST_KEY", raising=False)


def openai(**more):
    return engine.save_config({"engine": "openai-compatible", "base_url": "https://api.example.com/v1", "model": "m1",
                               "key_env": "SOONFEED_TEST_KEY"} | more)


def test_no_engine_says_what_to_do(home):
    assert engine.ready()[0] is False
    with pytest.raises(engine.EngineError, match="Settings"):
        engine.ask("hello")


@pytest.mark.parametrize("url", ["http://api.example.com/v1", "ftp://x.example.com", "https://u:p@example.com/v1",
                                 "https://api.example.com/v1?key=abc", "http://localhost.example.com/v1", ""])
def test_bad_base_urls_are_refused(home, url):
    with pytest.raises(engine.EngineError):
        openai(base_url=url)


def test_http_is_fine_on_this_computer(home):
    for url in ("http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:8000/v1"):
        openai(base_url=url, key_env="")
        assert engine.ready()[0]


def test_a_key_in_place_of_a_name_is_refused_and_not_repeated(home):
    with pytest.raises(engine.EngineError) as e:
        openai(key_env=KEY)
    assert KEY not in str(e.value) and not (home / "engine.json").exists()


def test_the_key_is_sent_but_never_stored_shown_or_repeated(home, monkeypatch, caplog):
    monkeypatch.setenv("SOONFEED_TEST_KEY", KEY)
    openai()
    seen = []

    def ok(req):
        seen.append(req.headers["authorization"])
        return httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]})
    serve(ok)
    assert engine.ask("q", system="s") == "hi" and seen == [f"Bearer {KEY}"]
    serve(lambda req: httpx.Response(401, text=f"bad key {req.headers['authorization']}"))
    with pytest.raises(engine.EngineError) as e:
        engine.ask("q")
    t = engine.test()
    assert not t["ok"]
    everything = str(e.value) + json.dumps(t) + json.dumps(engine.status()) + (home / "engine.json").read_text() + caplog.text
    assert KEY not in everything and engine.status()["key_found"] is True


def test_missing_key_names_where_to_put_it(home):
    openai()
    assert engine.ready()[0] is False
    with pytest.raises(engine.EngineError, match="SOONFEED_TEST_KEY"):
        engine.ask("q")


def test_keychain_is_read_per_host(home, monkeypatch):
    calls = []

    def run(cmd, **kw):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, 0, stdout=KEY + "\n", stderr="")
    monkeypatch.setattr(engine.subprocess, "run", run)
    openai(key_env="", keychain=True)
    serve(lambda req: httpx.Response(200, json={"choices": [{"message": {"content": req.headers["authorization"][-6:]}}]}))
    assert engine.ask("q") == KEY[-6:]
    assert calls[-1] == ["security", "find-generic-password", "-s", "soonfeed", "-a", "api.example.com", "-w"]


def test_redirects_are_not_followed_with_the_key(home, monkeypatch):
    monkeypatch.setenv("SOONFEED_TEST_KEY", KEY)
    openai()
    hosts = []

    def moved(req):
        hosts.append(req.url.host)
        return httpx.Response(307, headers={"location": "https://evil.example.net/"})
    serve(moved)
    with pytest.raises(engine.EngineError):
        engine.ask("q")
    assert hosts == ["api.example.com"]


def test_ask_json_reads_fenced_and_asks_once_more(home, monkeypatch):
    answers = iter(["sure!", 'Here:\n```json\n{"a": {"b": "}"}}\n```'])
    monkeypatch.setattr(engine, "ask", lambda p, **k: next(answers))
    assert engine.ask_json("q") == {"a": {"b": "}"}}
    monkeypatch.setattr(engine, "ask", lambda p, **k: "[1, 2]")
    with pytest.raises(engine.BadAnswer):
        engine.ask_json("q")


def test_claude_runs_without_tools_and_takes_the_prompt_on_stdin(home, monkeypatch):
    seen = {}

    def fake(cmd, stdin, timeout, stop, cwd):
        seen.update(cmd=cmd, stdin=stdin, cwd=cwd)
        return 0, json.dumps({"result": "done", "is_error": False}), ""
    monkeypatch.setattr(engine, "_run", fake)
    engine.save_config({"engine": "claude"})
    assert engine.ask("secret words") == "done"
    c = seen["cmd"]
    assert c[:2] == ["claude", "-p"] and c[c.index("--tools") + 1] == "" and "--no-session-persistence" in c
    assert seen["stdin"] == "secret words" and "secret words" not in " ".join(c)
    monkeypatch.setattr(engine, "_run", lambda *a, **k: (1, "", "Not logged in"))
    with pytest.raises(engine.EngineError, match="Not logged in"):
        engine.ask("q")


def codex(monkeypatch, code=0, err=""):
    seen = []

    def fake(cmd, stdin, timeout, stop, cwd):
        seen.append(cmd)
        if not code:
            Path(cmd[cmd.index("--output-last-message") + 1]).write_text("done")
        return code, "", err
    monkeypatch.setattr(engine, "_run", fake)
    engine.save_config({"engine": "codex"})
    return seen


def test_codex_runs_without_your_settings_and_without_a_shell(home, monkeypatch):
    seen = codex(monkeypatch)
    assert engine.ask("q") == "done"
    c = seen[0]
    assert c[:2] == ["codex", "exec"] and {"--ignore-user-config", "--ignore-rules", "--ephemeral", 'web_search="disabled"'} <= set(c)
    assert c[c.index("--sandbox") + 1] == "read-only"
    off = {c[i + 1] for i, x in enumerate(c) if x == "--disable"}
    assert {"shell_tool", "view_image", "apps", "plugins", "hooks", "multi_agent"} <= off


@pytest.mark.parametrize("err", ["error: unexpected argument '--ignore-user-config' found", "Error: Unknown feature flag: view_image"])
def test_an_old_codex_is_refused_not_run_with_less(home, monkeypatch, err):
    seen = codex(monkeypatch, 2, err)
    with pytest.raises(engine.EngineError, match="Update Codex"):
        engine.ask("q")
    assert len(seen) == 1


def test_status_says_how_closed_in_the_engine_is(home):
    assert engine.status()["isolation"] == "none"
    for name, kept in (("claude", "tools_off"), ("codex", "read_only")):
        engine.save_config({"engine": name})
        assert engine.status()["isolation"] == kept
    openai()
    assert engine.status()["isolation"] == "tools_off"


def test_use_without_a_name_changes_nothing(home, capsys):
    from soonfeed.cli import main
    engine.save_config({"engine": "claude"})
    assert main(["engine", "use"]) == 1 and "claude" in capsys.readouterr().err
    assert engine.load_config()["engine"] == "claude"
    assert main(["engine", "use", "none"]) == 0 and engine.load_config()["engine"] == ""


def test_missing_program_and_timeout_are_plain(home, monkeypatch):
    engine.save_config({"engine": "codex"})

    def gone(*a, **k):
        raise FileNotFoundError
    monkeypatch.setattr(engine.subprocess, "Popen", gone)
    with pytest.raises(engine.EngineError, match="Codex"):
        engine.ask("q")


def test_stop_kills_a_running_program(tmp_path):
    class Stop(Exception):
        pass

    def stop():
        raise Stop
    with pytest.raises(Stop):
        engine._run(["sleep", "20"], "", 30, stop, str(tmp_path))
    with pytest.raises(engine.EngineError, match="too long"):
        engine._run(["sleep", "20"], "", 1, None, str(tmp_path))


WRAPPER = """import subprocess, sys
p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(20)"])
open(sys.argv[1], "w").write(str(p.pid))
if sys.argv[2] == "wait": p.wait()
"""


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


@pytest.mark.skipif(os.name == "nt", reason="looks at processes the Unix way")
@pytest.mark.parametrize("how", ["wait", "leave"])
def test_what_a_program_started_ends_with_it(tmp_path, how):
    begin = time.monotonic()
    with pytest.raises(engine.EngineError, match="too long"):
        engine._run([sys.executable, "-c", WRAPPER, str(tmp_path / "pid"), how], "", 1, None, str(tmp_path))
    assert time.monotonic() - begin < 6
    pid = int((tmp_path / "pid").read_text())
    end = time.monotonic() + 3
    while alive(pid) and time.monotonic() < end:
        time.sleep(0.05)
    assert not alive(pid)


@pytest.mark.skipif(os.name == "nt", reason="looks at processes the Unix way")
def test_closing_the_app_ends_a_running_program(tmp_path):
    import threading
    out = []

    def ask():
        out.append(engine._run([sys.executable, "-c", WRAPPER, str(tmp_path / "pid"), "wait"], "", 30, None, str(tmp_path)))
    t = threading.Thread(target=ask)
    t.start()
    end = time.monotonic() + 5
    while not ((tmp_path / "pid").exists() and (tmp_path / "pid").read_text()) and time.monotonic() < end:
        time.sleep(0.02)
    engine.end_all()
    t.join(5)
    assert not t.is_alive() and out[0][0] != 0


def test_detect_finds_local_servers(home, monkeypatch):
    monkeypatch.setattr(engine.shutil, "which", lambda n: "/usr/bin/x" if n == "claude" else None)
    serve(lambda req: httpx.Response(200, json={"data": [{"id": "llama"}]}) if req.url.port == 11434 else httpx.Response(404))
    d = {x["id"]: x for x in engine.detect()}
    assert d["claude"]["found"] and not d["codex"]["found"] and d["ollama"]["models"] == ["llama"] and not d["lmstudio"]["found"]


SLOW_READER = "import sys, time; time.sleep(1); print(len(sys.stdin.buffer.read()))"


@pytest.mark.parametrize("letters", [100, 400_000])
def test_a_long_prompt_reaches_a_program_that_is_slow_to_read(tmp_path, letters):
    code, out, _ = engine._run([sys.executable, "-c", SLOW_READER], "न" * letters, 8, lambda: None, str(tmp_path))
    assert (code, out.strip()) == (0, str(3 * letters))


def test_a_program_that_never_reads_a_long_prompt_can_still_be_stopped(tmp_path):
    class Stop(Exception):
        pass

    def stop():
        raise Stop
    with pytest.raises(Stop):
        engine._run([sys.executable, "-c", "import time; time.sleep(20)"], "x" * 1_000_000, 30, stop, str(tmp_path))


def test_the_prompt_is_never_a_file_with_a_name(tmp_path, monkeypatch):
    monkeypatch.setattr(engine.tempfile, "tempdir", str(tmp_path))
    look = "import os, sys; sys.stdin.read(); print(os.listdir(sys.argv[1]))"
    assert engine._run([sys.executable, "-c", look, str(tmp_path)], "secret words", 8, None, str(tmp_path))[1].strip() == "[]"
