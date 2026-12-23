# Living planets: the Majarra redesign

Approved by the owner on 2026-12-24 ("The design is good. Design is very good."), from the clickable prototype in
`docs/design/v3-prototype/index.html`. When this text and the prototype disagree on looks, the prototype wins.
Patterns to match come from `docs/research/competitors/interface-2026-12.md`.

## Intent

A person who is not a developer runs a team of bots that finish jobs. At any moment they must see who is working,
who needs them, and what came out. The owner rejected two earlier looks: pixel art everywhere, and a warm orange one.
Both decorated the interface.

**The one idea: the interface is quiet and grey; colour and constant motion belong to the bots.** Each bot is a living planet,
and the planet's motion is information:

| Bot state | Planet | Word (always shown) |
|---|---|---|
| Idle | turns slowly (0.12 rad/s) | Idle |
| Working | turns fast (0.75 rad/s); one moon per running helper, up to 6 | Working, with elapsed time |
| Needs the person | eclipse: dark face, a crescent of its own colour, a sun-yellow corona | Needs you |
| Limit reached, paused, failed | grey, still | Limit reached / Paused / Failed |

Sun yellow (`--sun`) means "this needs you" and nothing else. A bot's own hue tints only that bot's chat: the person's
message bubble, the composer's focus ring, and running step rings.

**Not goals:** a light theme, other languages, pixel art, gradients as decoration, a dashboard of numbers on Home, money
for plan runs. **Failure looks like:** a second accent colour, cards inside cards, a border on every box, motion on
something that is not working, or a control a person could use last week and cannot find now.

## Tokens (`styles/tokens.css`; nothing else holds a raw colour)

| Token | Value | Use |
|---|---|---|
| `--side` | #101214 | window, sidebar, right panel |
| `--bg` | #17191c | main surface |
| `--raise` | #1f2226 | composer, cards, code |
| `--hover` | #282c31 | hover, selected row, secondary button |
| `--line` | #2c3035 | rules, composer edge (decorative) |
| `--control` | #737b84 | input and toggle edges (3:1 or better on all four surfaces) |
| `--ink`, `--ink-2`, `--mute` | #eceef0, #b0b6bd, #969da5 | text; all 4.5:1 or better on all four surfaces |
| `--on-ink` | #111315 | text on the primary button, whose fill is `--ink` |
| `--sun` | #ffcf5c | needs you |
| `--bad` | #ff8676 | failed, stop, delete; always with a word |
| `--hue` | set per chat | the bot's hue; #c8ccd2 outside a bot's chat |

Bot planets (eight; `avatar` ids in the database stay as they are and map to these; new ids are not needed):
ice blue #8fc4ff, moss #6fd6b0, rose #f59abb, ringed ochre #f3b26a, violet storm #b7a6ff, ember #ff9b82, silver #ccd3da,
sulphur #d9dc7a.

- **Type:** Mona Sans variable (weight and width axes) for everything; titles use width 112%, weight 620. JetBrains Mono for code
  only. Sizes: 12.5, 14 (interface), 15.5 with a 24 to 25px line (messages), 17, 22, 32 (Home and view titles). Digits in columns are tabular.
- **Shape:** rows and buttons 9 to 10px radius, cards 12 to 16px, composer 18px, the main surface 14px. Controls are 32 to 34px high, 40px on touch or under 760px.
- **Depth:** surfaces step in lightness. Only things that float (menus, palette, dialogs) have a shadow. No card inside a card.
- **Icons:** one line set, 18px, 1.6 stroke, round caps. No pixel icons.

## Motion

| What | How |
|---|---|
| View change | View Transition on the main surface: out 120ms, in 300ms with an 8px rise |
| Work panel | column width, 420ms `cubic-bezier(.2,.8,.2,1)` |
| Menus | 220ms, scale from .95 at the control they came from |
| Approval card | rises from behind the composer on a spring, drops back when answered |
| Streaming words | 360ms fade out of a 3px blur |
| Folded steps | grid rows, 340ms; the live line shimmers |
| Press | scale to .86 to .95, spring back |
| Planets | drawn at 40 frames a second by one shared WebGL canvas; stop when the window is hidden |

Interface motion is always the answer to an action or to real work. With reduced motion (Windows or the in-app switch) everything
rests, and every state still has its word. Without WebGL (and in tests) a planet is a plain CSS sphere in its two colours, with the same states.

## Layout

Sidebar 268px, main, and a right work panel of 440px (resizable 360 to 720). Under 1100px the panel takes the sidebar's place;
under 760px the sidebar is a drawer and the panel covers the screen. Everything works at 360px.

- **Sidebar:** Majarra and search (Ctrl K); New chat; *Needs you* (only when something does); *Bots*, each with its last
  line or live action, opening to its recent chats; *Rooms*; *Recent*; then Routines, Connected apps, More (Memory, Skills, Teams, Logbook, Trophies),
  Settings; last, the plan most in use with its percent and reset time.
- **Title bar:** planet, chat title, bot name, state; the panel switch; Stop all, shown only while something runs. `Ctrl+Shift+.` always works.
- **Work panel tabs:** Plan, Browser, Files, Changes, Terminal. A tab shows only when it has something in it. A plan opens the panel by itself once per chat.
- **Home:** the sky with every bot on its orbit around the person (press a planet to open its chat), "What should get done?", the composer, then *Needs you* and *Coming up*.
- **Composer:** + menu, Goal, when to ask, model, microphone, send. One component on Home, in chats, rooms and the ask bar.
- **Chat:** the person's words in a tinted bubble, the bot's words plain on the surface at 68ch at most. Steps fold into one line with a count and time.
  A goal shows a one-line bar above the composer (current step, n of total) that opens the Plan tab. A finished goal ends in a result card with the thing itself.
- **Approval:** docked to the composer, never a dialog. It names the bot and shows the exact command, amount or recipient. The confirm button says what happens
  ("Buy for $11.28", "Run command"). Ctrl+Enter allows once, Esc declines, plain Enter does nothing. "Always allow" appears only for low-risk actions.
- **Browser hand-over:** Take control puts a sun-yellow outline around the browser and pauses the bot; Hand back resumes it.

## Screens

| Screen | Shape |
|---|---|
| Bot editor | One page: planet picker with the live planet large at the top; What it does; Runs on (plan and model); When to ask; "More options" folds the rest |
| Rooms, pipelines, teams | Members as planets in a row; order and lead are visible in the row itself |
| Routines | Next runs as a list by day; the editor starts from one sentence |
| Connected apps | Search and connected ones first, then the gallery; "add by address" last |
| Memory, Skills | Plain rows with one visible action; the rest in a row menu |
| Plan limits (was Usage) | One sentence that says how much room is left, then a bar per plan window. Money only for API-key engines, in its own section |
| Logbook | Rows by day, filters in one line |
| Trophies | Planets and moons earned; no countdowns or streaks |
| Settings | Left list of sections, one section at a time, rows with switches |
| Onboarding | Four steps on the live sky; signing in to a plan makes the first planet appear |
| Palette, ask bar | The same list row and composer as the app |
| Files, charts, tables | Open in the work panel, full height, with the same tab bar |

## Constraints for builders

- Every feature reachable today stays reachable, with the same accessible names where the words are still right. Tests that check behaviour stay.
- WCAG 2.2 AA; keyboard for everything; visible focus is a 2px `--ink` ring; targets 24px or more.
- Copy: sentence case, plain words, a button says what it does, errors say what happened and what to do. No all-caps labels, middle dots or em dashes.
- `sprites/` pixel art is removed when its last user is gone.
- Cold start and thread-switch budgets (`e2e/tests/perf.spec.ts`) still pass.

## Approaches considered

1. **Restyle the pixel look.** Cheapest; it is the look the owner called slop.
2. **A neutral agent app like the leaders.** Safe and familiar, and could be anyone's.
3. **Neutral app, living planets (chosen).** Familiar layout, one thing nobody else has, and that thing carries state. The cost is a WebGL renderer with a fallback.
