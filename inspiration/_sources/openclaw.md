# OpenClaw — Open-Source AI Assistant

- URL: https://openclaw.ai/
- What it is: marketing site for an open-source AI agent that drives your computer (Clawdbot lineage); hackathon banner live
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `Switzer` sans for everything UI (400–700); h1 76px/600 with −3px tracking — "The AI that **really** does things." where *really* is set in **`Sentient` italic serif** in coral — serif-italic as emphasis device.
- Sentient also for the example quotes ("Build me a dashboard of overdue invoices…") — quotation-marked italic serif vs sans chrome.
- Mono stack `ui-monospace/SF Mono/Fira Code/JetBrains Mono` for code; section labels in small caps ("WHAT IS OPENCLAW?", "GET STARTED", numbered 01/02/03).
- Hackathon ticker strip in mono caps at the very top.

## Colours
- Near-black page `oklch(0.135)` ≈ #1B1B1D; surfaces stepped oklch 17.8% / 20.5% / 26.9% (vars --oc-bg-*); text near-white oklch(0.985); muted greys via oklch 0.716/0.87.
- Single accent: **coral-red `rgb(245,101,74)` #F5654A** — mascot, italic serif word, links, card label caps, CTA, tint `rgba(245,101,74,0.14)`, and a signature inset top edge `0 -2px 0 inset` (shadow list).
- Has a light/dark toggle (moon icon in nav).

## Shapes & surfaces
- 8px radii on buttons/cards, 50% circles, one asymmetric `15%/7%` radius blob (probably a logo/device shape).
- **ASCII-art claw** built from x/o/# glyphs faintly tiled across the hero backdrop — text-as-texture like booleanSequence.
- Thin hairline column dividers on the steps/community grid; coral inset top-border on selected/hover items.
- Modal dropdown cards with soft multi-level shadows.

## Layout
- Top hackathon banner strip (prize text + "Enter on DEV ↗").
- Nav: claw logo + wordmark, links (Install, Product▾, Resources▾, Community▾, Docs↗), theme-moon.
- Hero: giant ASCII claw field, red crab mascot centred, two-line headline (sans + serif-italic), one-line pitch, coral "Download for Windows" + ghost button, meta row, then **use-case tabs** (Run my business / Build a website / Plan a trip) driving a serif example quote + product mockup.
- Sections: WHAT IS OPENCLAW? feature rows (Give it a task / Teach it your process / Work together / Start with a chat); GET STARTED numbered 01/02/03 steps; "What people are building" — grid of X-THREAD community cards with tag chips; footer resource columns with coral caps labels; newsletter band.

## Motion & animation
- Modest keyframes: `drawer-enter`, `dropdown-enter`, `scroll-left`, `scroll-right` (marquee-ish ticker).
- 0.15–0.25s utility transitions; grayscale(1) filter used somewhere (logo wall dimming?).
- No GSAP/WebGL detected — the ASCII field may still be JS-driven.

## Characters & illustration
- **Mascot: a tiny red pixel-ish crab** (two eyes, claw cheeks) — cute, characterful, scales to favicon. The claw made of ASCII chars doubles as its "habitat".
- X-thread cards show real community workflows ("15+ Agent Army Running Across 3 Machines") — social proof as content.

## Data visualisation & dashboard parts
- None on marketing surface; numbered install steps + tabbed use-case demo are the structured pieces. Community cards use tag-chip taxonomies (multi-agent, discord, automation).

## Copy & voice
- "The AI that really does things." / "OpenClaw uses a computer so you don't have to."
- Example prompts as quotes: "Build me a dashboard of overdue invoices and email each customer a reminder."
- "15+ Agent Army Running Across 3 Machines", "One Chat Controlling Mail, Messages, Orders, Calls, and a Vault"
- Tone: plain, bold, slightly cheeky; community-voiced.

## Standout details
- Serif-italic single word inside a sans headline — cheap, repeatable emphasis move (could accent Arabic headlines).
- ASCII-glyph brand art — the mascot's claw rendered as a living character grid.
- Coral-on-near-black single-accent discipline; accent also used as an inset top-edge rule.
- Use-case tabs → quoted prompt → product visual: task-oriented hero without screenshots overload.
- "Agent army" community threads — vocabulary Majarra could borrow for multi-bot workspaces.

## Screenshots
- img/openclaw-1.jpg — hero (mascot, ASCII claw field, tabs)
- img/openclaw-2.jpg — setup steps + community thread grid
- img/openclaw-3.jpg — footer resource columns + newsletter
