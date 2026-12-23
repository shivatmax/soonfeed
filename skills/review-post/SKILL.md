---
name: review-post
description: Check a Soonfeed draft before the person approves it, for truth, voice, length and missing pieces. Use when asked to review, fact check, proofread or judge a post or a set of options.
---

# Review a post

## When to use

A draft exists and is about to be approved.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. `soonfeed post list PROJECT` lists posts, `soonfeed post show PROJECT 12` prints one. Its `findings` are what the app's own checks say;
   `soonfeed post check PROJECT 12` prints only those.
2. Compare every claim with `memory/facts.md` and `memory/stories.md`. Mark what is not there. If an engine is chosen,
   `soonfeed post judge PROJECT 12` adds a reader who did not write it.
3. Judge against `memory/rubric.md` and `memory/voice.md`: first line, one idea, plain words, one next step, alt text on pictures.
4. Say what is wrong, quote it, and offer the fix. Apply it only if asked: `soonfeed post edit PROJECT 12 --version 3 --text "The better words"`,
   with the version you just read. For replies and comments send all `parts` back with `--json FILE`.
5. Ask the person to approve it in the app (`soonfeed serve`).

## Good

Short findings, the worst first: untrue, then unclear, then style. "Nothing to change" is a fine answer.

## Never

- Never approve for the person: no command does. Tell them if your change took an approval back. Never add a fact to make a post stronger. Never post it.
