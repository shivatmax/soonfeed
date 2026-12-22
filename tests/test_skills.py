import argparse
import io
import json
import re
import shlex
from pathlib import Path

import pytest

from soonfeed import cli, db, posts
from soonfeed.commands import media

SKILLS = Path(__file__).resolve().parent.parent / "skills"
NAMES = ["learn-from-results", "make-video", "make-visuals", "plan-campaign", "research-topics", "review-post", "soonfeed", "write-posts"]


def commands():
    """Every `soonfeed ...` a skill shows, with PROJECT and the values filled in as written."""
    for path in sorted(SKILLS.glob("*/SKILL.md")):
        for code in re.findall(r"`(soonfeed [^`]+)`", path.read_text(encoding="utf-8")):
            yield path.parent.name, code


@pytest.mark.parametrize("name", NAMES)
def test_frontmatter(name):
    text = (SKILLS / name / "SKILL.md").read_text(encoding="utf-8")
    head = re.match(r"---\n(.*?)\n---\n", text, re.DOTALL)
    assert head
    meta = dict(line.split(": ", 1) for line in head.group(1).splitlines())
    assert set(meta) == {"name", "description"} and meta["name"] == name and 40 < len(meta["description"]) <= 1024
    assert ": " not in meta["description"], "a second colon breaks YAML"
    assert "## Never" in text and len(text) < 4000


def test_all_eight_are_there():
    assert sorted(p.parent.name for p in SKILLS.glob("*/SKILL.md")) == NAMES


def test_every_command_exists(capsys):
    found = list(commands())
    assert len(found) > 30
    parser = cli.parser()
    for skill, code in found:
        argv = shlex.split(code.replace("PROJECT", "acorn"))[1:]
        if "--help" in argv:
            continue
        try:
            parser.parse_args(argv)
        except SystemExit:
            pytest.fail(f"{skill}: {code}\n{capsys.readouterr().err}")


def examples():
    """Each block of commands a skill shows: (skill, the command's words, what goes in on stdin)."""
    for path in sorted(SKILLS.glob("*/SKILL.md")):
        for block in re.findall(r"```bash\n(.*?)```", path.read_text(encoding="utf-8"), re.DOTALL):
            line, _, rest = block.partition("\n")
            yield path.parent.name, shlex.split(line.split("<<")[0])[1:], rest.rsplit("POST", 1)[0]


def test_examples_work_as_written(ws, capsys, monkeypatch):
    got = {}
    for skill, argv, given in examples():
        made = posts.create(db.connect(ws), "linkedin", parts=[{"role": "body", "text": "[NEED: the post]"}])
        fill = {"PROJECT": "acorn", "12": str(made["id"]), "2": str(made["version"])}
        monkeypatch.setattr("sys.stdin", io.StringIO(given))
        assert cli.main([fill.get(a, a) for a in argv]) == 0, (skill, capsys.readouterr().err)
        got[skill] = json.loads(capsys.readouterr().out)
    assert set(got) == {"write-posts", "plan-campaign"}
    assert all(p["ready"] and len(p["parts"]) == 2 for p in got.values()), got


@pytest.mark.parametrize("name", NAMES)
def test_each_skill_works_without_the_command_on_the_path(name):
    assert "uv run --directory CLONE soonfeed" in (SKILLS / name / "SKILL.md").read_text(encoding="utf-8")


@pytest.mark.parametrize("name", ["write-posts", "plan-campaign", "review-post"])
def test_writing_needs_no_engine_and_stops_at_the_person(name):
    """The agent's own words come first; the engine from Settings is only ever an extra. A person approves."""
    text = (SKILLS / name / "SKILL.md").read_text(encoding="utf-8")
    assert "soonfeed post edit" in text and "approve" in text and "soonfeed serve" in text
    assert "`soonfeed write" not in text or text.index("soonfeed post draft") < text.index("`soonfeed write")


def test_no_skill_lets_a_post_out():
    assert not [c for c in commands() if re.search(r"soonfeed post (?:un)?(?:approve|hand|publish)", c[1])]


def test_parser_is_a_parser():
    assert isinstance(cli.parser(), argparse.ArgumentParser)


def test_install_never_overwrites_a_changed_file(tmp_path):
    dry = media.install_skills(tmp_path / "a", dry_run=True)
    assert {d["action"] for d in dry} == {"copy"} and not (tmp_path / "a").exists()
    media.install_skills(tmp_path / "a")
    mine = tmp_path / "a" / "soonfeed" / "SKILL.md"
    mine.write_text("my notes", encoding="utf-8")
    again = {d["file"]: d["action"] for d in media.install_skills(tmp_path / "a")}
    assert again[str(mine)].startswith("left alone") and mine.read_text() == "my notes"
    media.install_skills(tmp_path / "a", force=True)
    assert mine.read_text() != "my notes"


def test_install_command(tmp_path, capsys):
    assert cli.main(["skills", "install", "--dest", str(tmp_path / "s")]) == 0
    assert (tmp_path / "s" / "make-video" / "SKILL.md").is_file()
    assert cli.main(["skills", "list"]) == 0
