# DESIGN.md: Soonfeed

## Concept

**A quiet desk by a window.** Someone who opens Soonfeed for the first time should know where they are, what needs them, and where to
press, without learning anything first. Outside the window is a soft sky that follows the time of day, because time is what Soonfeed is
about. On the desk are things with a little character: a tear-off calendar, a phone, a browser window.

Five rules decide everything else:
1. **White cards on one soft sky.** It has a few hills, some pines and a moon with craters; nothing on it is busy. It is pale, it moves slowly, and every word on it stays easy to read.
2. **Colour says something or it is not there.** Blue: press this, planned. Amber: needs you. Green: done. Red: a problem. The five
   colours of the day say what time a post goes out, and give each place in the menu its own icon.
3. **One filled button per screen.** It is the next thing to do. Everything else is outlined, tinted or plain words.
4. **Every place has its name at the top**, the same word as in the menu, one line about it, and its main button at the right.
5. **Say it once.** If a row says it, the heading does not. Extra actions live in the `⋯` menu.

Soonfeed belongs to no product: the open project shows only as its name and one colour dot.

## Tokens

All in `web/src/styles/tokens.css`. No other file has a colour value, except platform previews and marks, the card templates, the ten
project colours, the sky (`web/src/lib/sky.ts`, `web/src/shell/backdrop.css`) and the small light and dark pictures in Settings.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ground` | `#F6F7F9` | `#14171C` | behind the sky, before it is drawn |
| `--surface` | `#FFFFFF` | `#1D2128` | cards, menu, fields |
| `--sunken` | `#F1F3F6` | `#181B21` | quiet beds, disabled buttons |
| `--past` | `#E9EBEF` | `#181B21` | days and hours that are over; open slots are always lighter or tinted |
| `--ink` / `--ink-2` | `#1F2733` / `#4B5565` | `#E9ECF1` / `#A8B1BF` | text / second text |
| `--rule` | `#E2E6EC` | `#2E343E` | card borders and dividers |
| `--line` | `#CBD2DC` | `#464E5C` | outline of quiet buttons, which also have words |
| `--edge` | `#828C9B` | `#757F90` | outline of fields and choices (3:1) |
| `--tint` | ink at 5% | paper at 7% | hover |
| `--glass` | white at 72% | card colour at 72% | the menu, so the sky shows through a little |
| `--accent` / `--on-accent` | `#2563C4` / `#FFFFFF` | `#82B1FF` / `#0F1826` | the main button, a switch that is on, focus |
| `--accent-bg` / `--accent-ink` | `#E8F0FC` / `#1C4F9F` | `#22314A` / `#B1CFFF` | the open place, soft buttons, planned |
| `--good`, `--warn`, `--bad`, each with `-bg` | green, amber, red | same, lighter | posted and passed, needs you, missed and errors |
| `--part-…` | five soft colours | same, deeper | the dot beside a part of the day in the calendar, at 11% the colour of its row, at 46% the strip of a calendar leaf, and the icons of the menu |
| `--moss` | `#7FBA8D` | `#5F9A70` | the menu icons of Drafts and Library, and the hills in an empty place |
| `--ctl` | 44px | | the height of anything you press; 36px where the pointer is a mouse |

### The sky
`web/src/lib/sky.ts` has eight hours with five colours each (top, middle, horizon, two hills), light and dark, and mixes the hours between.
`web/src/shell/Backdrop.tsx` paints it behind every screen: a pale blue noon, a peach sunset, a lavender night with a moon and a few
stars. The sun and moon cross the right half, clear of the titles on a wide screen; on a phone they can pass behind one, pale enough to read over. It follows the clock of the open project; in Feed it follows the moment you slide to.
To change the sky, change the colours in `sky.ts`; the tests say when a word would get hard to read.

`web/src/theme.test.ts` checks every text pair (4.5:1) in both themes, also on the sky and hills at every five minutes of the day, and
every outline that matters (3:1).

### Post states: icon and word, never colour alone
`Draft` pencil · `Needs you` question mark, amber · `Approved`, `Planned`, `Handed over`: tick, clock, arrow, blue · `Posted` tick, green ·
`Missed` "!", red · `Set aside` line, grey. "Planned" is deliberate: nothing publishes by itself.

### Type
Two typefaces. Bricolage Grotesque for what you see first: page titles, section names, the project's name, days and clock times on their
own. Atkinson Hyperlegible Next, made for easy reading, for everything else; its Mono for file names and commands. Self-hosted, so they
work offline. Page title 36/42 (29/34 on a phone), section 21/26, both at 700; card title 16/22 at 650. Body 16/24. Small 14/20. 13px only for badges, counts and
the bar. Sentence case everywhere. Previews use the platform's own fonts, not these. Cards
and videos use Bricolage Grotesque for their big words too (`soonfeed/video/page.py`).

### Space and shape
- Space: 4, 8, 12, 16, 24, 32, 48, 72. Page padding `--pad`: 16 phone, 24 tablet, 40 desktop. Content is at most 1240 wide.
- Radius: 8 fields and pictures · 10 buttons · 12 cards · 16 sheets · round for badges.
- Cards have a thin shadow (`--card`). `--lift` is only for things that float: a dragged post, a menu, a sheet, a toast.
- Buttons: `main` filled, `soft` tinted, `quiet` outlined, `plain` words only, `danger`. Filled and outlined ones have a lower edge and
  go down 1px when pressed.
- Sizes: `--ctl`, so 44px for a thumb and 36px for a mouse. Never a fixed height.
- Breakpoints: under 700 phone, 700 to 1279 tablet, 1280 and up desktop.

## The menu

Places: **Today, Calendar, Drafts, Feed, Ideas, Campaigns, Library, Settings**. One list in `web/src/shell/Shell.tsx`, three shapes.

```
1440  ┌ Acorn        v ┐   Today                                   [Open post kit] [See my feed later]
      │ Search      ⌘K │   Post "Acorn 1.0 is out" on LinkedIn at 21:30.
      │ + New post     │
      │ Today        4 │   Needs you (4)                                Got an idea?
      │ Calendar       │   ┌ in Thu 24 Dec 22:30                 ┐      [ One feature or moment ] [Add]
      │ Drafts         │   │ Thread: how search works     [Open] │
      │ Feed           │   └─────────────────────────────────────┘      Numbers to add
      │ Ideas          │
      │ Campaigns      │
      │ Library        │
      │ Settings       │
      └────────────────┘
820   an 88px rail, icon over word; project, search and New post in a bar on top
375   project, search and + on top; a bar at the bottom: Today, Calendar, Drafts, Feed, More
      (More is a sheet: Ideas, Campaigns, Library, Settings, projects, light or dark)
```
Each screen starts with `<PageHead>`: name, one line, main button, and a way back where there is one step up (Write, one campaign).
The amber count on Today is how many posts need you.

## Screens

### Today
Each post has a leaf of a tear-off calendar at its side: weekday, day and month, with the strip in the colour of the part of the day; one
without a day is a dashed outline. What needs you, then the next two days, then three small things at the side: a place for an idea, running jobs, and one post whose
numbers are due. The first thing to do has the filled button. When a post is due within a day, the line under the title says so and its
button is at the top. A failed load says what failed and offers "Try again"; it never shows as empty.

### Calendar
Views: **Week**, **Month**, **List**. The week is one white sheet: days across, parts of the day down, each with a name and a dot. A part
without posts stays thin. Each row has a breath of its hour's colour. Past time is grey and hatched. Unscheduled posts sit above it, or below when there are none. On a tablet days run
down. On a phone there is a strip of seven days, then that day.

Dragging changes day and time, never platform. The cell under the pointer says where the post will land; past time refuses. A drop keeps
the clock time and shows a toast with Undo. Everything a drag can do is also in the post's `⋯` menu.

### Drafts
Two lists. **Your days**: each coming day is one white card with its calendar leaf, and in it what goes out: the video or picture large and
playable right there, the words, the first comment, your note, the state on each site and what it still needs. Under it "Other options for
this day" as small cards, each with "Use this instead". **More drafts**: every draft without a day, three across, with "Choose a day" and
filters. What was set aside is closed at the bottom.

A card tells one story: the LinkedIn and the X post that belong together, by option group and label or by idea. Two posts for one site are two
stories. An option is a post in the state `idea`. With a day it waits beside that day's plan; it asks for nothing, is never missed, and is not in the
Calendar, in Feed or in Today. When its day has passed it is in More drafts again.

A swap takes one press and has Undo. Each site keeps the time it had, and what was planned stays as an option. A site the option is not for keeps its post, and the message says so. Where a site has two posts, it asks which one. An approved post is asked
about first, because swapping takes its approval away. A handed over one can't be swapped. A day that is taken gives three ways: in its
place, both, or as an option. The filled button is on the first post that waits for a yes. Pictures and videos are never cropped, a tall one is
at most 420px high, and starting one video stops the others. The address keeps the filters. Code: `web/src/screens/drafts`.

### Feed (address `/then`)
Both feeds as they will be at the moment you pick, in their place: **Phone** shows two phones side by side, **Desktop** one browser window
at full width with LinkedIn or X in it. The note above each post is ours and says when it goes out. A plain line of days with a mark for each post and a handle to slide; buttons for the
previous and next post; a date and time field; "Back to now". Newest first, ages counted from that moment. Drafts only when "Include
drafts" is on, marked outside the post. The address keeps the time. On a phone the line is fixed above the bar, with Earlier and Next
beside it. Read only, and it says that nothing here posts.

### Write
Two columns: at the left your words, then when it goes out, then what the checks say; at the right the post in a phone or on a computer.
What the post still needs stands under its title. Options A, B and C are buttons in one
row; "Why" is a drawer. On a phone "Words" and "How it looks" are two tabs, with the time and main button fixed at the bottom.

**A phone and a computer are different places** (`web/src/previews/Frame.tsx`). A phone has its own clock, set to the time the post goes
out, the app's bars and the post edge to edge. A computer has a browser window, the site's page and its side columns. With less room the
sides go first; then the page is drawn smaller, and our own notes in it keep their size. The page around the posts is our own simple
drawing, hidden from screen readers, with grey bars where other people's words would be. The choice is the same in Write and Feed.

**Previews are foreign to the app.** They keep LinkedIn and X colours, system font, shapes and link blue, in the platform's own light or
dark. No app token or font inside. No invented likes, views or follower counts. Where the text folds is approximate, and it says so.

### Campaigns
The list shows each campaign as a row of days with its posts. One campaign is a list of posts in order, with the days between them as
buttons, and the chosen post's preview beside it. Changing a gap says how many posts will move first, and can be undone. Moving every
post, renaming, saving as a template and deleting are in `⋯`.

### Ideas
One field first. Then your ideas, then what is new on your topics, at most three cards in a row.

### Library
Four tabs under one title: Files, Make, Memory, Evidence. Files keep their real shape. The main button follows the tab.

### Settings and the first screen
Settings is a column of panels with a short list of them at the side. The first screen is your projects, a form with two fields, and
three numbered steps that say how Soonfeed works.

## Components

| Component | States beyond the usual | Semantics and keys |
|---|---|---|
| Time line in Feed | snapped, playing | `role=slider`, spoken value "Friday 18 December, 12:00"; arrows 15 min, Shift 1 day, PageUp and PageDown previous and next post; a typed date field does the same |
| Post chip | each post state, dragging, refused, saving; a video shows its cover with a play mark | a button to open and a `⋯` button |
| Draft card | playing, still needs, refused | a small video is a play button until pressed, then has its own controls |
| Menu | | `role=menu`; arrows, Esc; focus returns |
| Segmented control | selected | native radio buttons |
| Editor field | over the limit, saving, saved | label and a counter joined by `aria-describedby` |
| Sheet | | native `<dialog>` |
| Toast | with Undo; errors stay | `role=status` |
| Calendar leaf | with a day, without | decoration; the words beside it say the same |
| Device frame | phone, computer; 0, 1 or 2 sides | `role=group`, "LinkedIn on a phone"; nothing in it but the posts can be reached |
| Empty, loading, failed | | says why and what to do next; an empty place has the hills in its corner |

Drag and drop: Pragmatic drag and drop (Apache-2.0). Fonts: SIL OFL, licence in `LICENSES/OFL-1.1.txt`. Mixpost and Postiz (AGPL-3.0) were
read for ideas only; no code was copied.

## Motion

Press 100 ms, menus 140 ms, sheets and a dropped post 220 ms, all `cubic-bezier(.22,1,.36,1)`. A post arriving in the feed slides 8px in
300 ms. A calendar leaf and a menu icon tilt a few degrees under
the pointer. Only `transform`, `rotate`, `translate` and `opacity` move. The sky changes colour over 1.4 seconds, 0.45 while
you slide in Feed, and is still the rest of the time. No loops, no pulsing, no hover scaling, no fades on page load. With `prefers-reduced-motion`
nothing moves.

## Keyboard

| Keys | Action |
|---|---|
| `⌘K` | find a post, go somewhere, do something |
| `G` then `T` `C` `D` `I` `P` `L` | Today, Calendar, Drafts, Ideas, Campaigns, Library |
| `T` | open or close Feed |
| `.` | back to now |
| `[` `]` | previous or next week (Calendar), previous or next post (Feed) |
| `W` `M` `L` | week, month, list (Calendar) |
| Arrows, `⌥` + arrows | move between posts, move the post: 30 min or 1 day |
| Space, `Shift+F10` | peek at a post, its menu |
| `⌘Z` | undo the last move |
| `Esc` | cancel a drag, close a layer, leave Feed |

Single letters are off while you type.

## Accessibility

WCAG 2.2 AA. Text 4.5:1, outlines of fields and focus 3:1, both themes. Anything you press is at least 44px high for a thumb, 36px for a mouse. Every drag has a menu
path, and every move is announced. Focus is a 2px blue ring. State is never colour alone. No sideways page scroll from 320px up. Back and
shared links keep the view, week, platform and time.

## Voice

Plain verbs: "Approve", "Move to Thursday", "Paste the link". Numbers only from the data, with how many posts they come from. Gaps stay
`[NEED: ...]`. Sample data is neutral (Acorn, Alex).

## Don't

A second filled button; a preview without its phone or browser where the size matters; a coloured panel or band; strong colour behind words; a picture as decoration beyond the sky, the leaf and the hills of an empty place; a sky that moves by itself; a title that is a sentence on
a menu screen; rows of statistics; tracked capitals; app colours inside previews.

## Unverified

Checked in Chromium only. Safari, Firefox and real phones still need a look.
