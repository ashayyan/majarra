# Rakazo — Open-source team of AI bots

- URL: https://rakazo.com/
- What it is: marketing site for an open-source multi-agent app — "the open source Grok Bot alternative you actually own" (closest analogue to Majarra in the set)
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `Aeonik` 500 for display (h1 62px/500, −1.2px; h2 42px) + `Geist`/`Geist Mono` for UI — sans serif display, mono for terminal bits ("$ Set up with your agent").
- Body 19px/400 lh 29.5 — relaxed marketing text.
- Product Hunt badge "#1 Product of the Day" small chip.

## Colours
- Marketing surface: near-white #FDFDFD with `rgb(61,61,61)` body ink — very clean.
- **App UI is dark**: `--background #0a0a0a`, surfaces `rgb(11,11,12) / #151517 / #1C1C1F / #232326` stepped greyscale (CSS vars).
- **Per-bot avatar colours**: teal `rgb(62,197,168)`, purple `rgb(155,92,246)`, pink `rgb(217,80,138)`, orange `rgb(242,98,42)`, green `rgb(40,200,64)` — each rendered with a matching `drop-shadow 0 0 6px` glow.
- Blue CTA `rgb(48,162,75)`? — actually primary button is saturated blue ≈ #3B82F6 (sampled); GitHub star pill, orange `rgb(230,87,7)` accent somewhere.
- Testimonial cards: pastel washes (lavender/orange/mint/pink) with tiny cartoon avatars.

## Shapes & surfaces
- Friendly radii 8–20px, 999px pills; macOS-chrome window frame for the app screenshot.
- **Bot avatars = rounded-square tiles with a mini face/glyph + coloured glow halo** — each bot a little character.
- Feature cards on faint pastel gradient washes; hairline dividers.
- Sidebar bot rows: avatar + name + grey status line + timestamp.

## Layout
- Nav: mascot blob logo + "rakazo", links (Download, Docs, Integrations, Pricing), ★12k pill + blue "Get started".
- Hero: centred headline + deck + dual CTAs + mono install hint, then a **large dark app window** (the money shot).
- Feature grid of 6 cards (Works in your apps / Every bot has a computer / Bots get smarter / Bots take initiative / Calls and meetings / Learns by watching).
- "Works with any model" logo row: Claude, ChatGPT, OpenRouter, Grok, Ollama, LM Studio.
- "Message them anywhere" (Slack/Teams mention demo); pastel testimonial cards row; "Open source" card (Apache-2.0 + docs + star buttons); FAQ accordion right-aligned beside big "FAQ" heading.

## Motion & animation
- `logo-marquee` + `pulse` keyframes; marquee flag true (model-logo strip).
- **The logo mascot is fully animated**: keyframes `logo-avatar-blink-three/four`, `breathe`, `read`, `write`, `write-body`, `think`, `think-lids`, `computer`, `read-lids`, `page-line`, `type-left/right` — a living avatar that blinks, breathes, reads, types and thinks.
- Coloured drop-shadow glows on each bot avatar.

## Characters & illustration
- **Six named bots as characters**: Ava, Rakazo, Noah, Leila, Kenji, Elena — coloured tiles each with a distinct simple face glyph — literally a cast of agents.
- The app's bot list gives each bot its own colour+face (Chief of Staff green, Sales Outbound orange, Inbox Manager indigo).

## Data visualisation & dashboard parts
- Three-pane product view: **bot roster sidebar** (avatar, name, live status line "done. 40 accounts researched…", time) → **chat/activity thread** ("Archived → 26 newsletters + receipts / Replied → 9 routine threads / Drafted → 6 that sound like you · held for your read" — action bullets with verb+count) → **"Inbox Manager's computer"** — a live screenshot pane of the bot's own machine with a "Take control" button.
- Trigger chips: "Weekdays at 9:00", "New GitHub issue", "Webhook"; "Recording → Saved as a skill" skill-learning card.
- Job catalogue as headings: Sales Outbound, Inbox Manager, Talent Scout, Expense Manager, Coding Agent, Account Manager, Paid Media, Chief of Staff.

## Copy & voice
- "The open source Grok Bot alternative you actually own"
- "Your team of AI bots. They work on their own computers, learn how you work, and keep going while you're away."
- "Give each bot a job." / "Bots take initiative." / "Learns by watching." / "Message them anywhere."
- Tone: product-plain, workerly — bots described like staff, not magic.

## Standout details
- **Per-bot colour + face + glow** — the exact "each planet gets an identity" pattern Majarra needs.
- The animated thinking/blinking logo — personality on the smallest surface.
- "Inbox Manager's computer" — watching the bot's screen, with Take control = trust-building transparency.
- Activity lines as verb→count bullets — a compact report format for bot output.
- Bot roster sidebar with live status text — merges chat-list and status-board.
- Six-avatar tile grid in "Calls and meetings" — the team as a cast.

## Screenshots
- img/rakazo-1.jpg — hero + dark app window (roster, activity, bot's computer)
- img/rakazo-2.jpg — feature cards + model logo row
- img/rakazo-3.jpg — testimonials + open-source card + FAQ
