# Tirus — Voice notes to tasks, for client follow-ups

- URL: https://tirus.app/
- What it is: marketing site for an iPhone app that turns post-call voice notes into client tasks
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `"DM Sans"` variable (100–1000) everywhere — h1 80px/500, letter-spacing −2.4px; h2 48px/500; body 24px/**300** lh 33.6px (from CSS).
- Buttons 18px DM Sans; headline split into two measured lines ("One voice note after the call. / Every follow-up, sorted."), periods as brand signature.
- In-app preview type: SF Pro Text stack (secondary --font-app var).
- No Arabic font observed.

## Colours
- Canvas: warm off-white `rgb(248,246,240)` #F8F6F0; ink `rgb(22,22,22)` #161616; secondary grey `rgb(105,105,105)` #696969 (all from CSS).
- Accent purple `rgb(155,58,168)` #9B3AA8 — logo dot, "NOW ON THE APP STORE" ticker strip, connector lines.
- Rust/terracotta text accent `--accent-text: #a64900` (CSS var).
- Feature pastels (from CSS): pink `rgb(251,106,145)` #FB6A91, peach `rgb(255,192,160)` #FFC0A0, `rgb(59,130,246)` blue tailwind default in misc UI, light grey #E1E1E1.
- Pro pricing card: soft lilac/pink wash with the rock art peeking over the top edge (sampled).
- Halftone pastel gradient (pink→blue dot pattern) behind phone screenshots.

## Shapes & surfaces
- Extremely round: 999px pills, 24–40px cards, one 322px radius blob; 9–16px on small elements (radii list).
- Floating white nav capsule (logo, links, black Download pill, EN switcher) — detached from page edges.
- Layered soft shadows `rgba(22,22,22,.14) 0 10px 28px` + 1px hairline ring; inset white highlights on buttons (glass-ish gloss).
- **Hero motif: a desert-rock / boulder mound** in terracotta photographed rock with scattered tiny coloured square pixels embedded — "data in the mountain".
- Halftone-dither gradient panels behind iPhone mockups — retro-print texture.
- Blur filters 7–24px + saturate(1.6) — frosted/backdrop treatments (from CSS filters).

## Layout
- Floating capsule nav over cream canvas; purple ticker strip directly beneath it ("NOW ON THE APP STORE × Tirus-badge" repeating).
- Centred hero: giant two-line headline, 2-line deck, black App Store button + QR code ("On a computer? Scan to get it on your iPhone.") — then the rock mound rising behind the first product panel.
- Long scrolly story: interactive demo card with phone mini-player + transcript quotes + extracted tasks chips; copy-left / phones-right sections on halftone panels with caption chips ("Tap a task to hear the moment you said it").
- Pricing: two cards — Free (plain white, $0) vs Pro (pastel lilac, rock artwork, PRO tag, $9.99/mo).
- Scroll height ~10,150px.

## Motion & animation
- **Rive + WebGL canvas detected** — the interactive hero/demo is likely Rive-driven.
- Rich named CSS keyframes: `page-intro, page-leave, page-arrive, header-in, header-fade, line-wait, line-run, word-rise, load-up, rock-in, media-in, try-ring, m-draw, m-point` — word-level rise reveals, drawn connector lines ("line-run"), a `rock-in` entrance for the mountain, `try-ring` pulsing on the demo's "Tap to try".
- Transitions `all` on body/a/button.

## Characters & illustration
- Logo: circular cream-badge "T" monogram with purple orbit-ish dot — reads like a tiny planet emblem.
- The terracotta **rock/planet mound** with embedded colour pixels is the mascot/hero object — literal terrain-of-data.
- iPhone mockups on halftone backdrops; thin outline icons inside feature lists.

## Data visualisation & dashboard parts
- In-product UI shown: memo playback screen (project pill "Driftwood Café", waveform scrubber, playback controls, "From this memo" task extraction with owner + due-time chips), Tasks list grouped "Overdue / Today / This week / Waiting on others" with mood chips ("Cautious" on pink chip), owner avatars ("Me"), task↔quote linking via curved connector lines.
- Extracted-task rows: sentence text + owner avatar + mood/status chip — a nice model for bot-output cards.

## Copy & voice
- "One voice note after the call. Every follow-up, sorted."
- "Talk it through while it's fresh. Tirus turns it into tasks with owners and dates, filed under the right client. Your recordings stay on your iPhone."
- "Know what you owe, and what you're still waiting for." / "Client details live in your head, until they don't." / "Why I built Tirus" (founder voice).
- Tone: plain-spoken, mildly witty, privacy-first.

## Standout details
- The rock/planet hero object — a *place* metaphor rendered as photographed terrain studded with data pixels; directly relevant to Majarra's planet system.
- QR-code CTA beside the download button — solves the desktop→phone gap elegantly.
- Task extracted *from a quote* with a drawn connector line — great pattern for showing a bot's source.
- Mood/status chips ("Cautious") as ambient client state.
- Purple ticker strip + floating capsule nav = playful framing chrome.
- Big 300-weight body copy at 24px — airy editorial rhythm rare on app sites.

## Screenshots
- img/tirus-1.jpg — hero (headline, ticker, QR CTA, rock mound)
- img/tirus-2.jpg — demo card + "Know what you owe" phones on halftone
- img/tirus-3.jpg — pricing (Free vs lilac Pro card)
