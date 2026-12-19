# Readymag on TikTok

- URL: https://readymag.com/readymag/tiktok/
- What it is: Readymag marketing/showcase page — stacked product-feature cards over a darkened collage backdrop
- Capture status: ok (Playwright, 1440x900, 3 screenshots; cookie bar visible)

## Typography
- Body/UI: system stack (-apple-system/Segoe/Roboto) at 12px/500.
- Display fonts loaded via @font-face: `Graphik` 400 (main UI voice), `Ohno Casual` 500, plus several `custom_*` families (Readymag-hosted fonts).
- Feature headlines inside cards are big rounded sans ("Design bold websites"), copy ~16px in a serif-ish fallback on some elements (button computed `Times New Roman` — likely a styled fallback, not meaningful).
- Step labels are circled numerals ①②③④.
- No Arabic font observed.

## Colours
- Card surfaces: white #FFFFFF on a dark, dimmed photo/video collage backdrop (sampled).
- Accent blue text `rgb(16,50,207)` #1032CF (from CSS) — links/labels.
- CTA yellow (sampled from screenshot) ≈ #FFCC00; "Sign up" orange ≈ #FF5A1F-ish; cards in pink ≈ #F2A0C4, lime/chartreuse ≈ #D4E422, sky blue ≈ #8FB8F8 (all sampled).
- Nav pills: white/grey translucent; cookie bar dark.
- Inside the product-UI screenshots: green/teal selection states, orange-red bars.

## Shapes & surfaces
- Big soft cards: 32px radii, floating over the backdrop with no visible shadow — separation by brightness.
- Nav is a row of separate white pills (each item its own capsule), not one bar — radii ~60px/full.
- Inner UI screenshots keep tiny radii 6–12px (real product).
- Backdrop: fixed video/collage dimmed ~50%, content cards scroll over it.

## Layout
- Centered floating nav cluster: 5 pills + separate Log in / Sign up (orange).
- The page is a vertical stack of alternating-centre feature cards (white 32px), each = headline + product-UI screenshot, with circled step numbers ①–④ down the left edge.
- Full-bleed showcase imagery behind/around cards (portfolio collage of Readymag-made sites).
- Final beat: giant lime card "Make your thing" + footer.

## Motion & animation
- No JS animation library or CSS keyframes detected in extraction — motion is likely Readymag's runtime (their sites are animated via the editor; not detectable here).
- Scroll-over-backdrop parallax feel from the fixed collage; hover states on pills (observed in CSS `A:all`).

## Characters & illustration
- No mascot. Imagery = real screenshots of the Readymag editor (font grid "Ag Ag Ag", presets colour circles, hover-effects panel) + portfolio collages of client sites — maximalist mix of photography, fashion shots, zine scans.

## Data visualisation & dashboard parts
- Product-UI shots show: font-picker grid, preset colour swatches (big flat colour circles), inspector panel with Horizontal/Vertical tabs, numbered slider values (78 / 42) — editor chrome, not dataviz.

## Copy & voice
- "Design bold websites"
- "Typography you'd love — Use our free library or upload a custom font"
- "Presets that get you — Save time with combos prepped for your aesthetic"
- "Hover effects — Cast the hover spell" / "Thumb-friendly layouts" / "Make your thing"
- Tone: playful, second-person, design-culture slang ("serve looks and meaning").

## Standout details
- Nav as a cluster of independent pills, each menu item its own capsule — instantly recognisable.
- Feature cards = headline + REAL editor UI screenshot, tilted free-form composition over dimmed collage.
- Circled step numbers ①②③④ as a vertical guide rail.
- Loud flat card colours (lime, pink, sky, yellow) — the "fun" is all in surface colour, zero ornament.
- Copy voice is casual/witty ("Cast the hover spell") — product confidence through jokes.

## Screenshots
- img/readymag-tiktok-1.jpg — hero card "Design bold websites" over dimmed collage
- img/readymag-tiktok-2.jpg — feature stack (font picker, presets) with step numbers
- img/readymag-tiktok-3.jpg — hover-effects card + lime "Make your thing" over collage
