# DESIGN.md: Soonfeed

## Concept

**The sky is the interface. Every hour has a colour, and every post wears the sky of the minute it goes out.**

Soonfeed shows your feed before it happens, so the screen is a sky you can move through. The top of every screen is a flat, cut-paper
sky: rings of colour round a sun or moon, two hills, and the ground you work on. At 08:45 it is coral, at noon blue and green, at 18:30
purple with a red sunset. You learn the colours without being told: a purple stripe is evening, wherever you see it.

Three rules keep a very colourful app easy to read:
1. **Colour is place and time, never a button.** The only button colour is sun yellow, and it means "your turn". One per screen.
2. **Strong colour is a whole filled shape** (sky, stripe, stamp). Words sit on plain paper or on one flat colour with a fixed text colour.
3. **The sky shrinks as the work gets closer.** Tall on Today and Then, short on Calendar, Campaigns, Ideas, Library, thin on Write and Settings.

Soonfeed belongs to no product: the open project shows only as its name and one colour dot.

---

## Tokens

All sky maths is in `web/src/lib/sky.ts` (hour keyframes mixed in OKLab). It writes the changing colours to `:root`; fixed ones are in
`web/src/styles/tokens.css`. No other file has a hex value, except platform previews and marks.

### Fixed colours
| Token | Light | Dark | Use |
|---|---|---|---|
| `--ink` | `#1B1238` | `#FFF8EC` | text, small dark buttons, chosen tab |
| `--ink-2` | `#4F4272` | `#C9BDE6` | second text |
| `--edge` | `#7A6C9C` | `#8F80B8` | outline of anything you press or type in (3:1) |
| `--rule` | ink at 15% | paper at 18% | dividers, decoration only |
| `--tint` | ink at 8% | paper at 11% | hover, quiet beds; ink text only |
| `--sun` / `--on-sun` | `#FFD42E` / `#1B1238` | same | your turn: main button, "Needs you", counts |
| `--sun-ledge` | `#A86A00` | `#7A4B00` | the 5px ledge under the main button |
| `--plan` / `--on-plan` | `#C9BDF6` / `#1B1238` | `#4B3F7C` / `#FFF8EC` | planned, handed over |
| `--bad` / `--bad-bg` | `#A3123A` / `#FFE1E6` | `#FF9DB4` / `#4A1530` | missed, errors, over the limit |
| `--warn` | `#7A4300` | `#FFC94A` | gentle warnings, always with an icon |
| `--focus` | `#1B1238` | `#FFD42E` | 3px ring, 3px away |
| `--paper` / `--night` | `#FFF8EC` / `#1B1238` | same | never change: text on dark or light art |

### Colours that follow the hour (set by `sky.ts`)
`--ring1`…`--ring6` rings, nearest the sun first · `--back`, `--front` hills (`--front` is also the phone bar and the tablet rail, with
`--paper` text) · `--ground` page · `--surface` cards (white by day; in dark, lifted from the ground) · `--sunken` · `--on-sky`,
`--on-sky-inv` text on the sky (ink from 06:00 to 18:00 in light, else paper).

`hourColour(h)` gives one colour per hour, for the ribbon, stamps and the lines in Campaigns. Never put text straight on the ribbon.

### Parts of the day (calendar stripes)
| Part | Hours | Light | Dark |
|---|---|---|---|
| Morning | 05 to 11 | `#FF9D94` | `#8E2F48` |
| Midday | 11 to 15 | `#5AC8F2` | `#0B5F86` |
| Late afternoon | 15 to 18 | `#FFA23F` | `#94430C` |
| Evening | 18 to 22 | `#A92D83` | `#6A1F66` |
| Night | 22 to 05 | `#2B2F7E` | `#23266A` |

### Which sky a screen has
| Screen | Hour | Sun shows |
|---|---|---|
| Today, Calendar | now | the time |
| Then | the moment you slid to | that time |
| Write | when the post goes out (now if no time) | that time |
| One campaign | its next post | that time |
| Ideas | always 06:36, dawn | nothing |
| Library | always noon | nothing |
| Campaigns list | always 16:48, golden hour | nothing |
| Settings, Projects | always 20:00, dusk | nothing |

A sky without a real time never shows a clock, so it never lies. This also makes each place recognisable at a glance.

`web/src/theme.test.ts` checks every text pair (4.5:1) and every outline (3:1), in both themes, at every quarter of an hour.

### Post states: icon + word + shape, never colour alone
`Draft` pencil, dashed outline · `Needs you` question mark, sun fill · `Approved` tick, ink outline · `Planned` clock, lilac fill ·
`Handed over` arrow, lilac fill, ink outline · `Posted` tick, ink fill · `Missed` "!", red outline and pale red fill ·
`Set aside` line, tint fill. "Planned" is deliberate: nothing publishes by itself.

### Type
Self-hosted woff2 (works offline, sends nothing to a font CDN). Bricolage Grotesque has a width axis: big words are bold and narrow.

| Role | Family | 1440 | 820 | 375 | Weight / width |
|---|---|---|---|---|---|
| display, tall sky | Bricolage | 72 | 56 | 40 | 800 / 80% |
| display, short sky | Bricolage | 52 | 44 | 34 | 800 / 80% |
| title (h2) | Bricolage | 30 | 28 | 25 | 800 / 84% |
| heading (h3) | Bricolage | 19 | 19 | 18 | 700 / 90% |
| body | Atkinson Hyperlegible Next | 16/24 | 16/24 | 16/24 | 400 |
| label, button | Atkinson Next | 15 to 17 | | | 600 to 700 |
| small (floor) | Atkinson Next | 14/20 | 14/20 | 14/20 | 400 |
| clock times | Bricolage | as heading | | | 800 / 86% |

Sentence case everywhere. No tracked capitals. 13px only inside the phone bar and count dots. Previews do not use these fonts.

### Space, shape, elevation
- Space: 4, 8, 12, 16, 24, 32, 48, 72. Page padding `--pad`: 20 phone, 28 tablet, 48 desktop.
- Radius: 12 posts and fields · 18 cards · 26 sheets · pill for buttons, tabs, states.
- Flat. No shadows except things that float (dragged post, menu, sheet, toast). The main button has a solid 5px ledge.
- Cards have no outline: they are paper on coloured ground. No card inside a card.
- Breakpoints: `<700` phone, `700-1099` tablet, `>=1100` desktop. Content max 1536.

## Shell

Places: **Today, Ideas, Calendar, Then, Campaigns, Library**. One list, three shapes.

```
1440  (o) Acorn v   [Today 2] Ideas Calendar Then Campaigns Library              search  [+ New post]
      Read this one before 18:30                                          ring ring ( 16:40 ) ring
      "Your notes work on a plane" goes to LinkedIn today.
      [Read and approve]  See my feed later
      ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ hills ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
      page on the ground colour

820   96px rail on the left in the hill colour, icon over word; sky and page beside it
375   top: project, search, + ; bottom bar in the hill colour: Today, Calendar, Then, Ideas, More
      (More is a sheet: Campaigns, Library, Settings, projects, light or dark)
```
- The headline and the main action of a screen live in the sky (`<SkyHead>`). The page below starts with the work.
- On desktop the top row stays, and takes the hill colour once you scroll.
- The sun is a button wherever it shows a time: it opens Then at that time.
- Sky height, all in: tall about 340px desktop, 320 phone; short 210 / 190; thin 170 / 150.
- Settings is in the project menu (desktop, tablet) and under More (phone).

## Screens

The drawings show structure and behaviour. Colour, type and shape come from the sections above: each screen's title and main action sit in
the sky, and "time bar" below now means the sun and the hour ribbon.

What each screen paints:
- **Today**: tall sky with the one thing to do. "Needs you" rows carry a stamp (the sky of their minute). "Next 48 hours" is a painted line
  of hours with posts standing on it.
- **Calendar**: a flag. Rows are the parts of the day as full-width colour stripes, columns are days, posts are white cards. LinkedIn and X
  share the rows; the mark and the filter tell them apart. Empty stripes are thin. Tablet: days down, parts across. Phone: a day strip, then
  that day's stripes. Month: one small bar per post in the colour of its hour.
- **Then**: the sun rides arches, one per day, across the sky; under it the hour ribbon with a stop for each post. Phone: the ribbon is fixed
  above the bottom bar with "earlier" and "next" thumb buttons.
- **Campaigns**: a line of painted hours with posts as stops and the days between them as buttons.
- **Ideas**: dawn; ideas are paper cards in a loose grid. **Library**: noon; files keep their real shape. **Write**: thin sky, white desk.

### 1. Calendar
Views: **Week** (default), **Month** (overview), **List**. Week has days across and parts of the day down. Posts sit in
their part, ordered by time (not placed to the pixel by hour, so nothing overlaps); the time is printed on each.

```
1440
 14 to 20 Dec  ‹ Today ›     [Week|Month|List]   [All|LinkedIn|X]
          Mon 14    Tue 15    Wed 16 ┃now  Thu 17    Fri 18    Sat 19   Sun 20 │ Unscheduled (3)
 in     ┌───────┐            ┌──────┃┐              ┌───────┐                  │ ┌┄┄┄┄┄┄┄┐
        │▣ 09:30│     +      │▣ 09:3┃0│     +        │▣ 10:00│                  │ ┆ Draft ┆
        │Hook…  │            │Hook… ┃ │              │Hook…  │                  │ └┄┄┄┄┄┄┄┘
        │Posted │            │Needs ┃you             │Planned│                  │
        └───────┘            └──────┃┘              └───────┘                  │
 X        ┌─────┐    ┌─────┐        ┃       ┌─────┐                            │
          │11:00│    │16:00│        ┃       │09:00│ ⚠ 40 min apart             │
 Campaign ▓▓▓▓▓▓▓▓▓▓▓▓▓▓ "Spring launch" 1 to 4 of 6 ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓

768  (3 to 4 days visible, horizontal snap; unscheduled is a bottom drawer)
 ‹ Today ›                         [Week|Month|List]
        Tue 15       Wed 16       Thu 17
 in               ┌─────────┐
                  │▣ 09:30  │        +
                  └─────────┘
 X     ┌───────┐                 ┌───────┐
       │16:00  │                 │09:00  │
 [ Unscheduled (3) ▴ ]

375  (day strip + one day's list; no drag required)
 ‹ Dec ›                [Day|Month]
  M    T    W   [T]   F    S    S
  ••   •    •    •    •              <- dot count = posts; accessible name says it
 Thursday 17
 09:00  X         Hook line here…        Planned   [⋯]
 10:00  LinkedIn  Hook line here… ▣      Needs you [⋯]
 + Add at a time
```
Drag changes time and day, never platform. While dragging: target cell gets a 4px outline and reads "Thu 17, 09:30"; past days are
hatched and refuse. Drop keeps the clock time (month, week) and opens a small time popover only if it breaks a cadence rule.
Toast: "Moved to Thu 09:30. Undo". Every post's `⋯`: Move to…, Earlier 30 min, Later 30 min, Next good slot, Duplicate, Unschedule.

### 2. Post editor (Write)
Left: the words. Right: the feed, sticky. Options A/B/C are tabs; revisions are a stepper; "Why" (evidence, risks,
hypothesis, refs) is a drawer so it never pushes the writing down.

```
1440
 ‹ Calendar   Spring launch, post 2      [A ★|B|C]  Compare    Thu 09:30 ▾   [Approve]
 ┌ Write ─────────────────────┐  ┌ Preview  [LinkedIn|X] [Phone|Desktop] ───────────┐  Why ▸
 │ LinkedIn        812/3,000  │  │   (neutral platform card)                        │
 │ [ text…                  ] │  │   avatar, name, headline                         │
 │ Media  [▣][+]  alt text    │  │   text …see more                                 │
 │ First comment              │  │   media                                          │
 │ [ link goes here         ] │  │   Like Comment Repost Send                       │
 │ X                  241/280 │  │   └ first comment, "Author"                      │
 │ [ post 1                 ] │  │                                                  │
 │ [ post 2                 ] + │                                                  │
 │ Replies [ … ] +            │  └──────────────────────────────────────────────────┘
 │ Checks: 1 warning          │   revision ‹ 3 of 4 ›
 └────────────────────────────┘
768   [Write | Preview] segmented, one pane at full width; Why is a bottom sheet; action bar fixed at bottom.
 [Write|Preview]                     Thu 09:30 ▾
 [ full-width pane                              ]
 [ Why ]                              [Approve]
375
 ‹  Post 2            ⋯
 [Write|Preview]  [A|B|C]
 LinkedIn 812/3,000
 [ text … grows, no inner scroll ]
 [▣][+]   First comment ▸   Replies ▸
 ────────────────────────────
 Thu 09:30 ▾        [Approve]          <- sits above the keyboard (visualViewport)
```
After Approve, the action bar becomes the **post kit**: Copy text, Copy image, Open composer, Copy first comment,
Paste the link to log. Each step ticks when done. Approve is blocked while the lint has hard findings, with the reason beside it.

**Preview rules (neutral zone).** The previews keep LinkedIn and X colours, system font, radius, icons and link blue, in the
platform's own light or dark theme (a toggle, independent of the app theme). No app tokens or fonts inside.
The app's frame stops at a 16 px gutter. No invented likes, views or follower counts. X counter is weighted (URL 23,
emoji 2; use `twitter-text` or equivalent). The "see more" fold is approximate and says so. Each X thread post has its own counter.

### 3. Sequence (Campaigns)
A campaign is one line through days. Nodes are posts; the gaps are labelled and editable ("+2 days").

```
1440
 Spring launch        15 to 24 Dec    4 of 6 ready          [Shift all…]  [+ Post]
 Day 1        +1 day        Day 2        +2 days       Day 4                Day 6
 ╭─────╮───────────────────╭─────╮─────────────────────╭─────╮─────────────╭┄┄┄┄┄╮
 │ in ▣│                   │ X ▣ │                     │ in ▣│             ┆ X   ┆
 │Teaser│                  │Demo │                     │Story│             ┆ Ask ┆
 │Posted│                  │Planned                    │Needs you          ┆Draft┆
 ╰─────╯                   ╰─────╯                     ╰─────╯             ╰┄┄┄┄┄╯
 [ selected post: inline preview below, "Open" goes to Write ]

768   the line turns vertical; preview opens as a side sheet
 Day 1  ●─ [in ▣ Teaser      Posted   ]
        │  +1 day
 Day 2  ●─ [X  ▣ Demo        Planned  ]

375
 Spring launch   4 of 6 ready      ⋯
 Day 1  Tue 15
  │ [▣ LinkedIn 09:30  Teaser  Posted ⋯]
  │  +1 day  ▾
 Day 2  Wed 16
  │ [▣ X 16:00  Demo  Planned ⋯]
```
Changing a gap moves every later post and says how many before doing it, with Undo. Reorder by drag or "Move earlier/later".

### 4. Then (future feed)
The time bar pulls down. The whole sky and ground take the colours of that hour and the headline says **"Showing Fri 18 Dec, 12:00. Planned posts are
shown as if posted."** with **Back to now**. Read only.

```
1440
      ╭──────────────────────── Fri 18 Dec  12:00 ───────────────────────────╮
      │ Mon 14 ──▮───▮──┃now──▮────▮──◉────────▮──────────▮────── Sun 27     │   ▮ = a post (stops)
      │        ‹ previous post            [date and time…]     next post ›   │
      ╰──────────────────────────────▁▁──────────────────────────────────────╯
   LinkedIn on Fri 12:00                        X on Fri 12:00
   ┌ preview, "2h" ┐  New                       ┌ preview, "20h" ┐
   └───────────────┘                            └────────────────┘
   ┌ preview, "2d" ┐                            ┌ thread, "3d"   ┐

768   scrubber full width; the two feeds side by side at 360 px each
375
 ╭ Fri 18  12:00 ────────╮
 │ ──▮──▮──◉────▮─────── │
 │ ‹ post   [time]  post ›│
 ╰───────────────────────╯
 Showing the future. [Back to now]
 [LinkedIn 3 | X 5]
 [ preview column, full bleed ]
```
Newest first; ages are computed from the chosen time. Drafts are hidden unless "Include drafts" is on (marked "Draft" outside
the preview card). The scrubber snaps to posts, moves freely between them, and the URL keeps the time.

### 5. Today
One answer first: what to do now. No stat row.

```
1440
 Post the X demo at 16:00.                                   (sun) 
 [Open post kit]
 Needs you (2)                                  Next 48 hours
 ▣ Teaser, pick A, B or C        [Pick]         16:00  X         Demo       Planned
 ▣ Story, 1 lint warning         [Fix]          Wed 09:30 LinkedIn Story    Needs you
 Measure                                        Idea  [ one feature or moment…      ][Add]
 24 h numbers for Tuesday's post [Log]          Job: writing drafts, 40 s  
 LinkedIn median 1,104 views over 14 posts. Playbook updated 2 days ago.

768   one column: headline, Needs you, Next 48 hours, Measure, Idea
375
 Post the X demo at 16:00.
 [Open post kit]
 Needs you (2)
 [▣ Teaser      Pick ›]
 [▣ Story       Fix  ›]
 Next 48 hours …
```
The headline falls back to "Pick an option for Teaser." then "Nothing due. Next post Thursday 09:30." A failed load says what
failed and offers "Try again"; it never shows as empty. (Numbers above are sample layout; real ones come from the DB.)

### 6. Library, playbook, evidence
```
1440
 Library   [Assets|Playbook|Evidence]                    [Search…]  [Images|Video|All]
 ┌──┐┌────┐┌───┐┌──┐┌─────┐   justified rows,             ┌ Inspector ─────────┐
 └──┘└────┘└───┘└──┘└─────┘   real aspect ratios          │ preview, alt text, │
 ┌─────┐┌──┐┌────┐            nothing cropped             │ prompt, used in 2  │
                                                          └────────────────────┘
 Playbook:  contents (240) | rules, 68ch measure | "evidence for this rule" margin
 Evidence:  table: claim, n, platform, strength (tentative/solid), source links
768   2 to 3 per row; inspector is a side sheet; playbook contents collapse to a menu
375   2 per row; inspector is a bottom sheet; evidence table becomes stacked rows (claim first)
```
Every playbook rule links to its evidence with n and the "tentative" word kept.

## Components

States for every control: default, hover, `:focus-visible`, pressed, disabled. Extra states listed.

| Component | Extra states | Semantics and keys | Pattern | Code |
|---|---|---|---|---|
| Sun | clock, no clock, sliding | button, "It is 16:40. See your feed later" | subject | own |
| Time scrubber | snapped, between, past, future | `role=slider`, `aria-valuetext` "Friday 18 December, 12:00"; arrows 15 min, Shift 1 day, PageUp/Down previous/next post; click track to jump; typed date field | Contentstack Timeline, Sanity Content Releases, WCAG 2.5.7 | own; native `datetime-local` |
| Post chip | draft, needs you, approved, planned, posted, missed, dragging, selected, saving, save failed | article with a button to open and a `⋯` button | Mixpost, Atlassian drag and drop | own |
| Lane / day column | today, past (hatched), drop target, refused | labelled list | Mixpost, Buffer | own |
| Move menu | | `popover` attribute; arrows, Esc; live-region message; focus returns | Atlassian drag and drop, WCAG 2.5.7 | native |
| Drag layer | lifted, over, dropped, cancelled (Esc) | Pointer Events; touch starts after 300 ms hold | Mixpost | own, or Pragmatic drag and drop (Apache-2.0) |
| Segmented control | selected | radio group, arrows | Component Gallery | native radios |
| Editor field | filled, over limit, lint hard, lint soft, saving, saved | label, `aria-describedby` counter; announce at 20 left and over | X and LinkedIn help pages | native textarea |
| Thread stack | one, many, reorder | group per post; Cmd+Enter adds | Typefully | own |
| Media slot | empty, uploading, ready, video, missing alt | button; alt field required to approve | | own |
| LinkedIn / X preview | folded, expanded, media, thread, dark | article, non-focusable fake actions (`aria-hidden`) | LinkedIn and X themselves | own |
| Option tabs, compare | picked, recommended (star + "Recommended") | tabs; 1/2/3 | | own |
| Post kit | step todo, done, copy blocked | ordered list | | own |
| Gap label | editing, moves N posts | button opens popover with a number field | Loops, Customer.io | own |
| Toast | with Undo, error stays | `role=status`; errors inline, not only toast | Atlassian drag and drop | own |
| Sheet / dialog | | `<dialog>` | | native |
| Empty / loading / error | skeleton of the real shape | says cause and next step | Primer, Carbon | own |

### Third-party code and licences (checked 2026-12-22)
| Library | Licence | Verdict |
|---|---|---|
| Pragmatic drag and drop | Apache-2.0 | ok, optional |
| SortableJS | MIT | ok for thread and campaign lists only |
| Rare UI | MIT + Commons Clause + visible credit link; no reselling components | skip (React; extra duty) |
| Beautiful UI | site states MIT | React; its approval card is an idea only |
| Mixpost, Postiz | AGPL-3.0 | read only, copy nothing |
| Fonts named above | SIL OFL | self-host, licence in `LICENSES/OFL-1.1.txt` |

Built with React, TypeScript and plain CSS; native `<dialog>` and `popover` where they fit.

## Motion

| Move | Time | Curve |
|---|---|---|
| press (main button sinks onto its ledge) | 100 ms | ease-out |
| sky and ground change colour | 450 ms; 160 ms while sliding | linear |
| sun moves to a new place | 700 ms; follows the finger exactly while held | `cubic-bezier(.22,1,.36,1)` |
| menu, popover | 160 ms | same |
| sheet, dropped post settling | 300 ms | same |
| a post arriving in the future feed | 300 ms, 14px down | same |
| approve: one ring bursts from the sun | 900 ms, once | same |
| exit | 120 ms | ease-in |

- Animate `transform`, `opacity` and the registered sky colours only; never width or height, never `transition: all`.
- No loops, no pulsing, no hover scaling, no fades on page load, no counting numbers.
- `prefers-reduced-motion`: no movement and no burst; colours change in 150 ms.

## Keyboard (Mac)

| Keys | Action |
|---|---|
| `⌘K` | find a post, jump, run an action |
| `G` then `T` `C` `W` `P` `L` | Today, Calendar, Write, Campaigns, Library |
| `N` | new idea or post |
| `T` | open or close Then |
| `.` | jump to now |
| `[` `]` | previous or next week (calendar), previous or next post (Then) |
| `W` `M` `L` | week, month, list (in Calendar) |
| Arrows | move focus between posts |
| `⌥` + arrows | on a focused post: 30 min (left/right in day), 1 day (with Shift) |
| `⋯` or `Shift+F10` | move menu |
| `Enter` / `E` | open preview / edit |
| `1` `2` `3` | option A, B, C |
| `⌘Enter` | new thread post (in X field) |
| `⌘⇧Enter` | approve (opens post kit; never posts) |
| `P` | switch preview platform |
| `⌘Z` | undo last move |
| `Esc` | cancel drag, close layer, leave Then |
| `?` | this list |

Single-letter keys are off while typing, and can be turned off (WCAG 2.1.4). `G T` wins over `T` when `G` was just pressed.

## Accessibility targets

- WCAG 2.2 AA: text 4.5:1, large text and control boundaries 3:1, both themes, previews included where we control them.
- Touch targets 44 x 44 px minimum (chip `⋯`, day strip, segmented items, scrubber thumb).
- Every drag has a tap or menu path; every move is announced with old and new time.
- Focus: 3px `--focus` ring, 3px away, never removed; on the sky it takes `--on-sky`, on the hill colour `--paper`.
- State never by colour alone. Real buttons and links. Works at 200% zoom; no page sideways scroll at 375 (the ribbon scrolls inside itself).
- Back button and shared URLs keep view, week, platform and Then time. Alt text on all content images.

## Voice

Plain verbs: "Approve", "Move to Thursday", "Paste the link". Numbers only from the DB, with n. Gaps stay `[NEED: ...]`.
Neutral sample data (Acorn, Alex). No em dashes or middle-dot chains in UI copy.

## Do / Don't

Do: let the sky and the stripes be loud and the cards be quiet; give the next action the largest type; keep yellow for "your turn";
say "planned" until a link is logged; keep previews foreign to the app's look; put the work within the first screen on a phone.
Don't: gradients that blur (every edge is hard); a coloured button that is not yellow; grey boxes; outlines round everything; text on
the hour ribbon; a clock on a sky that is not real time; tracked capitals; stat rows; mascots; sparkles; app colours inside previews.

## Reference map

No reference gives more than a third of the decisions.

| Decision | Informed by | From the subject |
|---|---|---|
| Sky, sun, hour colours, stamps, a sky per place | | "see your feed before it happens" |
| One pressing colour, barred from decoration | Bento, Slush, Family | |
| Fixed text colour for every fill | Bento, Material 3 | |
| White post cards on large colour | Buffer | posts must stay readable |
| Hours as painted stripes and a line with stops | Structured, Tiimo | when a post goes out matters most |
| Solid ledge under the main button | Duolingo | |
| Next post as a dashed empty slot in the feed | Later | |
| Tinted dark grounds, never pure black | Copilot Money | night sky |
| One list of places in three shapes, sheets on phones | Material 3, Apple HIG, Primer | |
| State by icon, shape, colour and word | Carbon | seven real states |
| Slider with spoken time and keys | W3C ARIA practices | |
| Timings, and "follow the pointer while held" | beUI, transitions.dev (numbers only, no code) | |

## Unverified

Checked in Chromium only. Safari, Firefox and real phones still need a look.
