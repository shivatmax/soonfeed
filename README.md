<div align="center">

<img src="web/public/icon.svg" width="76" alt="">

# Soonfeed

**See your feed before it happens.**

A free, open-source **AI social media planner for LinkedIn and X (Twitter)** that runs on your own computer.<br>
Research, write, preview, plan a launch, then slide through time and see both feeds as they will be.

[![CI](https://github.com/shivatmax/soonfeed/actions/workflows/ci.yml/badge.svg)](https://github.com/shivatmax/soonfeed/actions/workflows/ci.yml)
![Licence: MIT](https://img.shields.io/badge/licence-MIT-1b1238)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-2563c4)
![Runs on your computer](https://img.shields.io/badge/runs-on%20your%20computer-2563c4)
![No account](https://img.shields.io/badge/account-not%20needed-2563c4)

[Quick start](#quick-start) · [What it does](#what-it-does) · [Use it with AI agents](#use-it-with-claude-code-codex-or-cursor) · [Questions](#questions) · [Contributing](CONTRIBUTING.md)

<img src="docs/media/then.gif" width="880" alt="Sliding through the days in Soonfeed while the sky drifts from day to night and the LinkedIn and X feeds fill with planned posts">

</div>

## Why

Most schedulers show you a grid of boxes. Soonfeed shows you **the feed itself, at any moment you choose**: what is out by Thursday at
18:00, what sits on top, and what a reader scrolls past first. You catch the two posts that say the same thing, the launch with a hole
in the middle, and the thread that reads badly on a phone, before anyone else does.

The app itself stays quiet: white cards, plain words, one main button per screen. Behind them a soft sky follows the time of day, and
drifts from morning to night as you slide through your feed.

## What it does

| | |
|---|---|
| **Your future feed** | Slide to any day and hour and see LinkedIn and X as they will be then, on a phone or in a computer's browser, with each site's look, cut-offs and character counts. |
| **Today** | What needs you, the most urgent first, what goes out in the next two days, and whose comments to answer. For a missed post it offers the next free time. |
| **Share** | Save the coming days of both feeds as one page and send it to someone, without your notes or unapproved drafts. |
| **Calendar** | Drag posts across the hours of the week. Month and list views too, and an alarm file for your own calendar. |
| **Drafts** | Every coming day with its post, its video or pictures playing right there, and the other options for that day. Swap one in, give a spare draft a day, approve when it is right. |
| **Campaigns** | A launch as one line of posts. Shift them all, swap two, or start from a template such as a two-week launch. |
| **AI writing, on your terms** | Three options per idea, each with its reason. Uses your Claude Code or Codex plan, Ollama, LM Studio or any OpenAI-compatible service. Or write everything yourself. |
| **Sounds like you** | It asks a few short questions first, so a post starts from what really happened. Paste past posts to teach it your voice, and it offers a rule when you keep making the same edit. |
| **Only true claims** | Drafts may use only your `facts.md` and your own answers. A missing fact becomes `[NEED: ...]`, and a post with a gap can't be approved. |
| **Checks** | Flags AI-sounding phrases, wrong lengths, missing alt text, words you never use, what you already said, and videos a site may refuse. |
| **Research** | What's new on your topics from Hacker News, GitHub, Reddit and RSS feeds, each with its source. |
| **Pictures and video** | Quote, number, checklist and before-and-after cards, carousels as PDF, and short videos that zoom to the action with captions that follow the voice. It can record a web app running on your computer. All of it is made there. |
| **Learns from results** | Type or import your numbers. It compares posts at the same age, says when it can't tell yet, rewrites your playbook, and shows what posts like the planned one got before. |

<div align="center">

<img src="docs/media/today.png" width="49%" alt="Today: the posts that need you, then what goes out in the next two days">
<img src="docs/media/calendar.png" width="49%" alt="Calendar: a week of posts by day and part of the day">
<img src="docs/media/write.png" width="49%" alt="Write: the words on the left, the post on a LinkedIn phone screen on the right">
<img src="docs/media/campaign.png" width="49%" alt="Campaign: a launch as a list of posts in order, with a preview of the chosen one">

**On your phone's screen size, your tablet's and your laptop's, light or dark**

<img src="docs/media/phones.png" width="90%" alt="Four phone screens: Today, Calendar, the future feed and Write">

</div>

## Quick start

You need [uv](https://docs.astral.sh/uv/) and [Node.js](https://nodejs.org) 22.22.2 or newer.

```bash
git clone https://github.com/shivatmax/soonfeed.git
cd soonfeed
(cd web && npm ci && npm run build)
uv run soonfeed demo --tz Europe/London
uv run soonfeed serve
```

Open <http://127.0.0.1:8790>. The demo is a made-up notes app, ready to look around in. Start your own with the name and one sentence:

```bash
uv run soonfeed new "My app" --tz Europe/London --about "What it is, in one sentence"
```

To have the `soonfeed` command in every folder, install it from the clone once the web app is built:

```bash
uv tool install .
soonfeed serve
```

If your terminal does not find it, run `uv tool update-shell` and open a new one. After an update, build the web app again and run
`uv tool install --reinstall .`

Cards and videos need Chrome, Chromium or Edge on your computer, and videos also need [ffmpeg](https://ffmpeg.org). Everything else works without them.

## How a post goes out

1. **Idea.** Note a moment, or ask for ideas from your facts and research.
2. **Draft.** Write it, or pick one of the options for the day.
3. **Approve.** Only a person can. Any later edit takes the approval back.
4. **Hand over.** One button copies your words and opens LinkedIn's or X's own composer. On a Mac, a second copies the pictures or video,
   ready to paste. You press post, or use their free scheduler.
5. **Learn.** Paste the link, add the numbers later, and the next drafts get better.

**Soonfeed never posts, likes, follows or comments, and never reads LinkedIn or X pages.** That keeps your account safe and the last word yours.

## Your work stays yours

Each project is a plain folder outside the app, `~/Soonfeed/<project>/`: Markdown memory you can edit in anything, your files, and one
SQLite database. Set `SOONFEED_HOME` to keep it elsewhere. No account, no tracking, no cloud. The app talks to the internet only when you
ask it to research, or when you choose an online AI. Keys are read from your environment or the macOS Keychain, never written to a file.

## Use it with Claude Code, Codex or Cursor

Eight ready-made skills teach your agent the whole flow: research, write, plan, make pictures and video, review, and learn from results.
Install the command as above, then give your agent the skills:

```bash
soonfeed skills install --for claude   # or codex, cursor
```

Then ask: *"Plan a two-week launch for my app in Soonfeed, and leave every post for me to approve."*

Your agent writes the words itself, so no writing engine has to be set. It reads and saves posts as JSON (`soonfeed post --help`,
`soonfeed campaign --help`). It can't approve a post, hand it over or mark it as published: no command does.

## Questions

**Is it a free alternative to Buffer, Hootsuite or Typefully?** For planning, writing and previewing LinkedIn and X posts, it can be. It
does not publish for you, and it has no team accounts.

**Why doesn't it post by itself?** Posting by API needs developer access that costs money or approval, and driving the sites with a robot
breaks their rules. Their own schedulers are free, so Soonfeed gets everything ready for them.

**Which AI does it use?** The one you choose: Claude Code, Codex, a local model through Ollama or LM Studio, or any OpenAI-compatible service. None is fine too.

**Does it work on Windows and Linux?** It is built and tested on macOS, and its tests also run on Linux. Windows is untested.

**Instagram, Threads, Bluesky?** Not yet. Tell us in [an issue](https://github.com/shivatmax/soonfeed/issues) which one you need first.

## How it is built

Python (FastAPI, SQLite) serves a React and TypeScript app. [AGENTS.md](AGENTS.md) maps the code, [docs/DESIGN.md](docs/DESIGN.md)
explains the look, and [CONTRIBUTING.md](CONTRIBUTING.md) gets you started.

## Licence

[MIT](LICENSE). Work by others that it includes is listed in [NOTICE](NOTICE). LinkedIn and X are trademarks of their owners; Soonfeed is not connected to them.
