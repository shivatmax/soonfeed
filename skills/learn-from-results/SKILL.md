---
name: learn-from-results
description: Record how published posts did and update the project's playbook from real numbers. Use when the person shares impressions or reactions, exports analytics, or asks what has been working.
---

# Learn from results

## When to use

A post has been out for a day or more.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. `soonfeed numbers due PROJECT` lists posts that are missing numbers. Ask the person for them.
2. Type a reading: `soonfeed numbers add PROJECT 12 impressions=1200 reactions=30 comments=4`.
3. From a file they exported themselves: `soonfeed numbers import PROJECT export.xlsx` previews; add `--apply` once they agree.
4. `soonfeed learn PROJECT --table` prints the computed numbers, only from readings at a like age (day 7, day 3, or two weeks on). `compared`
   says `higher` or `lower` only for a clear gap with 5 posts a side. Use them to update `memory/playbook.md` in the project folder yourself: keep its
   headings, and give each rule its evidence and how many posts it rests on. Or let the engine chosen in Settings do it: `soonfeed learn PROJECT`.
5. Report what to repeat, what to drop and one thing to try, each with how many posts it rests on.
6. `soonfeed numbers range PROJECT 12` says what posts like a planned one got before. For comments, `soonfeed numbers reply PROJECT 12 --comment "..."`
   drafts an answer from the facts. The person posts it.

## Good

Fewer than five posts means "tentative", and "can't tell yet" is an answer. Say a range as past results, never as a promise. Compare a post with the project's own median, not with other people.

## Never

- Never guess or round up a number. Never read the person's analytics pages for them in a browser.
