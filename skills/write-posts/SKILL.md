---
name: write-posts
description: Draft LinkedIn and X posts in a Soonfeed project's voice, from its facts only. Use when asked to write, rewrite or improve a post, a thread or post options.
---

# Write posts

## When to use

There is an idea or a brief and the person wants drafts. You write the words; Soonfeed keeps and checks them.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. In the project folder (`soonfeed projects`) read `memory/facts.md`, `memory/voice.md`, `memory/playbook.md`, `memory/platforms/` and one or two
   files in `memory/gold/`. If facts.md still has gaps, ask the person first.
2. Ask the person the questions from `soonfeed questions PROJECT --brief "Offline search"` (they may skip any). Keep their answers, in their words
   only, with `soonfeed story PROJECT --brief "Offline search" --answer "What happened?=Search now works on a train"`. `memory/stories.md` counts as fact.
   Then write the post yourself. Anything not in facts.md or stories.md becomes `[NEED: what]`.
3. Save it. A short one: `soonfeed post draft PROJECT --platform x --text "The words" --title "Offline search"`. A thread, a first comment or
   pictures: one JSON object on stdin, or in a file with `--json FILE`.

```bash
soonfeed post draft PROJECT --json - <<'POST'
{"platform": "linkedin", "title": "Offline search", "note": "Check the second line with Alex",
 "parts": [
   {"text": "Search in Acorn now works with no internet.\n\nEvery note stays on your own disk."},
   {"role": "first_comment", "text": "How it works: example.com/search", "delay_min": 1}]}
POST
```

   On X the later parts are `"role": "reply"`. A picture goes in a part as `"media": [{"asset_id": 3, "alt_text": "What it shows"}]`, with
   its number from `soonfeed files PROJECT`. `delay_min` counts from the part above. Also possible:
   `"date": "YYYY-MM-DD"` with `"time": "HH:MM"`, and `"campaign": 1`.
   To let the person choose, add `--option`: `soonfeed post draft PROJECT --json FILE --option`. With a date and a time it waits beside that day's post, without
   one it is a spare. They choose in Drafts in the app. `--idea 3` on the LinkedIn and the X version shows the two as one story.
4. Read `findings` in the answer, or run `soonfeed post check PROJECT 12`. Fix what is "hard"; a `[NEED: ...]` stays until the person answers.
5. Change it with the version you last read: `soonfeed post edit PROJECT 12 --version 1 --text "Better words"` changes the post itself, `--json`
   with `parts` replaces every part, `--date YYYY-MM-DD --time HH:MM` plans it, `--no-time` takes the day away. A new date or time is in
   the project's time zone, and moves the post to it. If it says the post changed somewhere else, read it again with `soonfeed post show PROJECT 12`.
6. If an engine is chosen, `soonfeed post judge PROJECT 12` gives your draft a fresh reader.
7. Stop. Tell the person which drafts are ready and ask them to look and approve in the app (`soonfeed serve`).

If the person wants the engine chosen in Settings to write instead: `soonfeed write PROJECT --brief "Offline search is now instant"`.

## Good

The first line says what it is and why it matters. One idea per post. Plain words, the person's own way of talking. A link can go
in the post or in the first comment or reply: the evidence on reach is mixed. Lengths fit the platform.

## Never

- Never post. Never approve. Never invent a number, a story, a quote or a user.
- No hype words, no walls of hashtags, no dashes as punctuation.
