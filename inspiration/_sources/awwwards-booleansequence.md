# BooleanSequence (Awwwards SOTD listing)

- URL: https://www.awwwards.com/sites/booleansequence
- What it is: Awwwards Site of the Day (7.35/10, listed Dec 18) for "booleanSequence" — a generative installation site by Nice Underground built on two values / "three alphabets, one rule, a modern yin and yang"
- Capture status: **partial** — live site unreachable (returns Forbidden to headless/curl; booleansequence.com/.xyz don't resolve). Evidence below is from the awwwards page (read via text proxy) + the three awwwards asset images in img/.

## Typography
- Giant display grotesk "boolean Sequence" — bold sans with tight spacing, lowercase "boolean" + capital "S", stacked across the lower viewport (sampled from images; looks like a Helvetica-Now-style grotesk).
- Tiny monospaced/mono-caps UI labels: "+/-", "0 / 1", "pause", "scroll", "NICEUNDERGROUND / GENERATIVE VISUALS" tag chips, "CLICK THE FIELD TO SEND A WAVE THROUGH IT".
- Oversized outlined "0 / 1" numerals as a settings-panel feature; footer caption "contrasts that swap places, ▪ never merge".

## Colours
- Strictly two-colour system per variant (the whole concept): **blue on white** (`<`/`>` chevron cells, sampled ≈ #2233EE Klein-blue) and **red on black** (`+`/`-` cells, sampled ≈ #FF1100 on #000).
- Mobile settings panel exposes TRUE / FALSE colour pickers (red vs blue swatches) — the palette is literally configurable boolean states.
- Awwwards tagline mentions "2-color palette".

## Shapes & surfaces
- The entire field is a **cellular-automaton grid of ASCII glyphs** — `<`, `>`, `+`, `-`, `\`, `/` characters tiled in rows; cells flip state to form solid blocks vs. sparse noise.
- Tag chips are small bordered rectangles; controls are monospace text buttons with `[+/-]` `0/1` `></<` `II pause` glyphs — pure textmode chrome.
- Mobile view wraps the field in a rounded-corner panel card; sliders and swatch toggles below.

## Layout
- Full-viewport generative field; chrome pinned to edges: wordmark top-left pill, tag chips under it, control cluster top-right (+/-, 0/1 counter, glyph-set switch, pause), side-rail counter, "scroll" bottom-left, caption bottom-right.
- Headline anchors bottom-centre; "A modern yin and yang. Two values, nothing else." float-card right side.
- Mobile: three states shown — field view, big `0/1` page with a "monitor 2 / fullscreen" framed viewport, and a full settings sheet (VALUES TRUE/FALSE colour toggles, NOISE GRAIN 46 slider, CELLS ACROSS 18 slider, live badge).

## Motion & animation
- Core interaction: **"click the field to send a wave through it"** — click propagates a state-flip wave across the cell grid; cells animate between the two alphabets.
- Pause control implies a running automaton; "live" badge on mobile.
- Element videos on the awwwards listing confirm continuous generative motion (wavefronts flipping glyph states).
- No library info available (live site blocked).

## Characters & illustration
- No characters — the glyph field itself is the artwork; identity is pure text-as-image.

## Data visualisation & dashboard parts
- Settings/control surface is effectively a tiny dashboard: true/false swatches, two labelled sliders with numeric readouts, monitor selector, fullscreen toggle — a nice compact "instrument panel" reference.

## Copy & voice
- "A modern yin and yang. Two values, nothing else."
- "Click the field to send a wave through it."
- "Contrasts that swap places, never merge."
- Tone: conceptual, aphoristic — the copy is the spec of the artwork.

## Standout details
- The site IS one algorithm: two alphabets (`<>` vs `+-` glyph sets), one rule — generative art as the whole brand.
- Click-to-send-wave interaction makes the visitor the input.
- TRUE/FALSE colour pickers = user-configurable theme states — a neat model for Majarra's "sun/planet" state theming.
- Textmode chrome (ASCII buttons, mono counters) — UI built from the same alphabet as the art.
- Giant stacked "boolean Sequence" wordmark floating on the living field.

## Screenshots
- img/awwwards-booleansequence-1.jpg — blue/white desktop field + chrome (awwwards asset)
- img/awwwards-booleansequence-2.jpg — red/black variant field
- img/awwwards-booleansequence-3.jpg — mobile trio (field, 0/1 monitor, settings sheet)
