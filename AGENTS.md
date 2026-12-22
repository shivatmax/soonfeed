# Working on Soonfeed

Soonfeed: see your feed before it happens. A local app to research, write, preview and plan LinkedIn and X posts. Python (FastAPI,
SQLite) serves a React + TypeScript app. Read `docs/DESIGN.md` before touching any screen.

## Promises that every change keeps

1. **Nothing is posted, liked, followed or commented on by the app**, and it never drives or scrapes LinkedIn or X pages. Both
   sites forbid it. Going live is a person's step (their own scheduler, a copy button, a pasted link).
2. **Nothing about any person, company or product is in this repository.** Examples use Acorn, Alex and example.com. Everything
   personal lives in the project folder (`soonfeed/workspace.py`).
3. **A person approves every post.** Any edit to words or media undoes approval.
4. **Say what is true.** "Planned" is not "scheduled". Facts come from the project's `memory/facts.md`; gaps are `[NEED: ...]`.
   Previews never invent likes, views or followers. Where a platform's rule isn't published, say "approximate".
5. **Works without an account or key.** AI and paid services are optional and chosen by the person. Secrets never enter the
   repository, the project folder, logs or error messages.
6. **No data loss.** Changes are one transaction; failed ones leave things as they were; delete means hide.

## Where things are

- `soonfeed/posts.py` the rules for posts and campaigns. `db.py` tables. `workspace.py` projects. `lint.py`, `xcount.py` checks.
- `soonfeed/routes/*.py` each defines `router` (prefix `/api/p/{slug}/...`); `soonfeed/commands/*.py` each defines `add(sub)`;
  `soonfeed/pipeline/*.py` each registers background work with `jobs.job`. All three folders load by themselves: add a file, not an import.
- `web/src/ui` shared controls, `web/src/lib/data.ts` reads and changes, `web/src/lib/jobs.ts` background work,
  `web/src/previews` platform look-alikes, `web/src/screens/<name>/index.tsx` one folder per screen (its CSS beside it).
- `starter/` what a new project begins with. `skills/` instructions for AI agents that use the app.

## How to work

- Tests first for rules: write the failing test, then the code. `uv run pytest -q tests/test_x.py`; in `web/`: `npx vitest run src/...`,
  `npx tsc --noEmit`. Tests never use the network, a real AI, or the real home folder (`conftest.py` gives each its own).
- Plain CSS with the tokens in `web/src/styles/tokens.css`. No new colours, no inline hex outside `previews/`. Class names start with
  the screen's name (`cal-`, `write-`, `then-`...), because CSS is global.
- Every control has a name, works by keyboard, is at least 44 px on touch, and has loading, empty and failed states. Dragging always
  has a menu way too. 375 px wide without sideways scroll. Respect reduced motion.
- UI words: short, plain, sentence case. No dashes as punctuation, no exclamation marks, no "AI magic".
- New dependencies need a reason and an MIT, BSD, Apache-2.0, ISC or OFL licence. Never copy code from AGPL projects.
- Commits: plain English, no AI attribution lines.
