# Agenta — The open-source agent platform

- URL: https://agenta.ai/
- What it is: marketing site for an open-source platform that builds/manages AI agents from prompts
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- Display: **`GT Alpina` serif** (300/400/500, @font-face) — h1 "The open-source agent platform" 68px/300; h2 48px/300. Elegant book-serif headlines.
- UI/body: `Inter`/system 13px/400 lh 19px (small, dense) + **`Geist` / `Geist Mono`** (Vercel fonts) for app chrome and code.
- **`PP Mondwest` bitmap/pixel font** also loaded (@font-face) — pixel accent alongside the serif.
- Hero has a grey highlight block behind the word "agent".

## Colours
- Warm stone canvas `rgb(241,238,236)` #F1EEEC; cards `#F6F5F3`/white; ink `#242424`, muted `#676770` (CSS vars).
- Accent: **highlighter yellow `rgb(242,242,92)` #F2F25C** (--accent-primary) — CTAs, badges, lock tile; deep maroons `rgb(94,9,8)` / `rgb(122,16,16)` somewhere in brand (logo mark area).
- Dark band: `rgb(36,36,36)`→`rgb(13,17,23)` for the Governance section.
- 1px rings `rgba(36,36,36,.08)`, inset white highlight on buttons — tactile shadow spec from CSS.

## Shapes & surfaces
- Small radii system (2–12px, 999px pills) — restrained, tool-like.
- Buttons: inset top highlight `rgba(255,255,255,.7) 0 2px 0 inset` + 1–3px outer ring — slightly skeuomorphic chip feel.
- Product UI shown: fine hairline dividers, tab bars, dropdowns with radio rows.
- Mini-card mockups float on plain bands (secret-key rows → yellow lock tile; timeline of instruction versions v1→v13).

## Layout
- Nav: wordmark left, centred links (Pricing/Templates/Resources), right cluster = demo/book pill, ghost "Book a demo", yellow "Get started".
- Hero: small "★ STAR US ON GITHUB" chip, centred serif headline, 3-line deck, yellow + ghost button pair, then a **full product screenshot** (chat workspace).
- Feature band cards: "Secret vault" + "Agents that learn" with miniature UI vignettes; TEMPLATES section; **dark GOVERNANCE band** with three columns — Approvals / Access / Analytics each with a live-looking card.

## Motion & animation
- WebGL canvas present (hero or background pass likely animated).
- Keyframes: `ag-pulse`, `ag-marquee`, `ag-marquee-rev` (logo/carousel strips), `agMegaIn`, `agMegaKids` (mega-menu), `hx-*` family (pop/spin/shim/slide/flash/fade — hexagon logo animation?), `accordion-in`.
- Button transitions 0.2s bg/color.

## Characters & illustration
- No mascot; logomark is an angular "A"-ish bolt. Everything else is real UI vignettes (a strong honest-product stance).
- Pixel font Mondwest in the stack suggests pixel-detail moments elsewhere.

## Data visualisation & dashboard parts
- Very strong agent-ops vocabulary, all rendered as believable UI cards:
  - **Approvals queue**: "Outreach agent wants to send an email / To lena@…" + draft body + `Approve and send` / Edit / Reject, "3 waiting" yellow chip, "Asks first" state chip.
  - **Agent config panel**: tabs Agent·Automations·Channels·Access·Drives·Sessions 3; Model picker ("Claude Code - Claude Sonnet 5.5"); Instructions (`AGENTS.md · 41 words`); Integrations count.
  - **Learning/instruction versioning**: correction chat → timeline "Always add the dinner budget #v13 learned from Maya · just now / Check calendars #v12 / Initial instructions #v1".
  - **Per-agent analytics**: $41 spent this month, 128 runs, 96% succeeded, sparkline with "$-5.10" tooltip, 7d/30d toggle.
  - **Secret vault**: env-key rows (SLACK_BOT_TOKEN •••) feeding a lock.
  - Access control dropdown: Private / Shared radio rows.

## Copy & voice
- "The open-source agent platform"
- "Build agents and automations from natural language prompts. Share them with your team or clients, and work with them where your team already works: the Agenta workspace, Slack or Teams and more."
- "Decide what each agent can do and who can use it" / "Agents that learn" / "Start from an agent that already works"
- Tone: calm, concrete, builder-respectful.

## Standout details
- Serif display (GT Alpina) + mono + **pixel font** trio — the most relevant type system here for Majarra (heritage + product).
- Highlighter-yellow on warm stone — an unusual, ownable accent for "sun" energy.
- "Agents that learn" versioned-instruction timeline — brilliant pattern for bot memory/rules.
- Approval card = exactly Majarra's pending-approval object: requester, draft, 3 actions.
- Real UI vignettes instead of icons/illustrations — evidence-heavy marketing.
- Governance on a dark band — inverted section as "serious zone".

## Screenshots
- img/agenta-1.jpg — hero + product workspace screenshot
- img/agenta-2.jpg — Secret vault / Agents-that-learn vignettes
- img/agenta-3.jpg — dark Governance band (Approvals / Access / Analytics cards)
