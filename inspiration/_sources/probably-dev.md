# Probably — The Data Robot

- URL: https://www.probably.dev/
- What it is: landing page for a local-first AI data-analysis desktop app ("secure, local app for accurate data analysis using natural language")
- Capture status: ok (Playwright, 1440x900, 2 screenshots)

## Typography
- Display/headings: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace` (from computed CSS) — h1 at 60px / 700, letter-spacing −3px (tight, condenses the mono), h2 at 48px / 700.
- Body: `"Space Grotesk"` (from document.fonts, weights 300–600 loaded), body copy ~24px / 300, line-height 32px.
- Buttons/labels: same ui-monospace stack, 12px, text-transform uppercase — small mono "tech labels" (`/// FEATURES`, `PUBLIC PREVIEW 0.1`).
- KaTeX math fonts loaded (@font-face) — real math rendering inside the product demo.
- No Arabic font observed.

## Colours
- Background: `rgb(10,10,10)` / #0A0A0A (from CSS, html). Near-black, slightly warm.
- Primary text: `oklch(0.967 0.001 286.375)` ≈ #F4F4F5 zinc-100 (from CSS). Secondary: oklch(0.705 0.015 286) ≈ zinc-400.
- Card/surface: translucent dark `oklab(0.21 … / 0.8)` over black; hairline borders at white 5% (`oklab(0.999 … / 0.05)`).
- Accents (Tailwind v4 palette vars, from CSS): amber-400 `oklch(82.8% .189 84.4)` ≈ #FBBF24 (the `/// FEATURES` label, check marks), purple-500 `oklch(62.7% .265 303.9)` ≈ #A855F7 (constellation lines, icons), cyan-400 ≈ #22D3EE, emerald-300 ≈ #6EE7B7, orange-600 ≈ #EA580C — each icon/role gets its own accent.
- Sampled from screenshot: constellation lines are dim violet/indigo; bold-inline emphasis inside body copy is pure white against grey text.

## Shapes & surfaces
- Radii: 8px and 16px cards, plus full pills (~9999px chips like "PUBLIC PREVIEW 0.1").
- Thin 1px hairline borders on cards; no visible drop shadows — depth comes from translucency + glow.
- Backdrop blur 8–12px on overlays; `drop-shadow` glow filter on logo; big `blur(60px)` ambient blobs.
- Signature surface: animated constellation/plexus network (nodes + connecting lines) filling the whole page behind content — vector-thin violet lines on black.

## Layout
- Fixed top nav: small logo mark + "PROBABLY" wordmark left, "DOCS ↗" pill button + hamburger right.
- Centered hero: version chip, huge mono h1, one-line value prop with bold keywords, then a checklist of 4 benefit lines (✓ in amber).
- Sections labelled with `/// SECTION` mono-orange eyebrows; content in 2-col card grid (feature cards ~equal width, generous internal padding, icon top-left).
- Medium density, large vertical whitespace; cards in a 1160px-ish centered container.

## Motion & animation
- WebGL/canvas constellation background animates continuously (custom keyframes: `soft-pulse`, `blink`, `scanMove`, `blockPing`, `turnGreen`, `spin`, `ping`).
- Astro view-transition keyframes present (astroFadeIn/Out, astroSlide*) — Astro site with view transitions.
- Elements glow/pulse (`#f1-glow-filter`); hover transitions are `all` (untyped).
- No GSAP/Lenis/Three detected — hand-rolled canvas + CSS keyframes.

## Characters & illustration
- No mascot. Iconography: small outline icons with per-card accent colour inside rounded-square chips; plus small inline SVG diagrams per feature (chip circuit, source nodes, spreadsheet grid, orbit/tree diagram, radial "solar-system" orbit diagram for roles).

## Data visualisation & dashboard parts
- Feature cards show mini-viz: a node-tree, a radial orbit diagram mapping roles (CEO / Data Scientist / Engineer as orbiting nodes), spreadsheet/table glyph. KaTeX fonts imply rendered formulas in product shots (not visible above fold).

## Copy & voice
- "THE VERIFIABLE DATA AGENT" — headline verbatim.
- "Probably is a **secure, local** app for **accurate data analysis** using natural language"
- "Explores and reports quickly over billions of rows" / "Determines verifiable answers to any data question, just ask"
- Tone: terse, confident, technical; verbs first; no exclamation.

## Standout details
- Whole-page animated constellation field = instant "network/galaxy" read; directly stealable for the solar-system theme.
- Mono display face at −3px tracking feels like a terminal — strong "engineering" voice.
- `/// FEATURES` triple-slash orange eyebrow labels.
- Checklist hero with amber ✓ marks instead of a CTA button.
- Radial orbit diagram used to explain *roles* — a literal "users orbit the product" visual.
- Card icons each get a distinct accent colour inside a hairline chip.

## Screenshots
- img/probably-dev-1.jpg — hero + start of features
- img/probably-dev-2.jpg — feature card grid (orbit diagram card bottom right)
