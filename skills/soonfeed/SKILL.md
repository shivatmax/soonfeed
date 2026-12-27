---
name: soonfeed
description: How to run Soonfeed, a local app that researches, writes, previews and plans LinkedIn and X posts. Use it first when a task mentions Soonfeed, a content calendar or planning social posts.
---

# Soonfeed

## When to use

Any work inside a Soonfeed project. Read this, then the skill for the job: research-topics, write-posts, plan-campaign,
make-visuals, make-video, review-post, learn-from-results.

## Run it

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

- `soonfeed projects` lists projects and their folders. `soonfeed new "Acorn" --tz Europe/London --about "A notes app"` starts one.
- `soonfeed post list PROJECT` and `soonfeed post show PROJECT 12` read posts. `soonfeed post draft PROJECT --platform x --text "..."` saves your own words.
  With `--option` they are saved as an option the person can choose in Drafts; `soonfeed post list PROJECT --state idea` lists those.
- `soonfeed week PROJECT --json` is the next seven days: what needs the person, numbers and comments due, free days, each with the next command.
- `soonfeed post next-slot PROJECT 12` shows the next free time; `--version 2` moves the post there. Moving never approves.
- `soonfeed share PROJECT --out feed.html` makes one page of the planned feeds to send to someone (`--drafts` only if the person asks).
- `soonfeed campaign list PROJECT` lists campaigns. `soonfeed files PROJECT` lists pictures and videos.
- `soonfeed handover PROJECT 12` puts the post's files on this Mac's clipboard so the person can paste them in the composer; `--reveal` shows them
  in Finder instead. It replaces what they had copied, so run it only when they ask.
- `soonfeed serve` opens the app at http://127.0.0.1:8790 and keeps running. It is for the person, to look and approve.
- `soonfeed demo` makes a made-up project to look around in.
- `soonfeed --help` shows everything; add `--help` after a command for its options.

Every command prints JSON. A mistake prints what is wrong and exits with an error. PROJECT is the folder name from `soonfeed projects`.

You write the words yourself: no other AI has to be set up. Only `write`, `ideas --suggest`, `video plan`, and `learn` without
`--table`, use the writing engine the person chose in Settings. `soonfeed engine status` shows it.

## A project folder

It is in `~/Soonfeed/PROJECT` (or `$SOONFEED_HOME`):

- `project.json`: name, time zone, colour, profiles, words never to use.
- `memory/facts.md`: the only facts a post or picture may claim. A new project has gaps here. Ask the person, then write down their answers.
- `memory/stories.md`: what happened, in the person's own words. It counts as facts, so only their answers go in (`soonfeed story --help`). It appears with the first answer.
- `memory/voice.md`, `memory/audience.md`, `memory/playbook.md`, `memory/rubric.md`, `memory/platforms/`, `memory/gold/`.
- `files/`: pictures, videos, PDFs; `files/audio/` for sounds. `data.db`: posts, ideas, research, numbers. Never edit the database by hand.

## The promises

1. Nothing is posted, liked, followed or commented on. Going live is the person's step.
2. A person approves every post. Editing words or media removes the approval.
3. Say what is true. A missing fact is written `[NEED: what]`, never filled in.
4. Keys and passwords never go into a file, a command line, a log or a message.

## Never

- Never post, and never drive, scrape or automate LinkedIn or X in a browser. Both sites forbid it.
- Never invent numbers, quotes, customers, results or screenshots.
- Never approve a post, hand it over or mark it as published. No command does it: stop and ask the person to do it in the app.
