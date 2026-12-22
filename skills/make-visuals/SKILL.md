---
name: make-visuals
description: Make cards, carousels and pictures for posts with Soonfeed, in the project's colour and name. Use when a post needs an image, a quote card, a number card, a checklist, a before and after, a screenshot in a frame or a PDF carousel.
---

# Make visuals

## When to use

A post would be clearer with something to look at.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. `soonfeed files PROJECT` lists pictures and videos with their numbers. Real screenshots beat anything drawn;
   the person adds theirs in the app's Library.
2. Draw a card. Sizes: 1x1, 4x5, 16x9, 9x16 (repeat `--size`). Themes: light, dark, color.
   - `soonfeed card PROJECT quote --set quote="..." --set who="Alex" --size 4x5`
   - `soonfeed card PROJECT number --set number=90 --set label="days of history" --set source="Acorn docs, example.com"`
   - `soonfeed card PROJECT checklist --set title="What it does" --set item="One" --set item="Two"`
   - `soonfeed card PROJECT screenshot --set title="Your notes are files" --set image_id=1`
   - `soonfeed card PROJECT before_after --set before_id=1 --set after_id=2 --set title="Search"`
   - `soonfeed card PROJECT carousel --set title="How it works" --set "page=Save | Words go into an index." --set end="Try it"`
3. Open the files it prints and look at them.
4. An AI picture, only when asked. Free way: `soonfeed picture PROJECT prompt "a desk at dawn"`, the person makes it in their own image app,
   then `soonfeed picture PROJECT add result.png --prompt "the prompt used"`. Paid way: `soonfeed picture PROJECT make "the prompt"` shows the
   estimate only; add `--yes` after the person agrees to the cost. `soonfeed picture PROJECT status` shows the service, the cap and what was spent.
5. Put it on a post with what it shows, for people who can't see it: `soonfeed post edit PROJECT 12 --version 1 --media "3=The search window"`.
   That sets the pictures of the post itself.

## Good

One message per card, few words, readable on a phone. If it says there is too much text, cut words; do not drop the size.

## Never

- Never put an invented number, quote or screen on a card. A number card needs its source.
- Never make a fake product screenshot with AI, or pictures of real people.
- Never pass a key on the command line. The person sets an environment variable or the Keychain.
