import pytest

from soonfeed.lint import lint, split_thread

CLEAN_LI = """Say "Hey Acorn, clean up my Downloads" and it shows you the plan first.

You see every move before it happens, and one undo puts it all back.

It is free and open source, for Apple silicon Macs."""


def rules(text, platform="linkedin", **kw):
    return {f.rule for f in lint(text, platform, **kw).findings}


def test_clean_post_passes():
    r = lint(CLEAN_LI, "linkedin")
    assert r.ok, [f.__dict__ for f in r.hard]


@pytest.mark.parametrize("text,rule", [
    ("Let's delve into this.", "ai-word"),
    ("It's a game-changer for Mac users.", "ai-word"),
    ("No setup. No cloud. Just Acorn.", "negation-list"),
    ("The result? Everything works.", "reveal-bridge"),
    ("Read that again.", "sink-in-closer"),
    ("Honestly? I was surprised.", "staged-candor"),
    ("Fast without sacrificing privacy.", "tradeoff-free"),
    ("Imagine a world where your Mac listens.", "speculative-opener"),
    ("Experts agree it helps.", "vague-authority"),
    ("I'm thrilled to announce Acorn 1.1.", "announce-humble"),
    ("Say hello to Acorn.", "launch-intro"),
    ("It ships [NEED: date].", "placeholder"),
    ("Acorn — the assistant.", "dash"),
    ("A seamless, robust tool.", "word-cluster"),
])
def test_hard_rules(text, rule):
    r = lint(text, "linkedin")
    assert rule in {f.rule for f in r.hard}
    assert not r.ok


def test_banned_name_is_hard():
    r = lint("Thanks to Alexa for testing.", "linkedin", banned_names=("alexa",))
    assert "banned-name" in {f.rule for f in r.hard}


def test_dashes_allowed_when_voice_uses_them():
    assert "dash" not in rules("Acorn — the assistant.", allow_dashes=True)


def test_x_length_and_hashtags():
    long = "a" * 300
    assert "too-long" in rules(long, "x")
    assert "hashtags" in rules("Acorn is out #mac #ai", "x")
    assert "hashtags" not in rules("Acorn is out #macOS", "x")


def test_link_in_body_is_soft():
    r = lint("Try it: github.com/example/acorn", "x")
    assert "link-in-body" in {f.rule for f in r.findings}
    assert r.ok


def test_thread_split_and_per_post_length():
    t = "First post\n---\nSecond post\n---\n" + "b" * 290
    assert split_thread(t) == ["First post", "Second post", "b" * 290]
    assert "too-long" in rules(t, "thread")


def test_question_hook_linkedin_soft():
    r = lint("Ever lost a file?\n\nAcorn finds it.", "linkedin")
    assert "question-hook" in {f.rule for f in r.findings} and r.ok


def test_zero_width_stripped():
    assert "ai-word" in rules("del\u200bve into it")


def test_length_is_counted_on_what_is_really_posted():
    family = "\U0001f468\u200d\U0001f469\u200d\U0001f467"  # one emoji made of three, joined by hidden characters
    assert "too-long" not in rules(family * 140, "x")
    assert "too-long" in rules(family * 141, "x")


def test_hashtag_ignores_numbers():
    assert "hashtags" not in rules("Fixed in #123 and #45", "x")
