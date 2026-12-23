"""Anti-slop lint for social drafts.

Regex half of the gate (the LLM judge is the other half). Rules merged from blader/humanizer,
conorbronsdon/avoid-ai-writing, sergebulaev/x-skills scrub-rules, coreyhaines31/marketingskills ai-tells and
Wikipedia "Signs of AI writing" (all MIT or CC BY-SA; ideas only, patterns rewritten).

severity: "hard" = rewrite before review; "soft" = flag, judge decides.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from .xcount import x_count

PLATFORMS = ("linkedin", "x", "instagram", "thread")


@dataclass
class Finding:
    rule: str
    severity: str  # hard | soft
    message: str
    quote: str = ""
    line: int = 0


@dataclass
class LintResult:
    findings: list[Finding] = field(default_factory=list)

    @property
    def hard(self) -> list[Finding]:
        return [f for f in self.findings if f.severity == "hard"]

    @property
    def ok(self) -> bool:
        return not self.hard

    def as_dict(self) -> dict:
        return {"ok": self.ok, "findings": [f.__dict__ for f in self.findings]}


def _w(words: str) -> re.Pattern:
    """Word list -> case-insensitive word-boundary regex. '|' separated, allows simple inflection."""
    alts = [w.strip() for w in words.split("|") if w.strip()]
    return re.compile(r"(?i)\b(?:" + "|".join(alts) + r")\b")


HARD_WORDS = _w(
    r"delv(?:e|es|ed|ing)|tapestr(?:y|ies)|realms?|embark(?:s|ed|ing)?|beacons?|paradigms?|multifaceted|synerg(?:y|ies)"
    r"|myriad|plethora|meticulous(?:ly)?|testament to|game[- ]chang(?:er|ers|ing)|watershed moment|hits? different(?:ly)?"
    r"|deep[- ]dive|at the end of the day|needle[- ]mover|supercharg(?:e|es|ed|ing)|turbocharg(?:e|es|ed|ing)"
    r"|unlock(?:s|ing)? the (?:full )?power|unleash(?:es|ing)? the (?:full )?power|take (?:it|this|things) to the next level"
    r"|say goodbye to|the future of [\w ]{1,30} is here"
)

CLUSTER_WORDS = _w(
    r"seamless(?:ly)?|robust|comprehensive|leverag(?:e|es|ed|ing)|utiliz(?:e|es|ed|ing)|harness(?:es|ed|ing)?"
    r"|navigat(?:e|es|ed|ing)|foster(?:s|ed|ing)?|elevat(?:e|es|ed|ing)|streamlin(?:e|es|ed|ing)|empower(?:s|ed|ing)?"
    r"|cutting[- ]edge|innovative|pivotal|crucial(?:ly)?|vital|landscape|ecosystem|journey|nuanced|insights?"
    r"|significant(?:ly)?|notably|particularly|fundamentally|essentially|ultimately|quietly|genuinely|truly"
)

PHRASES: list[tuple[str, str, re.Pattern]] = [
    # (rule, severity, pattern)
    ("not-x-but-y", "soft", re.compile(r"(?i)\b(?:it'?s|this is|that'?s|isn'?t)\s+not\s+(?:just\s+|about\s+)?[^,.;\n]{1,40}[,;]\s*(?:it'?s|but)\b")),
    ("not-x-but-y", "soft", re.compile(r"(?i)\bnot (?:just|only) [^,.;\n]{1,40}[,;]? but (?:also )?")),
    ("negation-list", "hard", re.compile(r"(?i)\bno \w+[,.] no \w+[,.] (?:just|only) \w+")),
    ("reveal-bridge", "hard", re.compile(r"(?i)(?:^|[.!?]\s+|\n)(?:the result\?|the catch\?|the kicker:|plot twist:|here'?s the thing|the best part[:?]|one word:|here'?s (?:what|how|why)\b[^.\n]{0,40}:)")),
    ("sink-in-closer", "hard", re.compile(r"(?i)\b(?:read that again|let that sink in|that'?s the real (?:win|story)|full stop\.)")),
    ("staccato", "soft", re.compile(r"(?m)^\s*(\w+)\. (\w+)\. (\w+)\.\s*$")),
    ("trailing-ing", "soft", re.compile(r"(?i),\s+(?:ensuring|enabling|allowing|making it|helping|highlighting|underscoring|showcasing)\b")),
    ("staged-candor", "hard", re.compile(r"(?im)^\s*(?:honestly\?|look,|let'?s be honest|real talk|let me be clear|here'?s what nobody tells you|i'?ll be honest)")),
    ("straw-man", "soft", re.compile(r"(?i)\b(?:i'?m not saying|don'?t get me wrong|some might say|you might think)\b")),
    ("self-narration", "hard", re.compile(r"(?i)\b(?:here'?s why this matters|the takeaway is simple|this is where it gets interesting|in this (?:thread|post),? (?:we'?ll|i'?ll) (?:explore|cover|break down))")),
    ("invented-crowd", "soft", re.compile(r"(?i)\b(?:while everyone else|most (?:founders|people|devs|developers) won'?t|what most people miss|nobody talks about|the insight everyone'?s missing)")),
    ("tradeoff-free", "hard", re.compile(r"(?i)\bwithout (?:sacrificing|compromising)\b")),
    ("speculative-opener", "hard", re.compile(r"(?i)\b(?:imagine a world where|in today'?s fast[- ]paced world|in an era (?:of|where)|whether you'?re an? [\w ]{1,25} or an? )")),
    ("copula-avoidance", "soft", re.compile(r"(?i)\b(?:serves as|stands as|boasts)\b")),
    ("significance", "hard", re.compile(r"(?i)\b(?:pivotal moment|marks? a (?:new|major|significant)|stands as a testament|diverse array|in the heart of|the future looks bright)")),
    ("vague-authority", "hard", re.compile(r"(?i)\b(?:experts (?:agree|say)|studies show|research shows|trusted by (?:industry )?leaders|industry reports)\b")),
    ("hedge-stack", "soft", re.compile(r"(?i)\b(?:could potentially|may eventually|might arguably|could possibly)\b")),
    ("chatbot-residue", "hard", re.compile(r"(?i)(?:\bi hope this helps\b|^certainly!|great question!|\blet me know if\b|as of my last update|\[your name\]|oaicite|contentreference|turn0search|utm_source=chatgpt)")),
    ("engagement-bait", "hard", re.compile(r"(?i)(?:^|\n)\s*(?:thoughts\?|agree\?|what do you think\?)\s*$|\bcomment (?:yes|\"?[A-Z]{3,}\"?) (?:below|to get)|\bsave this for later\b|\bthank me later\b|\brt if\b|\brepost to win\b")),
    ("label-opener", "soft", re.compile(r"(?im)^\s*(?:unpopular opinion|hot take|fun fact|pro tip|psa)\s*:")),
    ("launch-intro", "hard", re.compile(r"(?i)\b(?:meet [\w ]{1,25}, your new|say hello to|enter [A-Z]\w+\.|think [\w ]{1,20} meets [\w ]{1,20})")),
    ("announce-humble", "hard", re.compile(r"(?i)\bi'?m (?:so )?(?:humbled|thrilled|excited) to (?:announce|share)\b")),
    ("lingering", "soft", re.compile(r"(?i)\b(?:the line i keep coming back to|i can'?t stop thinking about)\b")),
    ("empty-announcement", "soft", re.compile(r"(?i)\b(?:(?:big|huge|exciting|great) (?:news|announcement|things?|update)s? (?:is |are )?(?:coming|soon|on the way)|something (?:big|new|exciting) is (?:coming|on the way|cooking)|stay tuned|watch this space)\b")),
    ("placeholder", "hard", re.compile(r"\[(?:NEED|TODO|TBD|INSERT)[^\]]*\]|\{\{[^}]+\}\}")),
]

WORDS = {"placeholder": "Fill in the gap", "empty-announcement": "Nothing is announced yet, so say what it is"}  # where the rule's own name would not tell the person what to do

DASH = re.compile(r"—|–| -- ")
EMOJI_BULLET = re.compile(r"(?m)^\s*[\U0001F300-\U0001FAFF☀-➿]\s")
HASHTAG = re.compile(r"(?<![\w&])#([A-Za-z][\w]*)")
URL = re.compile(r"https?://\S+|\b[\w-]+\.(?:com|io|ai|dev|app|org|net)(?:/\S*)?", re.IGNORECASE)
# an opening made only of these, and of small words, names nothing a reader can picture
VAGUE = {
    "excited", "thrilled", "happy", "proud", "glad", "news", "update", "updates", "announcement", "announce", "announcing", "share",
    "sharing", "something", "things", "thing", "new", "big", "exciting", "huge", "great", "amazing", "journey", "work", "worked", "working",
    "hard", "time", "team", "finally", "today", "week", "lately", "busy", "soon", "coming", "stuff"}
SMALL = {
    "i", "i'm", "im", "i've", "ive", "we", "we're", "we've", "our", "my", "the", "a", "an", "to", "is", "are", "am", "be", "been", "have",
    "has", "had", "some", "this", "that", "it", "its", "it's", "with", "for", "on", "of", "and", "so", "very", "really", "just", "now",
    "here", "about"}
ZERO_WIDTH = re.compile(r"[\u200b-\u200f\u2060\ufeff]")  # removed only for checking, never from the post

LIMITS = {
    # platform: (max chars, hashtag cap, links allowed in body)
    "linkedin": (3000, 2, False),
    "x": (280, 1, False),
    "thread": (280, 1, False),   # per post; split on lines of '---'
    "instagram": (2200, 5, False),
}


def _line_of(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def normalize(text: str) -> str:
    text = ZERO_WIDTH.sub("", text)
    return unicodedata.normalize("NFKC", text)


def split_thread(text: str) -> list[str]:
    parts = re.split(r"(?m)^\s*---\s*$", text)
    return [p.strip() for p in parts if p.strip()]


def lint(text: str, platform: str = "linkedin", *, allow_dashes: bool = False,
         banned_names: tuple[str, ...] = ()) -> LintResult:
    if platform not in PLATFORMS:
        raise ValueError(f"platform must be one of {PLATFORMS}")
    raw, text = text, normalize(text)  # words are checked on cleaned text, length on what is really posted
    res = LintResult()
    add = res.findings.append

    for name in banned_names:
        for m in re.finditer(rf"(?i)\b{re.escape(name)}\b", text):
            add(Finding("banned-name", "hard", f"banned name {name!r}", m.group(0), _line_of(text, m.start())))

    for m in HARD_WORDS.finditer(text):
        add(Finding("ai-word", "hard", "AI-tell word/phrase", m.group(0), _line_of(text, m.start())))

    for rule, sev, pat in PHRASES:
        for m in pat.finditer(text):
            add(Finding(rule, sev, WORDS.get(rule, rule.replace("-", " ")), m.group(0).strip(), _line_of(text, m.start())))

    opening = re.split(r"(?<=[.!?])\s|\n", text.strip(), maxsplit=1)[0]
    said = re.findall(r"[\w']+", opening.lower().replace("’", "'"))
    if VAGUE.intersection(said) and not set(said) - VAGUE - SMALL and not any(f.rule == "empty-announcement" for f in res.findings):
        add(Finding("vague-opening", "soft", "The first line names nothing yet, so try a thing, a number or a moment", opening, 1))

    # cluster words: 2+ in one paragraph (3+ in a short post) -> hard
    for para in re.split(r"\n\s*\n", text):
        hits = [m.group(0) for m in CLUSTER_WORDS.finditer(para)]
        if len(hits) >= 2:
            add(Finding("word-cluster", "hard", f"{len(hits)} buzzwords in one paragraph", ", ".join(hits),
                        _line_of(text, text.find(para))))
        elif len(hits) == 1:
            add(Finding("buzzword", "soft", "buzzword", hits[0], _line_of(text, text.find(para))))

    if not allow_dashes:
        for m in DASH.finditer(text):
            add(Finding("dash", "hard", "em/en dash (rewrite the sentence)", m.group(0), _line_of(text, m.start())))

    for m in EMOJI_BULLET.finditer(text):
        add(Finding("emoji-bullet", "soft", "emoji used as a bullet", m.group(0).strip(), _line_of(text, m.start())))

    # broetry: >80% single-sentence paragraphs in a post with 8+ paragraphs
    paras = [p for p in re.split(r"\n\s*\n|\n", text) if p.strip()]
    if len(paras) >= 8:
        singles = sum(1 for p in paras if len(re.findall(r"[.!?](?:\s|$)", p.strip())) <= 1)
        if singles / len(paras) > 0.8:
            add(Finding("broetry", "soft", "almost every line is one sentence"))

    max_chars, tag_cap, links_ok = LIMITS[platform]
    units = split_thread(text) if platform == "thread" else [text]
    if platform == "thread" and not 2 <= len(units) <= 12:
        add(Finding("thread-length", "soft", f"thread has {len(units)} posts (aim 3-9; split with ---)"))
    for i, unit in enumerate(split_thread(raw) if platform == "thread" else [raw], 1):
        n = x_count(unit) if platform in ("x", "thread") else len(unit)
        if n > max_chars:
            where = f"post {i}: " if platform == "thread" else ""
            add(Finding("too-long", "hard", f"{where}{n} chars > {max_chars}"))
    tags = HASHTAG.findall(text)
    if len(tags) > tag_cap:
        add(Finding("hashtags", "hard", f"{len(tags)} hashtags > {tag_cap} for {platform}", " ".join("#" + t for t in tags)))
    first_unit = units[0] if units else text
    if not links_ok:
        for m in URL.finditer(first_unit):
            add(Finding("link-in-body", "soft",
                        "link in the post body: the evidence on reach is mixed, the first comment or a reply works too", m.group(0)))
    if platform == "linkedin":
        first_line = text.strip().splitlines()[0] if text.strip() else ""
        if first_line.rstrip().endswith("?"):
            add(Finding("question-hook", "soft", "LinkedIn first line is a question", first_line))
    return res


def format_result(res: LintResult) -> str:
    if not res.findings:
        return "clean"
    out = []
    for f in sorted(res.findings, key=lambda f: (f.severity != "hard", f.line)):
        q = f" “{f.quote}”" if f.quote else ""
        out.append(f"[{f.severity}] L{f.line} {f.rule}: {f.message}{q}")
    out.append("PASS (soft only)" if res.ok else f"FAIL ({len(res.hard)} hard)")
    return "\n".join(out)
