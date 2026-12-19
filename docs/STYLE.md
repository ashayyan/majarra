# STYLE.md — Majarra visual tokens v2

> Historical v2 reference. [Ember](../design-redesign/brand/ember.md) replaces these visual values for the desktop app. The live definitions are in [tokens.css](../apps/desktop/renderer/src/styles/tokens.css).

Status: proposed 2026-12-14, replaces BRAND.md v0.1 sections 3, 4, 6 and 7 once UX-8 lands.
Read with [DESIGN.md](./DESIGN.md) (how screens behave) and [BRAND.md](./BRAND.md) (who we are).
Every value here becomes a CSS custom property in `apps/desktop/renderer/src/styles/tokens.css`.
Components use tokens only: no raw colours, sizes or shadows in component CSS.

## 1. Colour

Two layers. **UI colours** paint the app's chrome: calm, low-saturation, warm night. **Art colours**
(`--art-*`, unchanged from v0.1) paint only pixel sprites, planets and the galaxy scene.

### UI, dark (default)

| Token | Value | Use | Contrast (text on bg / surface / raised) |
|---|---|---|---|
| `--bg` | #0D0E14 | window background | – |
| `--surface` | #14161F | sidebar, panels, cards | – |
| `--raised` | #1D202C | hover, selected row, popovers | – |
| `--line` | #2B2F3E | dividers, card edges (decorative) | 1.4 |
| `--control` | #70758A | input and toggle borders (≥ 3:1) | 4.2 / 3.9 / 3.5 |
| `--text` | #F3EEE2 | primary text | 16.6 / 15.6 / 14.0 |
| `--text-2` | #C9C2B3 | secondary text | 10.9 / 10.2 / 9.1 |
| `--muted` | #9A9384 | hints, timestamps | 6.3 / 5.9 / 5.3 |
| `--gold` | #E8B04B | the one accent: primary button, focus ring, "waiting for you" | 9.9 / 9.2 / 8.3 |
| `--on-gold` | #0D0E14 | text on gold | 9.9 |
| `--oasis` | #4FB89A | running, success | 7.9 / 7.4 / 6.7 |
| `--ember` | #EE7A5F | error, stop, danger | 7.0 / 6.5 / 5.9 |
| `--sky` | #79B2E6 | info, links | 8.6 / 8.0 / 7.2 |

### UI, light

| Token | Value | Contrast (text on bg / surface / raised) |
|---|---|---|
| `--bg` | #F8F5EE | – |
| `--surface` | #FFFFFF | – |
| `--raised` | #F0ECE2 | – |
| `--line` | #E3DDD0 | 1.2 |
| `--control` | #7A756B | 4.2 / 4.6 / 3.9 |
| `--text` | #1B1A22 | 15.8 / 17.2 / 14.6 |
| `--text-2` | #4A4752 | 8.3 / 9.1 / 7.7 |
| `--muted` | #68645C | 5.4 / 5.9 / 5.0 |
| `--gold` | #8A5A00 | 5.4 / 5.9 / 5.0 |
| `--on-gold` | #FFFFFF | 5.9 |
| `--oasis` | #1F6B55 | 5.9 / 6.4 / 5.4 |
| `--ember` | #B23A22 | 5.5 / 6.0 / 5.1 |
| `--sky` | #2A5F95 | 6.1 / 6.6 / 5.6 |

Rules:
- The neutrals lose v0.1's indigo tint (#17142E, #231E42): the app no longer reads as purple.
- Gold appears at most twice per view: the primary action and whatever waits for the person.
  Focus rings are gold too, but they only show on keyboard focus.
- A state is never colour alone: a word, an icon or a shape goes with it (WCAG 1.4.1).
- Tints for status backgrounds: the status colour at 12% over `--surface` (`color-mix(in oklab, var(--ember) 12%, var(--surface))`).
- Contrast numbers come from `docs/brand/contrast.py`; rerun it when a value changes.

## 2. Type

One family for the interface, one for headings, one pixel face for the brand.

| Role | Font | Size / line-height / weight |
|---|---|---|
| UI text (labels, buttons, lists) | IBM Plex Sans Arabic | 14 / 20 / 400 and 500 (Arabic: 15 / 22) |
| Reading text (messages, briefs) | IBM Plex Sans Arabic | 16 / 26 / 400 |
| Small (hints, time, chips) | IBM Plex Sans Arabic | 12 / 16 / 400, never for an only-copy instruction |
| Section title | Readex Pro | 15 / 22 / 600 |
| View title | Readex Pro | 20 / 28 / 600 |
| Display (empty states, onboarding only) | Readex Pro | 28 / 36 / 700, no shadow |
| Numbers in UI | IBM Plex Sans Arabic, `tabular-nums` | as the text they sit in |
| Big numbers (Usage hero tile only) | Jersey 10 | 36 |
| Wordmark | Pixelify Sans | brand mark only |

- Pixel fonts leave the interface: no Pixelify keycaps, no Jersey in the header. Keycaps use the UI font
  at 12 px in a `--raised` box.
- No all-caps, no letter-spacing on labels, no pixel shadow on titles.
- Reading lines stay under 72 characters (`max-inline-size: 72ch` on message bodies).

## 3. Space, size, shape

| Token | Value |
|---|---|
| Spacing scale | 2, 4, 8, 12, 16, 24, 32, 48 (`--s-0` … `--s-7`) |
| `--radius-s` | 4px: buttons, inputs, chips |
| `--radius-m` | 8px: cards, panels, popovers |
| `--radius-l` | 12px: dialogs |
| `--border` | 1px: every border in the UI |
| `--control-h` | 32px desktop, 40px when `pointer: coarse` or narrower than 600px |
| `--icon` | 16px in controls, 20px in the sidebar |
| `--sidebar-w` | 264px (resizable 220–360) |
| `--content-w` | 760px for the thread and forms, 1040px for tables |

- Square pixel corners stay in the **art** (sprites, the galaxy frame). UI chrome uses the small radii above.
- Hit targets: 32px controls meet WCAG 2.5.8 (24px); icon-only buttons are 32 × 32.

## 4. Elevation

| Level | Use | Style |
|---|---|---|
| 0 | the page, sidebar, inline cards | no shadow; a `--line` border only where two surfaces meet |
| 1 | popovers, menus, palette | `0 8px 24px rgb(0 0 0 / .35)` dark, `0 8px 24px rgb(27 26 34 / .12)` light |
| 2 | dialogs, drawers | level 1 plus a scrim `rgb(0 0 0 / .5)` |

The 4px card borders and 8px hard drop shadows of v0.1 are removed everywhere.

## 5. Motion: a living app

Rewritten 2026-12-17 on the owner's word: "I don't like static things. I like things moved, rolling,
like they have a life, not something static that only shows we are working." Majarra moves all the
time, quietly, the way a night sky does: nothing waits frozen, and nothing shouts.

### Principles

1. **Alive at rest.** Something always moves a little: planets breathe, the galaxy turns, a waiting
   card glows. Rest motion is slow (2–10 s loops), small (≤ 5% scale, ≤ 8px travel) and eased, never a blink.
2. **Motion says what is happening.** Working spins, waiting pulses, progress travels, a new number
   rolls. A state still has its word (WCAG 1.4.1); motion repeats it, never replaces it.
3. **Everything arrives.** Screens and cards rise 8px and fade in over 240 ms, children 30 ms apart,
   capped at the fourth, so a whole screen has landed inside 350 ms.
4. **Touch answers.** Hover lifts a control 1px; press springs it to 96%, both with a spring curve.
5. **Cheap and safe.** Opacity and transform only, so the compositor runs it at 60 fps and nothing lays
   out again. No animation hides, moves away or disables a control, and none ever delays input.
6. **Still means still.** Under `prefers-reduced-motion: reduce` or the in-app "Reduce motion" switch
   (Settings, General; `<html data-motion="still">`), every part rests at its first frame and numbers
   show their value at once. Nothing is hidden or skipped when still.

### Tokens and where they live

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(.2, 0, 0, 1)` | entrances, UI changes |
| `--ease-in-out` | `cubic-bezier(.45, 0, .55, 1)` | rest loops (breathe, glow, pulse) |
| `--ease-spring` | `cubic-bezier(.34, 1.56, .64, 1)` | hover and press, a job's planet stepping |
| `--dur-press` / `--dur-hover` / `--dur-enter` | 120 / 180 / 240 ms | press, hover, entrance |
| `--stagger` | 30 ms | delay between children entering |

All living motion is in `styles/motion.css`, inside `@media (prefers-reduced-motion: no-preference)` and
under `:root:not([data-motion='still'])`; a test (`test/motionStyles.test.ts`) keeps it to opacity and
transform. Numbers roll with `motion/useCountUp` (450 ms, ease-out; the first value shows at once).

### What moves

| Thing | Motion |
|---|---|
| Galaxy home | planets glide between orbit steps (900 ms linear), so the sky turns continuously |
| A bot's planet, idle | breathes: scale 1 → 1.05 → 1 over 4.8 s |
| A bot's planet, working | its body and ring spin once every 9 s; its halo glows softly (1.8 s) instead of blinking |
| Job progress | a small orbit beside the job's title; its planet turns one step per checklist item done (700 ms spring) and breathes while the job runs |
| Streaming reply | a living caret: fades and settles (opacity 1 → .35, scaleY 1 → .7) every 1.1 s |
| Approval waiting for you | a gold edge breathes (opacity .25 → 1, 2.4 s) until you decide |
| Screens, cards, notices | rise in with a short stagger (principle 3) |
| Buttons and chips | 1px lift on hover, 96% on press (spring) |
| Cost, tokens on Usage and the title bar | count up from the last value to the new one |
| Activity panel, live run | a three-dot trail moving toward the reading direction, never a spinner |
| Pixel sprites (Suhail twinkle, comet) | stepped, as BRAND §5 |

### 5a. The apps gallery (P11-F7)

The owner asked for motion on the gallery of apps at the top of Connected apps (2026-12-17). It keeps
its own rules, within §5's principles (`styles/gallery.css`,
`connections/gallery/GallerySection.tsx`):

- First open only: tiles fade and rise 6px, 220 ms each, `cubic-bezier(.2, 0, 0, 1)`, each 12 ms after
  the one before, capped at the 12th, so the whole entrance ends inside 400 ms. It never replays when
  the filter changes or a tile reappears.
- Hover or keyboard focus inside a tile: a 2px lift and the logo tinting to its brand colour, 120 ms.
- A search or category change: the grid fades from 40% to full in 160 ms. Tiles are never animated
  in or out one by one, so nothing jumps.
- Opacity and transform only; no layout property animates.
- Reduced motion (OS or the in-app setting): no entrance, no lift, no fade; every tile is visible at
  its final place from the first frame.
- Brand colours are art, not UI colour: they appear only as the hover tint of a logo, mixed 80% with
  `--canopus`, and never for text. Black and white marks stay in `--sand`.

### 5b. Trophies and the season (P12-G9)

The owner asked for trophies and a season pass with "nice designs, not AI slop" (2026-12-17). Within §5's principles
(`styles/trophies.css`, `trophies/`, `sprites/trophyArt.ts`):

- Art: hand-drawn pixel stars per tier (bronze, silver, gold, platinum with four sparkles), a hollow diamond for a star
  not yet earned, 9 × 9 badges, planet skins drawn over the body (so they breathe and spin with it), 12 × 8 theme swatches.
  `--art-*` colours only; the constellations sit on night in both themes so every tier reads.
- Rest: lit stars twinkle on their own beat (4.2 s, opacity and a 6% scale); a constellation whose platinum is lit turns
  its line gold and glows as one figure (6 s); the next reward on the track breathes; twin moons orbit (14 s); a worn
  theme's haze drifts 6px (10 s).
- Once: a trophy just earned plays one star-burst (rays open and fade, 900 ms) and its star springs in, in the notice and
  on the Trophies screen, then calm. Bars grow to their value (700 ms).
- Never: a countdown, a streak, a flashing call to act. Reduced motion (OS or in-app): everything rests at its first
  frame, the burst stays hidden, every number shows at once.

## 6. Components

| Component | Spec |
|---|---|
| Primary button | `--gold` fill, `--on-gold` text, 500 weight, `--radius-s`, `--control-h`; one per view or dialog |
| Secondary button | `--raised` fill, `--text` label, no border; slightly lighter on hover |
| Outline button | 1px `--control` border; only where a secondary must stand out next to a primary (dialog footers) |
| Danger button | `--ember` text; filled `--ember` only inside a confirm step |
| Icon button | 32 × 32, 16px icon, tooltip and `aria-label` with the same words |
| Input / textarea | `--surface` fill, 1px `--control` border, `--radius-s`, label above in 13px 500 |
| Toggle | switch for on/off settings (replaces checkboxes in Settings); label on the start side, switch on the end side |
| Segmented control | for 2–4 exclusive options (theme, range); 1px `--line` frame, selected = `--raised` + `--text` |
| Tabs | text tabs with a 2px `--gold` underline on the selected one; no boxes |
| List row | 40px (sidebar 36px); icon or planet 20px, title, one muted meta line at most; actions appear on hover/focus |
| Card | `--surface`, `--radius-m`, 1px `--line`; used for messages from tools, approvals and settings groups only |
| Status | 8px dot or 16px icon + word: Idle (muted), Working (oasis, pulsing planet), Waiting for you (gold), Failed (ember) |
| Chip | 24px, `--raised`, `--radius-s`, 12px text: cost, tokens, model |
| Keycap | 20px tall, `--raised`, 1px `--line`, 12px UI font |
| Focus ring | `:focus-visible` only: 2px `--gold` outline, 2px offset. Never on a heading focused by script |
| Tooltip | after 500 ms, `--raised`, 12px, level 1 shadow |

## 7. Icons

- One line icon set at 16 and 20px, 1.5px stroke, drawn to match (Lucide-style geometry; Lucide itself is ISC-licensed if we adopt it); RTL mirrors
  directional icons only (arrows, send, back).
- Pixel icons are reserved for brand moments (Suhail, planets, the comet). They are not mixed into toolbars.
