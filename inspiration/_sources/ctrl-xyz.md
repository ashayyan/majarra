# Ctrl Wallet

- URL: https://ctrl.xyz/
- What it is: crypto wallet product site (note: product shut down Aug 2026 — a permanent notice banner sits on top; the design system underneath is intact)
- Capture status: ok (Playwright, 1440x900, 3 screenshots after dismissing the shutdown modal)

## Typography
- `"Tomato Grotesk"` everywhere (@font-face, many weights loaded 200–900) — modern grotesk, slightly condensed feel.
- Display h1 "Take Ctrl." at ~158px / 600, sentence case with a hard period; the word "Ctrl" has the logo mark embedded inline mid-word.
- Section headlines ~90–110px, tight, sentence case; body ~20px / 700 on a 24px line — heavy body weight is distinctive.
- Buttons/nav ~13.7px; no all-caps abuse — case is natural.
- No Arabic font observed.

## Colours
- Page background: white #FFFFFF (from CSS); top notice banner mint `rgb(226,242,229)` #E2F2E5; dark sections `rgb(15,15,15)` #0F0F0F.
- Text: #000000 and greys `rgb(90,88,90)` #5A585A, `rgb(110,114,110)` #6E726E.
- Signature accent: bright green `rgb(5,201,47)` #05C92F (CTA buttons, logo variant, carousel dots) + deep green `rgb(57,92,61)` #395C3D (Deposit button).
- Pastel card palette (from CSS): yellow `rgb(251,231,78)` #FBE74E, pink `rgb(255,202,220)` #FFCADC, blue `rgb(157,196,245)` #9DC4F5, mint #E2F2E5, coral `rgb(255,90,77)` #FF5A4D — every feature card gets a different flat pastel.
- Off-whites: #F9FAF9, #ECEFEC surfaces; #D1D6D2 borders.

## Shapes & surfaces
- Pill-first geometry: buttons fully round (100%/999px), nav is one floating grey pill, carousel dots inside a green pill.
- Cards: large radii 26–53px; the phone mockup is a giant rounded slab ~88px radius.
- No shadows detected — flat colour fields only.
- Smiley-face glyph used as decoration; outlined coin illustrations (red/pink/blue thick-outline discs).

## Layout
- Top: full-width mint notice banner, then header — logo left, centered grey pill nav ($CTRL | Support | Security | Resources), black "Download" pill right.
- Hero: small 2-line kicker ("One wallet for all your crypto") then MASSIVE "Take Ctrl." headline centred, single green CTA pill under it — enormous whitespace, ~60% of screen is headline.
- Bento row: yellow text card | live phone-mockup card (real wallet UI: Portfolio $48,708.09 +2%, Gas Tank modal, bottom tab bar) | grey text card.
- Monumental single-sentence sections ("Capture every opportunity on every chain.") broken by illustration bands (outlined coins) and a stats section ("10M+ assets").

## Motion & animation
- No animation library detected; CSS keyframes: `rotate`, `rotation-*`, `MoveUpInitial/End-*` (scroll-in rises), `shake-*` (wiggle accents), logo `rotation`.
- Link transitions: `background-color 0.3s cubic-bezier(0.165,0.84,0.44,1)` (easeOutQuint-ish); Intercom widget present.
- Phone mockup appears to cycle screens (carousel dots under it).

## Characters & illustration
- Flat thick-outline cartoon coins/tokens (red, pink, blue) with inner detail lines — playful sticker style.
- Smiley face motif on cards; logo = checker/quartered mark that also lives inside the headline word and inside buttons (three stacked ovals mark on CTAs).

## Data visualisation & dashboard parts
- The phone mockup IS the dashboard reference: portfolio header (big balance + %delta chip), list rows, modal sheet with toggle switch ("Gas Tank priority"), paired action buttons (Withdraw outline / Deposit filled), icon bottom tab bar (Home, Activity, Explore, Settings — active item in green hexagon).

## Copy & voice
- "Take Ctrl." / "One wallet for all your crypto"
- "Focus on opportunities, not fees." / "Pay gas fees with $USDC or $CTRL on all supported blockchains."
- "2,500+ chains. One wallet." / "Capture every opportunity on every chain."
- Tone: punchy imperative, two-word confidence, friendly.

## Standout details
- Headline so large it IS the hero (158px); logo embedded mid-word inside "Ctrl".
- The brand mark recurs as three-oval glyph inside every CTA pill — button and logo fused.
- Rainbow-flat pastel feature cards against strict black type — maximal colour, zero gradients/shadows.
- Wallet UI shown as a huge phone slab that cycles states — product does the talking.
- Bottom tab bar with active state in a filled green hexagon — nice nav detail to steal.

## Screenshots
- img/ctrl-xyz-1.jpg — hero "Take Ctrl." (notice banner on top)
- img/ctrl-xyz-2.jpg — bento row: yellow card + phone wallet UI (Gas Tank modal) + grey card
- img/ctrl-xyz-3.jpg — giant "Capture every opportunity on every chain." + coin illustrations
