# Exyte — Mobile App Development

- URL: https://exyte.com/
- What it is: mobile dev studio site with a full retro-space-program identity ("A space program for your project")
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `"Chakra Petch"` (techy squared sans, @font-face 300/400/500/600) for all display + body, 16px/400 lh 24px body.
- `"IBM Plex Mono"` for code-ish captions, nav items, and meta labels (from @font-face + computed CSS).
- Headlines are sentence-case, very large, monospace-flavoured spacing; blinking underscore cursor `_` in accent red after "project".
- Nav labels numbered + prefixed: `01.MAIN`, `> REPOSITORIES`, `! CULTURE` — terminal/CLI voice baked into type.
- No Arabic font observed.

## Colours
- Background: `rgb(12,12,12)` #0C0C0C (from CSS var --bg-color); surfaces #191919 and #2D2C29 (from CSS).
- Primary text/illustration colour: warm bone `rgb(206,192,173)` #CEC0AD (from CSS) — everything, including the rocket art, is rendered in this ecru.
- Accent red-orange (cursor, links like "SEE ALL_ ↗", arrows) — sampled ~ #D8552B family (--bg-red-error var = rgba(216,85,43,0.16)).
- Secondary muted space palette (from CSS): grey-blue `rgb(101,135,142)` #65878E, khaki `rgb(163,152,126)` #A3987E, olive `rgb(127,152,109)` #7F986D.
- Starfield = tiny ecru dots on near-black (sampled from screenshot).

## Shapes & surfaces
- Almost-square corners: radii 2–3px on inputs/cards, 12px occasionally, 50% for round badges.
- Hairline 1px borders (#2D2C29) around article cards; one signature card is a **dotted-border folder shape** (tab cut out of the top edge).
- Film-grain/stipple texture: the rocket, planets and moons are drawn as dense dot/stipple clouds — halftone "printed" shading rather than gradients.
- Filter seen in CSS: sepia+saturate+hue-rotate chain (recolours sprites to the ecru tone).

## Layout
- Top nav: wordmark left, numbered menu centre (01.MAIN 02.PROJECTS 03.KNOWLEDGE BASE 04.CONTACTS), outlined "GET IN TOUCH ↗" pill right.
- Hero: giant stippled rocket + planet left, "A space program for your project_" headline right, GitHub star badge floating on the illustration, mono credentials block bottom-left.
- Persistent **bottom command bar**: fixed strip of `> SECTION` links spanning full width — acts as the site's real navigation/hud; the active item swaps `>` for `!`.
- Sections use `// Section name` slash-labels (// Engineering culture, // Featured projects); content alternates text/mono-definition blocks; articles as 3-col hairline cards; project list as table rows (icon, name, #tag, tech stack right-aligned).

## Motion & animation
- No animation library detected — pure CSS keyframes: `blink` (cursor), `rotate`/`rotateReverse` (orbiting bodies), `aniArrow0/1`, `aniArrowFooter` (arrow slides).
- The blinking `_` cursor, spinning planets and sliding arrows are the motion; transitions on links `background/border/opacity 0.35s`.
- No smooth-scroll lib; starfield appears static with twinkling sprites.

## Characters & illustration
- Strong mascot-free illustration system: retro space hardware (retro-finned rocket, ringed planets, moons) built from stipple/grain dots — echoes Soviet space-poster texture.
- Logo/wordmark in lowercase Chakra Petch.
- Icons: tiny line glyphs (app-store icon, play icon) in the project table; developer-avatar emojis in article cards.

## Data visualisation & dashboard parts
- Project list rendered as a bordered table: icon | name | #category-tag | tech stack (Swift, SceneKit / ARKit / Solana) — clean inventory pattern reusable for a bot roster.
- Article cards: avatar, dept + date, title, excerpt — documentation/knowledge-base pattern.

## Copy & voice
- "A space program for your project_"
- "DEVELOPERS WITH 5+ YEARS OF EXPERIENCE IN IOS, ANDROID, AND THE ART OF CLEAR COMMUNICATION"
- "{ type: 'conscientiousness' }" — values written as code literals.
- Tone: mission-control deadpan; engineering terms as poetry.

## Standout details
- The whole brand is a *space program*: mission numbering (01.MAIN), `>`/`!` terminal nav bar pinned to the bottom — the single most directly relevant reference for Majarra's galaxy theme.
- Stipple/grain planet + rocket art: distinctive, cheap to reproduce, works in one colour.
- Numbered top menu + `//` slash section labels + `{ type: '…' }` code-literal values.
- Dotted-border "folder" card with a particle planet inside.
- Ecru-on-black single-colour discipline: even illustration uses only #CEC0AD.

## Screenshots
- img/exyte-1.jpg — hero (rocket, starfield, numbered nav, bottom command bar)
- img/exyte-2.jpg — // Engineering culture section (mono definition + folder card with particle planet)
- img/exyte-3.jpg — knowledge-base cards + // Featured projects table
