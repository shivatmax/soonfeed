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

1. `soonfeed files PROJECT` for pictures and clips. Footage comes only from there. No clip of the app yet, and it runs in a browser on this computer?
   Record one with `soonfeed record PROJECT steps.json` (`soonfeed record --help`, and the make-visuals skill), then use `"focus": "recorded"`.
2. `soonfeed video PROJECT example` prints a description to start from. Or `soonfeed video PROJECT plan --post 12 --out plan.json` if an engine is set.
3. Scenes: title, text, image, clip, before_after, captioned_clip, end. Fields: `text`, `sub`, `caption`, `asset_id`, `after_asset_id`, `seconds`, `say`.
   A clip or captioned_clip also takes:
   - `focus`: where to zoom, `[{"at": 2.5, "box": [0.6, 0.05, 0.3, 0.1], "click": true}]`. `at` is the second in the clip, `box` is left, top, width, height
     as parts of 1, `click` draws a ring. Or `"recorded"`, for a clip that was recorded with its steps saved beside it.
   - `from` (start at this second of the clip) and `speed` (0.5 to 4).
   For the whole video: `"sounds": true` adds quiet clicks and a soft move between scenes, `"music": "soft"` a calm low bed. Both are off unless asked.
4. `soonfeed video PROJECT check plan.json` explains anything wrong.
5. `soonfeed video PROJECT render plan.json --format 16x9 --format 9x16`. A sound: `--music bed.mp3`. A voice: `"voice": {"say": "default"}` (Mac) in the file.
   With a voice, captions show a few words at a time and mark the word being said. The timings are estimated from the recording, so listen once.
6. Read `notes` in the result and fix what they say. Open the contact sheet (the `.sheet.png` file beside the video, one frame per scene) and look at it.
7. Watch it once with the sound off, then give the person the file paths.

## Good

The first frame is the poster, so the first scene's words say why to keep watching. Zoom to the action in every screen recording. One idea per scene, at most 8 words on screen. Ends with one clear next step.

## Never

- Never fake product footage, numbers or reviews. Never use music the person has no right to use.
- Never upload or post the video.
