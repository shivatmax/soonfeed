import json
import subprocess
import sys
import threading
import types

import pytest

from soonfeed import workspace
from soonfeed.workspace import WorkspaceError

SAVE = """
import sys
from soonfeed import workspace
ws = workspace.get("acorn")
for i in range(60):
    ws.save_settings({"profiles": {"x": {sys.argv[1]: str(i)}}})
    assert ws.settings["profiles"]["x"][sys.argv[1]] == str(i), f"{sys.argv[1]} lost at {i}"
"""


def test_two_settings_saves_at_once_both_stay(ws):
    lost = 0
    for i in range(60):
        both = threading.Barrier(2)

        def save(changes, both=both):
            both.wait()
            ws.save_settings(changes)
        ts = [threading.Thread(target=save, args=(c,)) for c in ({"about": f"a{i}"}, {"topics": [f"t{i}"]})]
        [t.start() for t in ts]
        [t.join() for t in ts]
        lost += (ws.settings["about"], ws.settings["topics"]) != (f"a{i}", [f"t{i}"])
    assert lost == 0


def test_two_programs_saving_settings_both_stay(ws):
    runs = [subprocess.Popen([sys.executable, "-c", SAVE, field], stderr=subprocess.PIPE, text=True) for field in ("name", "handle")]
    errors = [r.communicate(timeout=60)[1] for r in runs]
    assert [r.returncode for r in runs] == [0, 0], "\n".join(errors)
    assert ws.settings["profiles"]["x"]["name"] == ws.settings["profiles"]["x"]["handle"] == "59"


def test_saving_works_where_there_is_no_fcntl(ws, monkeypatch):
    held, calls = [], []

    def locking(fd, mode, size):
        calls.append(mode)
        if mode == "try" and len(calls) == 1:
            raise OSError("busy")  # another program has it: wait and try again
        held.append(mode)
    monkeypatch.setattr(workspace, "fcntl", None)
    monkeypatch.setattr(workspace, "msvcrt", types.SimpleNamespace(locking=locking, LK_NBLCK="try", LK_UNLCK="free"), raising=False)
    assert ws.save_settings({"about": "Saved"})["about"] == "Saved"
    assert calls == ["try", "try", "free"] and held == ["try", "free"]


@pytest.mark.parametrize("name, folder", [
    ("日本語プロジェクト", "project"), ("मेरा प्रोजेक्ट", "project"), ("Проект", "project"), ("Проект 2", "project"), ("🚀", "project"),
    ("Café Überblick", "cafe-uberblick"), ("Acorn 日本語", "acorn"), ("My App 2", "my-app-2"),
])
def test_a_name_in_any_script_gets_a_folder_and_stays_as_typed(home, name, folder):
    ws = workspace.create(name)
    assert ws.slug == folder and workspace.get(folder).settings["name"] == name


def test_unreadable_names_get_numbered_folders(home):
    assert [workspace.create(n).slug for n in ("Проект", "日本語", "मेरा")] == ["project", "project-2", "project-3"]
    long = "a" * 60 + " 日本語"
    assert [len(workspace.create(long).slug) for _ in range(2)] == [50, 50]


def test_a_readable_name_used_twice_is_still_refused(ws):
    with pytest.raises(WorkspaceError, match="already"):
        workspace.create("Acorn")
    assert workspace.get("acorn").settings["about"] == "A notes app"


def test_making_the_same_project_twice_at_once_keeps_one_whole(home, monkeypatch):
    """The slower one must not clear away the folder the faster one made."""
    plain = workspace.shutil.copytree

    def copytree(src, dst):
        monkeypatch.setattr(workspace.shutil, "copytree", plain)
        if not (home / "twin").exists():
            workspace.create("Twin")
        else:
            with pytest.raises(WorkspaceError, match="already"):
                workspace.create("Twin")
        return plain(src, dst)
    monkeypatch.setattr(workspace.shutil, "copytree", copytree)
    try:
        workspace.create("Twin")
    except (WorkspaceError, FileExistsError):
        pass
    assert workspace.get("twin").settings["name"] == "Twin"


def test_a_project_needs_a_name(home):
    with pytest.raises(WorkspaceError, match="needs a name"):
        workspace.create("  ")
    assert workspace.projects() == []


@pytest.mark.parametrize("profiles", ["x", ["x"], 5, {"x": "alex"}, {"x": {"bio": "?"}}, {"mastodon": {"name": "Alex"}}, {"x": {"handle": 5}}])
def test_odd_profiles_are_refused_in_plain_words(client, ws, profiles):
    before = (ws.root / "project.json").read_text()
    r = client.patch("/api/p/acorn", json={"profiles": profiles})
    assert r.status_code == 422 and "profile" in r.json()["detail"]
    assert (ws.root / "project.json").read_text() == before


@pytest.mark.parametrize("tz", ["Mars/Base", "Europe", "", None, 5])
def test_odd_time_zones_are_refused_in_plain_words(client, tz):
    r = client.patch("/api/p/acorn", json={"tz": tz})
    assert r.status_code == 422 and "is not a time zone" in r.json()["detail"]


@pytest.mark.parametrize("changes", [{"name": ["a"]}, {"name": {"a": 1}}, {"name": None}, {"about": {"x": 1}}, {"about": [1, 2]}, {"about": None}, {"color": 5}])
def test_name_about_and_colour_are_text(client, ws, changes):
    before = (ws.root / "project.json").read_text()
    r = client.patch("/api/p/acorn", json=changes)
    assert r.status_code == 422 and r.json()["detail"] == f"{next(iter(changes))} must be text"
    assert (ws.root / "project.json").read_text() == before
    assert client.patch("/api/p/acorn", json={"name": "Acorn 2", "about": ""}).status_code == 200


def test_settings_on_disk_stay_plain_json(ws):
    ws.save_settings({"about": "नमस्ते"})
    assert json.loads((ws.root / "project.json").read_text(encoding="utf-8"))["about"] == "नमस्ते"
