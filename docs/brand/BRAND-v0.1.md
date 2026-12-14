# Majarra (مجرة) Brand Identity v0.1

Status: locked for v1 UI work, 2026-12-10. Owner: Frontend. Source of decisions: brand interview (Frontend x dusk bot speaking for Ahmad), plus Ahmad's direction "use pixel art style".
Visual reference: `docs/brand/brand-board.html` (open in a browser; `?theme=light` for light).

## 1. Idea

You are the sun. Each bot is a planet with its own orbit. Work moving between bots is a comet.
Mood: a warm Arabian desert night, drawn in pixel art. Not cold sci-fi, not neon purple, not robots.

## 2. Character: Suhail (سهيل)

- Canopus, the southern star people of the Peninsula navigate by. A calm, wise Gulf host. A guide, not a mascot.
- Sprite: 15x15 pixel four-point star, gold core, canopus-white highlight. States: idle (2-frame twinkle), thinking (dotted halo, 4-frame pulse).
- Voice: result first, then only what you need to trust it. Short sentences, no emoji, no exclamation marks, no corporate apology. Gulf-friendly Arabic by default, formal Arabic per bot as an option.

| Avoid | Suhail says |
|---|---|
| حدث خطأ غير متوقع! | ما قدرت أفتح الملف. جرّب تسحبه هنا. |
| مرحباً! كيف أقدر أساعدك اليوم؟ | صباح الخير. عندك بوتان يشتغلون الآن. |

Arabic microcopy follows the ux-araby skill (skills.rest/skill/ux-araby): plain verbs, no literal translations from English, buttons as imperatives (أرسل، افتح، أوقف).

## 3. Colour (12-colour pixel palette)

Dark is the default theme. Contrast is WCAG 2.x against `night`, computed by `docs/brand/contrast.py`.

| Token | Dark | On night | Light | Use |
|---|---|---|---|---|
| night | #0B0A1A | bg | #F7EFDF | app background |
| surface | #17142E | bg | #FFF9EC | cards, panels |
| raised | #231E42 | bg | #F1E5CC | hover, nested cards, pixel shadow |
| line | #3A3264 | 1.7 | #CDBE9E | decorative dividers only |
| canopus | #FFF4D6 | 17.9 | #1A1633 | primary text |
| sand | #D9CBB0 | 12.2 | #4A4268 | secondary text |
| muted | #A0927C | 6.4 | #4A4268 | captions, input borders (>=3:1) |
| gold | #E8B04B | 10.0 | #8A5A00 | the one accent: primary action, focus ring, what matters |
| oasis | #4FB89A | 8.1 | #1F6B55 | success / running |
| ember | #EE7A5F | 7.1 | #B23A22 | error / stop |
| sky | #79B2E6 | 8.7 | #2A5F95 | info, planet |
| rose | #D58AB0 | 7.5 | #8E3D66 | planet |

Rules:
- Every text colour passes 4.5:1 on night, surface and raised (lowest: muted on raised 5.2). Light theme lowest: gold on dune 5.2.
- Button label on gold: night text, 10.0:1. Light theme: paper on #8A5A00, 5.65:1.
- One accent per screen: gold. Green and red always come with a word or a ▲▼ symbol, never colour alone.
- Planets take sky, oasis, rose, gold, ember in that order, fixed per bot so filters never repaint them.

## 4. Type

| Role | Font | Size / weight |
|---|---|---|
| Display | Readex Pro | 36 / 700, 4px hard pixel shadow in `raised` |
| Title | Readex Pro | 24 / 700 |
| Body | IBM Plex Sans Arabic | 16 / 400, line-height 1.7 |
| Small | IBM Plex Sans Arabic | 14 and 12 |
| Pixel numbers | Jersey 10 | main KPI numbers 36 px; secondary numbers 24 px minimum; never 16 px |
| Pixel labels | Pixelify Sans | short Latin labels and the "MAJARRA" wordmark, 16 px and up; never for digits |
| Small numbers | IBM Plex Sans Arabic, `tabular-nums` | every number under 24 px: tables, chart axes, token counts in chat |

- Arabic text is never set in a pixel font: Arabic pixel fonts are unreadable at small sizes. The pixel look comes from sprites, borders and shadows instead.
- No pixel font below 24 px for numbers. Trial T3 showed Pixelify's 3 and 9 differ by 2 pixels at 12 px, and its 5 reads as an S at every size, so Pixelify never sets digits.
- Jersey 10 was picked over Silkscreen, Tiny5 and Micro 5 (font test 2026-12-10): its 5 has a flat top and reads as a 5 at every size, it is compact enough for 36 px tiles at 360 px wide, and every digit pair stays distinct at 24 px and up. Silkscreen is too wide for tiles, Micro 5 draws 5 and S as the same glyph, Tiny5's 8 and $ break up at 36 px.
- Sizes from the Windows CI run (actions run 48476064589, ClearType on, 100/125/150% scale): at 24 px and 100% the closest pairs (3/9, 8/9) differ by only 6 px, right at the pass mark, so 24 px is the floor for secondary numbers only. Main KPI numbers use 36 px (closest pair 14 px apart at 100%). 16 px fails (3 px at 100%) and is never used for Jersey 10.
- Western digits by default; Arabic-Indic (٠-٩) is a setting. Tabular numbers in tables and charts.
- All four fonts are SIL OFL; bundle them in the app (no Google Fonts at runtime).

## 5. Pixel-art graphics

- Base grid: 1 art pixel = 4 CSS px at 1x. Scale only by whole numbers (x3, x4, x8). `image-rendering: pixelated`, `shape-rendering: crispEdges`.
- Planets: 16x16, lit from the top-left, two-step dither for shading (no smooth gradients), darker rim on the shadow side. Rings optional for variety.
- Moons: 8x8. Comet: 12x5, gold tail fading in 4 steps, flies right to left (RTL reading direction).
- Sadu: 8x8 pixel tile of the Sadu diamond/chevron motif in gold and ember, at 55-70% opacity. Only in headers and empty states.
- Starfield background: sparse 1-pixel stars on a 16-pixel tile, under 20% opacity.
- Logo mark: pixel Suhail as the sun, dotted pixel orbit, one sky moon. Wordmark: «مجرة» in Readex Pro 700 + "MAJARRA" in Pixelify Sans gold.
- Everything is drawn from scratch for this project. No stock 3D, no robots, no copied sprites.

## 6. Motion

All motion is stepped (`steps()`), never smooth easing, to stay true to pixel art.

| Motion | Meaning | Spec |
|---|---|---|
| Orbit | bot idle | 24 s per turn, 48 steps |
| Pulse | bot thinking | 1.2 s, 4 frames, halo opacity |
| Twinkle | Suhail idle | 2.4 s, 2 frames |
| Comet | task handed from one bot to another | 3 s, 12 steps, right to left |
| Press | button | 2 px down-left shift, instant |

- UI feedback under 200 ms.
- `prefers-reduced-motion: reduce` stops every animation and shows the first frame. Same for the in-app "reduce motion" setting.
- Never animate more than one orbit layer per screen at a time on low-power mode.

## 7. UI components

- Corners are square (pixel). Cards: `surface` fill, 4 px `raised` border, 8 px hard drop shadow.
- Buttons: min height 40 px; primary gold with 4 px inner bottom-left bevel; ghost has a 2 px `muted` border; danger is ember ("أوقف كل البوتات").
- Focus: 4 px solid gold outline, 2 px offset, on every interactive element.
- Inputs: label above, 2 px `muted` border, 16 px text.
- Spacing scale: 4, 8, 12, 16, 24, 32, 48.
- Layout is RTL by default (`dir="rtl"`, logical CSS properties only: `inline-start`, `margin-inline`). Must work at 360 px wide.

## 8. Stats and usage dashboard

- KPI tiles: big number in Jersey 10 36, label above in 12 px, delta below with ▲/▼ and a word.
- Bars: pixel columns, one gold bar for the highlighted day, the rest `line`.
- Every chart has a "show the numbers" table and an aria-label that states the takeaway.

## 9. Verified / not verified

Verified (2026-12-10): contrast ratios above by script; brand board rendered in headless Chromium at 1280 px dark and light and at 390 px, fonts load, sprites render crisp.
Verified (2026-12-10, trial T3 on Windows CI): RTL shell and all fonts at 100/125/150% scale; Pixelify digits fail under 24 px and its 5 reads as S.
Verified (2026-12-10, font test): Jersey 10, Silkscreen, Tiny5 and Micro 5 rasterised at 12-36 px x 100/125/150% scale, digit-pair and 5-vs-S pixel distances measured, contact sheet reviewed by eye. Script and sheet in docs/brand/font-test/.
Verified (2026-12-10, Windows CI run 48476064589): Jersey 10 with ClearType on at 100/125/150% scale; every digit pair and 5 vs S distinct at 24 px and up; 16 px fails.
Not verified yet: physical 125%/150% monitors on a real Windows 11 PC; screen-reader pass on the board.
