import json

import pytest

from soonfeed import cli, db, engine, jobs, posts, repeats, stories, voice
from soonfeed.lint import lint
from soonfeed.pipeline import ideas, research, write
from tests.test_write import BRIEF, FACTS, GOOD, Fake, draft, go, option, use


@pytest.fixture
def ready(monkeypatch, ws):
    ws.write("facts.md", FACTS)
    monkeypatch.setattr(engine, "ready", lambda: (True, ""))
    jobs.load_kinds()


def keys(found):
    return [q["key"] for q in found]


# ---- questions and the story bank

def test_questions_leave_out_what_the_idea_answers(con):
    assert keys(stories.questions(con, brief="Offline search")) == ["happened", "detail", "hard", "who", "show"]
    assert keys(stories.questions(con, brief="Search broke for 3 days. A video shows the fix.")) == ["happened", "detail", "who"]
    everything = "It broke after 3 days, a video helps. " + "word " * 30
    assert len(stories.questions(con, brief=everything)) == 3  # never fewer than three


def test_questions_for_an_idea_that_is_gone(con):
    with pytest.raises(posts.Invalid):
        stories.questions(con, idea_id=99)


def test_first_answer_creates_the_file_and_only_answers_are_facts(con, ws):
    assert not (ws.memory / "stories.md").exists() and stories.facts(ws) == "" and stories.tail(ws) == ""
    assert stories.save(con, [{"question": "Is it 7 days?", "answer": "  "}], brief="Sync") == 0
    assert not (ws.memory / "stories.md").exists()
    assert stories.save(con, [{"question": "Did it take 9 days?", "answer": "No, 4 days.\n## 55"}], brief="Sync\nmore") == 1
    stories.save(con, [{"question": "Who?", "answer": "Alex"}], brief="Later")
    text = ws.read("stories.md")
    assert text.startswith("# Stories") and "Sync" in text and text.index("Sync") < text.index("Later")
    numbers = write.grounding_of(stories.facts(ws))[0]
    assert numbers == {"4", "55"}  # not the date, not the question


def test_long_story_bank_gives_the_newest_whole_entries(con, ws):
    ws.write("stories.md", "# Stories\n" + "".join(f"\n## 2026-01-01 n{i}\n{'x' * 900}\n" for i in range(20)))
    got = stories.tail(ws)
    assert len(got) <= stories.TAIL and got.startswith("## ") and "n19" in got and "n0\n" not in got


def test_answers_reach_writer_and_judge_and_ground_numbers(con, ready, monkeypatch):
    idea = ideas.create(con, "Sync")
    stories.save(con, [{"question": "A number?", "answer": "It took 12 days."}], idea_id=idea["id"])
    fake = use(monkeypatch, Fake([option("a", "Sync took 12 days.")]))
    go(con, "write", {"idea_id": idea["id"], "platforms": ["x"], "count": 1})
    for kind in ("writer", "judge"):
        assert "It took 12 days." in next(p for k, p, _ in fake.calls if k == kind)
    assert posts.load_many(con)[0]["parts"][0]["text"] == "Sync took 12 days."


def test_questions_job_uses_the_engine(con, ready, monkeypatch):
    monkeypatch.setattr(engine, "ask", lambda *a, **k: json.dumps({"questions": ["Which note was lost?", 5, ""]}))
    j = go(con, "questions", {"brief": "Sync"})
    assert j["result"]["questions"] == [{"key": "q0", "question": "Which note was lost?"}]


# ---- a fair judge

def test_the_judge_sees_the_brief(con, ready, monkeypatch):
    fake = use(monkeypatch, Fake([option("a", "Acorn keeps versions.")]))
    go(con, "write", BRIEF | {"platforms": ["x"], "count": 1})
    assert "<brief>\nVersion history" in next(p for k, p, _ in fake.calls if k == "judge")


def item(con):
    research.store(con, [research._item("hn", "https://example.org/study", "Notes survey", excerpt="73 of them lost a note", score=41)], [])


@pytest.mark.parametrize("parts,text", [
    (["73 people lost a note.", "https://example.org/study"], "73 people lost a note."),
    (["73 people lost a note.", "https://example.org/study?utm_source=a"], "73 people lost a note."),
    (["73 people lost a note."], "[NEED: confirm 73] people lost a note."),
])
def test_a_research_number_needs_its_link(con, ready, monkeypatch, parts, text):
    item(con)
    use(monkeypatch, Fake([option("a", "x") | {"x": {"posts": parts}}], repair={"x": {"posts": parts}}))
    go(con, "write", BRIEF | {"platforms": ["x"], "count": 1})
    got = posts.load_many(con)[0]["parts"]
    assert got[0]["text"] == text
    assert not any("NEED" in p["text"] for p in got[1:])


def paired(wins):
    """A judge that scores everything alike and, side by side, prefers the drafts holding `wins`."""
    class Paired(Fake):
        def __call__(self, prompt, *, system="", timeout=300, stop=None):
            if "<option_1>" not in prompt:
                return super().__call__(prompt, system=system, stop=stop)
            self.calls.append(("pair", prompt, system))
            first = prompt.split("<option_1>")[1].split("</option_1>")[0]
            return json.dumps({"better": wins(first)})
    return Paired


def recommended(con):
    return next(p["label"] for p in posts.load_many(con) if p["why"]["recommended"])


@pytest.mark.parametrize("wins,label,calls", [
    (lambda first: 1 if "Two." in first else 2, "B", 2),  # B wins in both orders
    (lambda first: 1, "A", 1),  # the writer's pick stays unless the other wins both times
    (lambda first: 2, "A", 2),  # always the second shown: that is position, not quality
    (lambda first: "no", "A", 1),
])
def test_close_options_are_compared_both_ways_round(con, ready, monkeypatch, wins, label, calls):
    fake = use(monkeypatch, paired(wins)([option("a", "One.", recommended=True), option("b", "Two.")]))
    go(con, "write", BRIEF | {"platforms": ["x"], "count": 2})
    assert recommended(con) == label and sum(k == "pair" for k, *_ in fake.calls) == calls


def test_options_are_kept_when_comparing_them_fails(con, ready, monkeypatch):
    def down(first):
        raise engine.EngineError("429, try later")
    use(monkeypatch, paired(down)([option("a", "One.", recommended=True), option("b", "Two.")]))
    assert go(con, "write", BRIEF | {"platforms": ["x"], "count": 2})["status"] == "done"
    assert recommended(con) == "A"


def test_a_clearly_better_option_needs_no_comparison(con, ready, monkeypatch):
    class Scored(Fake):
        def __call__(self, prompt, *, system="", timeout=300, stop=None):
            if "Judge this" in prompt:
                mine = prompt.split("<draft>")[1]
                self.calls.append(("judge", prompt, system))
                return json.dumps(GOOD if "Two." in mine else {"scores": {s: 4 for s in write.SCORES}, "issues": []})
            return super().__call__(prompt, system=system, stop=stop)
    fake = use(monkeypatch, Scored([option("a", "One.", recommended=True), option("b", "Two.")]))
    go(con, "write", BRIEF | {"platforms": ["x"], "count": 2})
    assert recommended(con) == "B" and not any(k == "pair" for k, *_ in fake.calls)


def test_post_judge_command(con, ready, monkeypatch, capsys):
    p = draft(con, "Acorn has 500 users.")
    use(monkeypatch, Fake([]))
    assert cli.main(["post", "judge", "acorn", str(p["id"])]) == 0
    got = json.loads(capsys.readouterr().out)
    assert got["passed"] is False and "500" in got["problems"][0] and got["scores"]["grounding"] == 5
    assert posts.load(con, p["id"])["version"] == p["version"]


def test_post_judge_without_an_engine_says_why(con, capsys):
    p = draft(con)
    assert cli.main(["post", "judge", "acorn", str(p["id"])]) == 1
    assert "needs a writing engine" in capsys.readouterr().err


# ---- voice from you

def test_gold_is_chosen_by_platform_then_newest(ws):
    import os
    for name, platform, age in (("old-x", "x", 100), ("new-x", "x", 10), ("new-li", "linkedin", 1)):
        ws.write(f"gold/{name}.md", f"platform: {platform}\n\n{name}")
        os.utime(ws.memory / f"gold/{name}.md", (1_000_000 - age, 1_000_000 - age))
    ws.write("gold/plain.md", "plain")
    got = [t.split("\n")[-1] for t in voice.gold_posts(ws, ["x"])]
    assert got == ["new-x", "old-x", "plain", "new-li"]


def test_past_posts_are_kept_once_each(ws):
    a = voice.add_gold(ws, "x", "Hello\r\nthere")
    assert voice.add_gold(ws, "x", "Hello\nthere") == a
    assert voice.add_gold(ws, "x", "Another") != a
    assert ws.read(a) == "platform: x\n\nHello\nthere\n"
    for bad in (("facebook", "a"), ("x", "  "), ("x", "a" * 7000)):
        with pytest.raises(posts.Invalid):
            voice.add_gold(ws, *bad)


def test_keep_a_published_post(con, ws):
    pid = posts.import_published(con, "x", "Out already", "https://x.com/a/status/1", key="k")
    assert voice.keep_post(con, pid) == f"gold/post-{pid}.md" and "Out already" in ws.read(f"gold/post-{pid}.md")
    with pytest.raises(posts.Conflict):
        voice.keep_post(con, draft(con)["id"])


def edited(con, before, after, platform="x"):
    """A draft the engine wrote, changed by the person, approved."""
    mk = lambda texts: [{"role": "body" if not i else ("reply" if platform == "x" else "first_comment"), "text": t} for i, t in enumerate(texts)]
    p = posts.create(con, platform, parts=mk(before))
    write._revision(con, p["id"], "Draft 1", "passed", [], write._content(p["parts"]))
    p = posts.update(con, p["id"], p["version"], {"parts": mk(after)})
    return posts.approve(con, p["id"], p["version"])


def test_edit_pairs_reach_the_writer(con, ready, monkeypatch):
    edited(con, ["Acorn keeps a copy."], ["Every note has a copy."])
    fake = use(monkeypatch, Fake([option("a", "Acorn.")]))
    go(con, "write", BRIEF | {"platforms": ["x"], "count": 1})
    _, prompt, _ = fake.calls[0]
    assert "<edits>" in prompt and "Acorn keeps a copy." in prompt and "Every note has a copy." in prompt
    assert "<edits>" not in next(p for k, p, _ in fake.calls if k == "judge")


def test_a_change_three_times_becomes_one_suggestion_never_written_alone(con, ws):
    before = ws.read("voice.md")
    for i in range(2):
        edited(con, [f"Today we just shipped thing {'abc'[i]}."], [f"Today we shipped thing {'abc'[i]}."])
    assert voice.suggestion(con) is None
    edited(con, ["Today we just fixed search."], ["Today we fixed search."])
    s = voice.suggestion(con)
    assert s["key"] == "word:just" and s["rule"] == 'Do not use the word "just".' and len(s["posts"]) == 3
    assert ws.read("voice.md") == before
    voice.decide(con, s["key"], True)
    assert '- Do not use the word "just".' in ws.read("voice.md") and voice.suggestion(con) is None
    with pytest.raises(posts.Conflict):
        voice.decide(con, "word:just", True)


def test_a_dismissed_suggestion_stays_dismissed(con, ws):
    for i in "abc":
        edited(con, [f"Today we just shipped {i}."], [f"Today we shipped {i}."])
    before = ws.read("voice.md")
    voice.decide(con, "word:just", False)
    assert ws.read("voice.md") == before and voice.suggestion(con) is None
    assert json.loads((ws.root / "voice-suggestions.json").read_text())["dismissed"] == ["word:just"]


def test_a_word_the_person_sometimes_keeps_is_no_habit(con):
    for i in "abc":
        edited(con, [f"Today we just shipped {i}."], [f"Today we shipped {i}."])
    edited(con, ["It just works."], ["It just works today."])
    assert voice.suggestion(con) is None


def test_emoji_leave_no_invisible_words():
    assert voice.whole_words("禰\ufe00豆子") == ["禰豆子"]
    assert voice._opener("⚠️ Heads up everyone") == voice._opener("Heads up everyone") == "heads up"
    assert voice._opener("⚠️Heads up everyone") == "heads up"
    assert voice._opener("👩\u200d💻 Heads up") == "heads up"
    assert "می\u200cخواهم" in voice._vocabulary("من می\u200cخواهم بروم")


def test_opener_link_and_length_habits(con):
    for i in "abc":
        edited(con, [f"Excited to show part {i}."], [f"Part {i} is out."])
    assert voice.suggestion(con)["key"] == "opener:excited to"


def test_a_link_always_moved(con):
    for i in "abc":
        edited(con, [f"Part {i} is out.", "example.com/x"], [f"Part {i} is out. example.com/x"])
    assert voice.suggestion(con)["key"] == "link:in"


def test_always_shorter(con):
    for i in "abc":
        edited(con, [f"Part {i} " + "word " * 40], [f"Part {i} " + "word " * 10])
    s = voice.suggestion(con)
    assert s["key"] == "short:x" and "X posts short" in s["rule"]


# ---- you already said this

LINE = "Acorn keeps every version of a note for ninety days"


def said(con, p):
    return repeats.repeated(p, posts.load_many(con))


def make(con, text=LINE, platform="x", **more):
    return posts.create(con, platform, parts=[{"role": "body", "text": text}], **more)


def test_repeating_a_published_post_is_noted_with_a_link(con):
    old = posts.import_published(con, "x", LINE + ".", "https://x.com/a/status/1", key="k")
    new = make(con, "Remember: " + LINE)
    (f,) = said(con, new)
    assert f["severity"] == "soft" and f["post"] == old and f["part"] is None
    assert posts.checks(new)["ok"]


def test_what_is_not_a_repeat(con):
    a = make(con)
    make(con, platform="linkedin")  # the same words for the other site
    assert said(con, posts.load(con, a["id"])) == []
    idea = make(con, status="idea")  # an option is not a draft yet
    assert said(con, posts.load(con, a["id"])) == []
    with db.tx(con):
        con.execute("UPDATE posts SET option_group = 'g', status = 'draft' WHERE id IN (?,?)", (a["id"], idea["id"]))
    assert said(con, posts.load(con, a["id"])) == []  # its own options
    camp = posts.sequence_create(con, "Launch")["id"]
    one, two = make(con, "Sync works on two Macs with no account", sequence_id=camp), make(con, "Sync works on two Macs with no account", sequence_id=camp)
    assert said(con, one) == [] and said(con, two) == []
    assert said(con, make(con, "Something else entirely happened here today")) == []


def test_the_app_shows_the_hints(con, client):
    make(con)
    b = make(con)
    got = client.get(f"/api/p/acorn/posts/{b['id']}").json()["checks"]["findings"]
    assert "said-before" in [f["rule"] for f in got]
    listed = client.get("/api/p/acorn/posts").json()
    assert all("said-before" in [f["rule"] for f in p["checks"]["findings"]] for p in listed)


# ---- honest hints

def rules(text, platform="linkedin"):
    return {f.rule for f in lint(text, platform).findings}


@pytest.mark.parametrize("text,rule", [
    ("Big news coming soon. Stay tuned!", "empty-announcement"), ("Something new is on the way.", "empty-announcement"),
    ("We are excited about our new update.", "vague-opening"), ("Some big news.\n\nMore below.", "vague-opening"),
])
def test_empty_words_get_a_soft_hint(text, rule):
    r = lint(text, "linkedin")
    assert rule in {f.rule for f in r.findings} and rule not in {f.rule for f in r.hard}


@pytest.mark.parametrize("text", ["Your notes are files.", "Search now works offline.", "3 days, one bug.", "We are hiring.", "Acorn is new."])
def test_a_concrete_opening_is_left_alone(text):
    assert not rules(text) & {"vague-opening", "empty-announcement"}


def test_the_link_hint_does_not_claim_reach():
    f = next(f for f in lint("See example.com/a", "x").findings if f.rule == "link-in-body")
    assert "mixed" in f.message and "costs reach" not in f.message


def test_what_can_you_show(con, picture):
    from soonfeed import library
    p = make(con, "The new dark mode is here")
    assert [f["rule"] for f in repeats.nothing_to_show(p)] == ["nothing-to-show"]
    assert repeats.nothing_to_show(make(con, "Alex asked a good question")) == []
    a = library.add(con, picture)
    q = posts.create(con, "x", parts=[{"role": "body", "text": "The new dark mode", "media": [{"asset_id": a["id"], "alt_text": "dark"}]}])
    assert repeats.nothing_to_show(q) == []


# ---- routes and commands

def test_routes(client, con, ws):
    assert len(client.get("/api/p/acorn/questions?brief=Sync").json()) >= 3
    assert client.post("/api/p/acorn/stories", json={"brief": "Sync", "answers": [{"question": "What?", "answer": "It synced."}]}).json() == {"saved": 1}
    assert client.post("/api/p/acorn/gold", json={"posts": [{"platform": "x", "text": "Old one"}]}).status_code == 201
    assert client.post("/api/p/acorn/gold", json={"posts": []}).status_code == 422
    assert client.get("/api/p/acorn/voice/suggestion").json() is None
    assert client.post("/api/p/acorn/voice/suggestion", json={"key": "word:x", "accept": True}).status_code == 409
    assert client.post(f"/api/p/acorn/posts/{draft(con)['id']}/gold").status_code == 409


def test_commands(con, ws, capsys):
    for argv in (["questions", "acorn", "--brief", "Sync"], ["story", "acorn", "--answer", "What happened?=It synced"], ["story", "acorn"],
                 ["gold", "acorn", "--platform", "x", "--text", "Old"], ["voice", "acorn"]):
        assert cli.main(argv) == 0, capsys.readouterr().err
    assert "It synced" in ws.read("stories.md")


def test_bold_numbers_are_the_same_numbers():
    allowed = write.grounding_of("50 users and 5k notes")
    assert write.ungrounded("𝟱𝟬 users, 𝟱𝗸 notes", allowed) == []
    assert write.ungrounded("50 users", write.grounding_of("𝟱𝟬 users")) == []
    assert write.mark_gaps("𝟵𝟬 users", allowed) == "[NEED: confirm 𝟵𝟬] users"


@pytest.mark.parametrize("word", ["straße", "naïve", "नमस्ते"])
def test_words_of_any_language_stay_whole(word):
    assert word in voice._vocabulary(f"Hello {word} again")
    assert voice._opener(f"{word} acorn again") == f"{word} acorn"
