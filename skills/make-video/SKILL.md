---
name: make-video
description: Make a short captioned video from a post with Soonfeed, in 16:9, 1:1 and 9:16. Use when asked for a video, a reel, a clip or a launch teaser from a project's posts and library.
---

# Make a video

## When to use

An idea is easier to see than to read. Keep it 12 to 30 seconds.

If `soonfeed` is not found, put `uv run --directory CLONE soonfeed` in its place: CLONE is the folder Soonfeed was cloned into (ask the person if
you can't tell). That runs inside the clone, so give every file its full path.

## Steps

1. `soonfeed files PROJECT` for pictures and clips. Footage comes only from there.
2. `soonfeed video PROJECT example` prints a description to start from. Or `soonfeed video PROJECT plan --post 12 --out plan.json` if an engine is set.
3. Scenes: title, text, image, clip, before_after, captioned_clip, end. Fields: `text`, `sub`, `caption`, `asset_id`, `after_asset_id`, `seconds`, `say`.
4. `soonfeed video PROJECT check plan.json` explains anything wrong.
5. `soonfeed video PROJECT render plan.json --format 16x9 --format 9x16`. A sound: `--music bed.mp3`. A voice: `"voice": {"say": "default"}` (Mac) in the file.
6. Watch it once with the sound off, then give the person the file paths.

## Good

The first line appears at once and says why to keep watching. One idea per scene, at most 8 words on screen. Ends with one clear next step.

## Never

- Never fake product footage, numbers or reviews. Never use music the person has no right to use.
- Never upload or post the video.
