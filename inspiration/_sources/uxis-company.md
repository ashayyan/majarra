# UXIS — User Experience for Software Interfaces

- URL: https://www.uxis.company/
- What it is: UX/UI design agency site — services, process diagram, case-study portfolio
- Capture status: ok (Playwright, 1440x900, 3 screenshots; cookie banner visible)

## Typography
- One family everywhere: `"Intelligent Design Avertacy"` (Averta CY webfont, @font-face weights 400/600/700; "Averta Cy W 01 1" at 700) — geometric humanist sans.
- H1: 66.8px / 600, letter-spacing −1.32px (tight editorial). H2 (section labels): 34.3px / 600. Body: 14.4px / 600, lh 20.6px — small semi-bold body text is unusual and gives a crisp "spec sheet" feel.
- Tag chips ~ small caps feel via uppercase text in pills (e.g. BUSINESS MANAGEMENT, SAAS).
- No Arabic font observed.

## Colours
- Background: white #FFFFFF (from CSS); text near-black `rgb(34,34,34)` #222222.
- Floating nav: same #222 at 80–100% (from CSS `rgba(34,34,34,0.8)`).
- Accents (from CSS): purple `rgb(108,75,239)` #6C4BEF and blue `rgb(56,152,236)` #3898EC/#3696EA — used in case-study imagery and links.
- Neutrals: light greys #D9D9D9 at ~10% for hairlines/surfaces, #CCC–#DDD borders.
- Case-study images carry strong product colours (Workiom purple, Telegram blue) so the page reads white + per-project accent.

## Shapes & surfaces
- Very large radii: cards ~34–43px, pills 999px/100px, circle avatars 50%.
- Soft shadows: `rgba(0,0,0,.1) 1px 1px 12px` on chips; heavy `rgba(0,0,0,.34) 15px 18px 28px` under floating elements/images.
- Backdrop blur 10–16px on the floating nav (glass pill).
- Hairline section rules (#E0E0E0-ish); process diagram drawn with thin grey axes + filled radar polygon.

## Layout
- Top header: logo mark (triangle) + "UXIS" + tagline block left; live clock "06:10 pm / December 18" + "…" menu top-right.
- Floating bottom-centre pill nav (dark): home icon, Projects / Services / Process / About, black "Let's talk →" button — replaces a normal top nav.
- First screen: left column "OUR PROCESS" radar chart (Discovery→Research→Analysis→Implement→Validate→Iterations) with MVP vs Full Product legend; right column giant h1.
- Long editorial page (scrollHeight ~14000): service sections with rounded tag chips, "Our works" case studies with big tilted mockup collages, stats row ("Initial CSAT 2.9 / CSAT after redesign 4.8"), footer with category labels WEB/DESKTOP, MOBILE, VR/AR.

## Motion & animation
- Libraries detected: GSAP, Lenis (smooth scroll), Webflow runtime.
- CSS keyframes: `spin`, `animation-header-underline`, `animate-button-ellipse` (button ellipse hover effect).
- Radar chart and tilted mockups animate in on scroll (visible mid-sections; exact durations not in CSS).

## Characters & illustration
- No mascot. Radar/spider diagram is the signature graphic (grey fills, thin spokes).
- Case imagery = real product screenshots tilted in 3D collages over solid accent backgrounds; small round user avatars.
- Icons: tiny filled glyphs (eye for Discovery, magnifier for Research) — minimal.

## Data visualisation & dashboard parts
- Radar chart (process) is the hero viz. Case studies include metric stats "2.9 of 5 → 4.8 of 5" set in huge numerals.
- Portfolio screenshots show real SaaS dashboards: tables, kanban/tasks, chat UI, dark admin panels — useful as density reference for Majarra surfaces.

## Copy & voice
- "We specialize in creating human-centric designs."
- "This stage enables us to gain an initial understanding of the project and business objectives."
- "We done a redesign of the product, applying robust UX design methodologies." (sic)
- Tone: plain agency English, slightly imperfect, process-driven.

## Standout details
- Floating dark pill nav at bottom-centre with a contrasting black CTA inside it — memorable nav pattern.
- Radar chart as the hero's only graphic — process made visual, no hero image at all.
- Live clock in the header (local time + date) makes the studio feel present.
- Rounded tag chips list every method (HMW, JTBD, CJM, empathy map…) — dense "capability as tags" pattern.
- Everything is radius 34px+: maximum softness against strict black-on-white type.

## Screenshots
- img/uxis-company-1.jpg — first screen (radar process + h1 + floating nav + cookie bar)
- img/uxis-company-2.jpg — Workiom case study with CSAT stats and tilted UI collages
- img/uxis-company-3.jpg — footer area ("In love with", category columns)
