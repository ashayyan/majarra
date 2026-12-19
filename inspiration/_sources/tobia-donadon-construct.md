# Tobia Donadon — Construct guide: "Set up the tools"

- URL: https://www.tobiadonadon.com/projects/construct/material/guides/set-up-the-tools
- What it is: personal site / guide page — practical guide to installing a coding agent ("a blank machine to a working agent")
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `hostGrotesk` variable 300–800 — h1 "Set up the tools" at 64px/**300** (light, −1.4px tracking); h2s 30.4px/300 with numbered words ("One. The terminal", "Four. The step everybody skips") — numbers as section names.
- Body 20.8px/400 lh ~29.5px — large, comfortable docs text.
- Also loaded: `Caveat` (handwriting, 400/700 — marginalia?), `Satoshi`, plus `serif`/`condensed` faces (from @font-face).
- Micro-caps eyebrow "GUIDE · 3 MIN · ANYONE"; callout labels "READ THIS WHEN", "WATCH OUT", "IN THIS ORDER".
- No Arabic font observed.

## Colours
- Warm paper `--background: #faf8f2`; ink `#0a0a0a` headings; body text actually **deep navy `rgb(11,31,58)` at 62–82% opacity** — off-black reading ink (from CSS).
- Accent: **clay/vermilion `rgb(206,70,49)` #CE4631 / text `#B93A26`** (--accent-clay, --accent-clay-text) — rules, callout borders, "Plans" button (`rgb(245,80,26)` #F5501A).
- Sky accents in vars: `--accent-sky #38bdf8`, `--accent-mist #cfe9ee`, `--accent-deep #083344` (aurora palette for other pages).
- Code blocks: panel `rgba(11,31,58,.02–.035)` — tinted wash, not grey (from CSS).

## Shapes & surfaces
- Pill-mania: every nav element a capsule (huge 33M px radius values = true pills) — floating center nav pill, "← Guides" dark pill, clay "Plans" pill, "Account" pill.
- Callouts = left hairline border + micro-caps label (thin red rule for WATCH OUT).
- Pull-quote = centred large light text with a short clay underline rule — em-dash-as-ornament.
- Hairline-divided list rows ("What you can ignore for now").
- Minimal shadows; blur(8–16px) backdrops on floating pills.

## Layout
- Three-zone floating chrome: left "← Guides" pill, centred nav pill (Home/Projects/Thoughts), right "Plans" + "Account".
- Single-column article (~640px) on paper: eyebrow caps → big light title → 2-line deck → clay rule → "READ THIS WHEN" callout → prose → ordered "IN THIS ORDER" table → sections "One./Two./Three./Four." with code blocks → pull-quote interludes → plain list section → "Keep thinking."
- Generous vertical rhythm; ~6,344px scroll.

## Motion & animation
- Keyframes inventory (site-wide): `aurora-drift-a/b/c/d` (ambient aurora blobs — likely home/project pages), `page-rise`, `trail-pop`, `vf-drift`, `shelf-lock-flash`, `material-cell-in`, `lx-in/lx-fade/lx-pulse`, `rm-stream`, `rm-bar`, `ad-drift` — a deeply animated site elsewhere; the guide page itself is nearly still.
- Fast utility transitions: `color/background-color 0.15s cubic-bezier(0.4,0,0.2,1)`.
- No GSAP/WebGL detected.

## Characters & illustration
- None on this page — typography and callout rules carry it. (Caveat font implies handwritten annotations elsewhere.)

## Data visualisation & dashboard parts
- None — but its callout taxonomy (READ THIS WHEN / WATCH OUT / IN THIS ORDER) is a reusable documentation pattern for onboarding flows.

## Copy & voice
- "A blank machine to a working agent, in the order that avoids the wasted hour."
- "You do not have a workflow yet. That is the problem."
- "Everything you leave out of that file is something you will type forty times."
- "Do not install a second agent on day one."
- Tone: blunt, mentor-plain, zero hedging — reads like advice from a person, not docs.

## Standout details
- Numbered-word headings ("Four. The step everybody skips") — ordinal as personality.
- Floating three-pill chrome with a bright clay "Plans" CTA — every control a capsule.
- Navy-ink body text (not pure black) on warm paper — softer, more printed feel.
- Aurora-drift keyframes + clay accent = warm/cool palette system worth stealing for sun/galaxy.
- Pull-quote breaks inside instructional text — editorial cadence.
- Micro-caps metadata "GUIDE · 3 MIN · ANYONE" — scope expectations up front.

## Screenshots
- img/tobia-donadon-construct-1.jpg — article head (nav pills, title, callouts)
- img/tobia-donadon-construct-2.jpg — mid-article (code block, WATCH OUT callout)
- img/tobia-donadon-construct-3.jpg — pull-quote + list section
