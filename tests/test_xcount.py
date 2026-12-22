import json
from pathlib import Path

import pytest

from soonfeed.lint import lint
from soonfeed.xcount import x_count

CASES = json.loads((Path(__file__).parent / "x_count_cases.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=lambda c: repr(c["text"][:24]))
def test_matches_x_own_library(case):
    assert x_count(case["text"]) == case["count"]


def too_long(text):
    return any(f.rule == "too-long" for f in lint(text, "x").findings)


def test_lint_counts_a_long_link_as_23():
    text = "a" * 250 + " https://github.com/example/acorn/releases/latest/download/installer"
    assert len(text) > 280 and not too_long(text)


def test_lint_counts_emoji_and_cjk_as_2():
    assert too_long("👍" * 141) and not too_long("👍" * 140)
    assert too_long("語" * 141)


def test_every_ending_is_a_clean_word_and_links_with_them_count_as_23():
    import json
    from pathlib import Path

    from soonfeed import xcount
    lists = json.loads((Path(xcount.__file__).parent / "tlds.json").read_text())
    assert not [t for kind in lists.values() for t in kind if set(t) & set("'+ ")]
    assert xcount.x_count("example.works") == xcount.x_count("example.com") == 23
