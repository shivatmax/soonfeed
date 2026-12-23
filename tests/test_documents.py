"""What a reader is pointed to is really here."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OFL = ROOT / "LICENSES" / "OFL-1.1.txt"


def test_the_design_notes_point_only_to_things_in_the_repository():
    text = (ROOT / "docs" / "DESIGN.md").read_text(encoding="utf-8")
    assert not re.findall(r"\brefs? \d+|research log|\bmocks?\b", text)
    names = [n for n in re.findall(r"`([\w./-]+\.\w{2,4})`", text) if not n.startswith(".")]
    assert names and not [n for n in names if not ((ROOT / n).exists() if "/" in n else list((ROOT / "web" / "src").rglob(n)))]


def test_every_typeface_comes_with_its_licence_and_copyright():
    text = OFL.read_text(encoding="utf-8")
    assert "SIL OPEN FONT LICENSE Version 1.1" in text and "PERMISSION & CONDITIONS" in text and "DISCLAIMER" in text
    needs = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))["dependencies"]
    fonts = [n.split("/")[1].replace("-", " ").title() for n in needs if n.startswith("@fontsource")]
    assert fonts and not [f for f in fonts if not re.search(rf"^Copyright 20.* The {f} Project Authors", text, re.MULTILINE)]
    assert "LICENSES/OFL-1.1.txt" in (ROOT / "NOTICE").read_text(encoding="utf-8")


def test_cards_and_videos_find_their_typefaces_in_the_built_app():
    page = (ROOT / "soonfeed" / "video" / "page.py").read_text(encoding="utf-8")
    start = (ROOT / "web" / "src" / "main.tsx").read_text(encoding="utf-8")
    needs = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))["dependencies"]
    fonts = re.findall(r'"(@fontsource-variable/[\w-]+)"', page)
    assert fonts and not [f for f in fonts if f not in needs or f'import "{f}";' not in start]
