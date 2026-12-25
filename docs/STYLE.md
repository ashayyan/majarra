# Style

The values and the parts. The code is the source: `apps/desktop/renderer/src/styles/tokens.css` holds the values and
`styles/ui.css` the shared parts. This page says what they are for. Why it looks like this: [BRAND.md](./BRAND.md).

## 1. Colour

Raw colours live in `tokens.css` and `planets/`, and nowhere else.

| Token | Value | Use |
|---|---|---|
| `--side` | #101214 | window, sidebar, work panel |
| `--bg` | #17191c | the main surface |
| `--raise` | #1f2226 | composer, cards, code |
| `--hover` | #282c31 | hover, selected row, secondary button |
| `--pop` | #24282c | what floats: menus, the palette, dialogs |
| `--line` | #2c3035 | rules; decorative |
| `--control` | #737b84 | edges of inputs and switches, 3:1 or better |
| `--ink` | #eceef0 | text; the fill of the primary button; the focus ring |
| `--ink-2` | #b0b6bd | second text |
| `--mute` | #969da5 | hints and times |
| `--on-ink` | #111315 | text on the primary button |
| `--sun` | #ffcf5c | this needs you |
| `--bad` | #ff8676 | failed, stop, delete; always with a word |
| `--hue` | #c8ccd2 | the bot's colour inside its own chat; this grey everywhere else |

- All three text greys are 4.5:1 or better on every surface.
- A state is never colour alone. A word goes with it.
- Every place that uses `--sun` is listed with its reason in `test/tokens.test.ts`. A new one is a decision.
- Code reads in four quiet colours, `--code-word`, `--code-text`, `--code-number` and `--code-name`; notes in it are
  `--mute`, and the lines of a diff `--add` and `--bad` beside their signs.
- Charts use `--c-1` to `--c-6`, in that order. They were measured for colour blindness; they are not planets.

## 2. Type

Mona Sans for everything, JetBrains Mono for code only. Both are bundled.

| Token | Size | Use |
|---|---|---|
| `--t-small` | 12.5px | second lines, times, hints |
| `--t-ui` | 14px | the interface |
| `--t-read` | 15.5px | messages, the composer, inputs |
| `--t-lead` | 17px | section and panel titles |
| `--t-head` | 22px | sheet titles |
| `--t-view` | 32px | Home and view titles |

- Titles are weight 620 at width 112%. No capitals, no letter spacing on labels.
- Figures are tabular only in columns: the font slashes its tabular zero, which reads as code elsewhere.

## 3. Space and shape

- Space: 4, 8, 12, 16, 24, 32, 48 (`--s-1` to `--s-7`).
- Corners: `--r-small` 5px for tags and key caps, `--r-row` 9px for rows, buttons and inputs, `--r-card` 14px for cards,
  menus and the main surface, `--r-composer` 18px.
- Controls are 34px high, 40px on touch or under 760px. A target is never under 24px.
- Surfaces step in lightness. Only what floats has a shadow. No card inside a card, no border on every box.

## 4. Planets

`planets/looks.ts` says how each of the eight looks; a bot stores only its avatar id. One shared canvas draws them all,
at 40 frames a second at most, and stops when the window is hidden. Without WebGL a planet is a still picture of
itself with the same states; after a change to its looks, draw those again with `node scripts/bake-planets.mjs`.

| Bot | Planet | Word beside it |
|---|---|---|
| Idle | turns slowly | Idle |
| Working | turns fast; from 28px up, one moon per working helper, six at most | Working, and for how long |
| Needs you | an eclipse: dark face, yellow ring | Needs you |
| Limit reached, paused, failed | grey and still | the same word |

Nothing else in the app is drawn as a planet or in a planet's colour. A role of a team is a planet only when a bot plays
it; otherwise it is the icon of its work (`RoleMark`).

## 5. Motion

Motion answers an action or shows real work. Nothing moves to look alive except the planets.

- Times and curves are tokens: hover 120ms, menus 220ms, entrances 300ms, the work panel 420ms.
- Loops and entrances live in `styles/motion.css` and move opacity and transform only.
- A press gives way a little and springs back. Views change with a short rise.
- No animation hides a control, moves it out of reach or delays input.
- Reduced motion, from Windows or from Settings, stops everything at once. Every state still has its word, and a
  counted number shows its value straight away.

### 5a. The apps gallery (P11-F7)

- On first open the rows rise 6px in 220ms, each 12ms after the one before, up to the twelfth. The whole entrance ends
  inside 400ms and never plays again, whatever the filter shows.
- Under the pointer or the keyboard a logo takes its brand colour in 120ms. Brand colours are never used for text.
- Under reduced motion every row is in its place from the first frame.

## 6. Parts

Shared parts are in `ui.css`; a screen places them and does not restyle them.

| Part | Rule |
|---|---|
| Primary button | `--ink` fill; at most one in a view |
| Button | `--hover` fill, no border |
| Quiet button | no fill until it is pointed at |
| Delete, stop | `--bad` words; filled only where it is confirmed |
| Icon button | a name for screen readers and a tooltip, in the same words |
| Field | label above, `--control` edge, error below in words |
| Switch | a setting that takes effect at once; a checkbox is a choice that waits for Save |
| Row | opens as a whole; one visible action at most, the rest in its menu |
| Tabs | words with a line under the chosen one |
| Bar | how much of a limit is used, with the number in words beside it |
| Note | something the app says, beside the work |
| Focus | 2px in `--ink`, 2px away, on the keyboard only |

Icons are one line set, 18px, 1.6 stroke, round caps.

A link in a reply or a source list opens in the browser only after a question that shows its whole address.

## 7. What the tests hold

Colours, contrast, type sizes and the use of yellow: `test/tokens.test.ts`. Corners, shadows, gradients and focus:
`test/styleRules.test.ts`. Copy nobody reads, classes nothing wears and movement nothing makes: `test/leftovers.test.ts`.
The table in section 1: `test/brand.test.ts`.
