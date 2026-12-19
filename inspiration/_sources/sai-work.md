# Sai — Your first (robo)secretary (Simular AI)

- URL: https://www.sai.work/
- What it is: marketing site for "Sai", a computer-using agent that runs a fleet of autonomous computers (Simular AI)
- Capture status: ok (Playwright, 1440x900, 3 screenshots; cookie bar visible)

## Typography
- Display: **`Adamina` serif** (400) — h1 "Meet Sai, your first (robo)secretary" ~95px with +0.95px tracking; h2 48px — a warm, literary serif for the whole product voice.
- Body/UI: `Manrope` (200–800) 20px/400; mono: `JetBrains Mono` loaded.
- Wordmark ">K sai" — terminal-prompt glyph fused into the logo ("by SIMULAR" subscript).
- Micro-labels: nav items small sans; "API NEW" chip.

## Colours
- Canvas: pale warm off-white `rgb(249,250,245)` #F9FAF5 (vars --bg family #F5F6F1/#EFEFED); ink `rgb(26,26,30)` #1A1A1E; muted `rgb(102,103,109)`.
- Accent: **vivid green `rgb(22,211,66)` #16D342** (--accent-sand) — NEW chip, chart bars, deltas; soft tint rgba(22,211,66,0.1).
- Imagery palette: deep forest greens, walnut browns, bone white — nature photography drives the palette.
- Dark cards: #0C0C0C / #0B0B0D.

## Shapes & surfaces
- Medium radii (12–26px, 50% circles); floating white card chart on photo bands.
- Hero: **full-bleed blurred forest photograph** with two butterflies — one photoreal (bone-white wings) on the left, one rendered in **ASCII/character stipple** on the right — nature vs computation.
- Photo-texture cards (green snake-skin weave, walnut + retro flip-clock product shot with pixel digits).
- Green-tinted shadow under chart card: `rgba(22,211,66,.3) 0 14px 46px -26px` (from CSS).
- `brightness(0) invert(1)` filter — logo color-flip trick.

## Layout
- Translucent nav over the photo hero; wordmark left, links + NEW chip, Discord icon + "Try Sai" pill.
- Hero: serif headline centred over bokeh forest, dual butterfly flanking the text, 2-line deck, white pill CTA.
- Alternating: serif-copy-left / product-visual-right inside green photo bands; KPI chart card floating on the band; then split row (dark texture card + clock photo card) → big centred serif "Why Sai".

## Motion & animation
- No GSAP/WebGL — but **a huge bespoke keyframe set** (CSS modules): `bfFloat` (butterfly float), `rowIn`, `checkPop`, `livePulse`, `stepIn`, `spin`, `trendReveal`, `dotPop`, `tokGrow`, `bubbleUp`, `liveMove`, `liveClickPulse`, `liveTargetPulse`, `appIn` — an animated "playground" demo: the hero literally shows Sai working (steps check in, tokens grow, a live cursor pulses/clicks).
- Button transition `opacity 0.15s, color 0.6s cubic-bezier(0.16,1,0.3,1)`.

## Characters & illustration
- Butterflies (photo + ASCII twin) as the mascot-motif; product photography with a retro digital clock (pixel digits as wink to pixel art).
- "Watch your Sai computers work" section implies multi-machine views.

## Data visualisation & dashboard parts
- Run-cost chart: green bars declining per run vs dashed "industry average" line; KPI "**13,600 tok** current run cost / **-91%** vs. industry average" — cost-per-run as the hero metric.
- Headings hint at: a Sai-computers watch view, scheduling/reliability, mobile steering, "Sai World".

## Copy & voice
- "Meet Sai, your first (robo)secretary"
- "For ambitious multitaskers, Sai runs autonomous computers to offload the endless screen tasks that devour your day."
- "Free your team from the busywork. The work that nobody on your team should be doing by hand. Sai runs it 24/7."
- "Reliability with cost-efficiency" — calm, benevolent, office-staff framing.

## Standout details
- **Photo-real vs ASCII butterflies** — one image says "organic worker, machine rendered" — a strong concept trick for bot characters.
- Serif-secretary voice ("robosecretary") — casting the agent as a role, not a tool.
- Forest-photo hero + pale paper UI = organic + computational duality.
- Token-cost chart with "-91%" — proving efficiency in the hero metrics.
- Animated playground keyframes — the product demos itself working (cursor pulses, steps pop).
- Pixel-digit clock photo — subtle pixel heritage inside a grown-up aesthetic.

## Screenshots
- img/sai-work-1.jpg — hero (butterflies over forest, serif headline)
- img/sai-work-2.jpg — cost-efficiency chart card on green band
- img/sai-work-3.jpg — "busywork" split cards + Why Sai
