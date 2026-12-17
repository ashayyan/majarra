# STYLE.md — Majarra visual tokens v2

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

## 5. Motion

| Kind | Rule |
|---|---|
| UI (open, close, hover, select) | 120 ms, `cubic-bezier(.2, 0, 0, 1)`, opacity and transform only |
| Pixel sprites (Suhail twinkle, planet pulse, comet, orbit) | stepped (`steps()`), as BRAND §5 |
| Streaming caret | stepped blink, 1 s |
| Reduced motion (OS or in-app) | everything rests at its first frame; nothing stays hidden |

No entrance animations on views, cards or list rows. At most one sprite animates per view, except the
galaxy scene on Home.

### 5a. Exception: the apps gallery (P11-F7)

The owner asked for motion on the gallery of apps at the top of Connected apps (2026-12-17). This is
the only place the no-entrance rule is lifted, and only within these limits (`styles/gallery.css`,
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
