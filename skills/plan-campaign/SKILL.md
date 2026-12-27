---
name: plan-campaign
description: Plan a series of posts around a launch or a theme in Soonfeed, with dates and a reason for each. Use when asked for a campaign, a content calendar, a launch plan or "what should go out this week".
---

# Plan a campaign

## When to use

More than one post has to fit together over days.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. Ask what the campaign is for, its main day, and how often the person can post. In the project folder (`soonfeed projects`) read
   `memory/facts.md`, `memory/voice.md` and `memory/playbook.md`. If facts.md still has gaps, ask, and write the answers there.
2. `soonfeed campaign list PROJECT`, `soonfeed post list PROJECT` and `soonfeed ideas PROJECT` show what is already there.
3. `soonfeed campaign templates PROJECT` shows ready shapes: days counted from a main day, times, and what each post is for.
4. Show the person the plan as a table before making anything: day, time, platform, what it says, what it needs (a picture, a fact, a quote).
5. When they agree, start it. All of its posts are drafts with gaps:
   `soonfeed campaign new PROJECT "Acorn 1.0" --template launch-two-weeks --date YYYY-MM-DD`. For their own times add `--time linkedin=08:30`.
   With no template that fits: `soonfeed campaign new PROJECT "Acorn 1.0"`, then `soonfeed post draft PROJECT --json FILE` for each post, with its
   `date`, `time` and `campaign`.
6. Each post in the answer has an `id`, a `version`, a `note` that says what it is for, and `parts`. Write the words, then save every part:

```bash
soonfeed post edit PROJECT 12 --version 2 --json - <<'POST'
{"parts": [
   {"text": "Acorn 1.0 is out today.\n\nIt is a notes app that keeps every note as a plain file."},
   {"role": "first_comment", "text": "Try it here: example.com/acorn", "delay_min": 1}]}
POST
```

   A fact you don't have stays `[NEED: what]`. To move a post: `soonfeed post edit PROJECT 12 --version 3 --date YYYY-MM-DD`.
   A second choice for a day: `soonfeed post draft PROJECT --json FILE --option` with that `date` and a `time`. The person picks one in Drafts.
   Dates and times are in the project's time zone; a post planned in another zone moves to it.
7. `soonfeed post list PROJECT --campaign 1` shows the whole plan. `ready` is false while something blocks a post; `soonfeed post check PROJECT 12` says what.
8. Stop. Give the person the table with the gaps left, and ask them to look and approve each post in the app (`soonfeed serve`).
9. After they approve, `soonfeed alarms PROJECT --out soonfeed.ics` makes a calendar file of the moments that need them, and
   `soonfeed post kit PROJECT 12` shows the steps they will follow.

## Good

A clear arc (problem, what changed, proof, what next), space between posts, no two that say the same thing, and every gap named
as `[NEED: ...]`. A small plan the person will keep beats a big one they won't.

## Never

- Never approve a post for the person, hand it over or mark it as published.
- Never promise a result. Never call a timed post "scheduled": Soonfeed only plans, and a person posts.
