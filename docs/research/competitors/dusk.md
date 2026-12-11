# Competitor study: dusk bot ("dusk", a.k.a. "Diskbot") + Manus

Researched 2026-12-11. Items marked **(unverified)** come from a single third-party page, a search snippet, or inference, and were not checked against a primary source.

Network note: dusk.bot, theagentlog.com, producthunt.com, agihunt.info, everydev.ai and x.com could not be fetched from this session (blocked by the session's network allowlist). Primary facts below come from the GitHub repo (README + `docs/*.md` read raw) and the releases/issues pages. Pricing comes from search snippets of the everydev.ai listing (unverified against dusk.bot/pricing).

## 0. What we already say about dusk (Majarra docs)

- `docs/ROADMAP.md:45` R1: "dusk bot parity is about the user experience (connect card, 'reconnect' when a token dies), not about using the same vendor."
- `docs/PLAN.md:30`: "Not a dusk/Manus clone: no hosted login, no resold credits, no hidden proxy."
- `docs/RESEARCH.md:96`: exact numbers (token/cost ledger) are "the differentiator versus dusk/Manus-style clones: numbers they cannot show."
- `docs/BRAND.md:3` and `docs/PLAN.md:3`: "dusk bot" / "dusk" also appear as an author of our own docs (brand interview, research corrections). The owner appears to use dusk bot himself, so he knows its UX first-hand.

**Correction to our assumptions:** dusk bot does NOT resell AI credits and is not primarily hosted. It is our closest direct competitor: an Electron+React+TS desktop app that drives the user's own subscriptions through official CLIs. The "hosted" parts are optional (dusk cloud, account sign-in, relay). Our PLAN.md line should be read as "not Manus-style hosted credits" and "no dusk-style account/relay/telemetry".

## 1. Name disambiguation

| Candidate | What it is | Match? |
|---|---|---|
| **dusk bot** (dusk.bot, github.com/DuskBotAI/duskbot) | Desktop app: team of AI bots on your own AI subscriptions, connectors, routines, computer use, phone app | **Yes, picked** |
| Dusk AI (duskai.io) | AI companion with long-term memory, web/iOS/Android | No (companion, no agents/connectors) |
| Dust (dust.tt) | Enterprise agent platform, 70+ connectors, seat credits | Name confusion only; it does fit "hosted credits" |
| duskfleet (github.com/duskfleet/duskfleet) | MIT CLI/dashboard to schedule Claude Code agents locally, token+cost log in SQLite, Windows experimental | Unrelated project, similar name |
| Dusk Network / Dusk FSM | Blockchain / field-service software | No |

Sources: https://github.com/DuskBotAI/duskbot , https://duskai.io/about , https://docs.dust.tt/docs/credits , https://github.com/duskfleet/duskfleet

## 2. What dusk bot is

- **Pitch:** "Free Grok Bot alternative that runs on your own models. Use the ChatGPT, Claude, or Grok subscription you already pay for, and get a team of bots each with its own memory and computer." Grok Bot is xAI's hosted persistent-agent product (seat ~$30+, weekly pool, then metered "Additional Usage credits"; unverified third-party figures: https://www.eesel.ai/blog/grok-bot-pricing , https://fourweekmba.com/ai-grok-bot-1-0-takes-work-unasked-seat-30-vs-claudes-25/).
- **Maker:** "dusk bot" team, hello@dusk.bot. Started as a fork of OpenMausBot (Apache 2.0). Individual founders not confirmed; an X post by "Machina" (@EXM7777) says "why i joined dusk bot" (unverified, x.com not fetchable).
- **Launch:** desktop launch ~2026-11-16 (theagentlog.com snippet, unverified); mobile launch later; reached #6 on Product Hunt daily (agihunt snippet, unverified). Launch video on X ~260K views (launchvideo.com snippet, unverified).
- **Maturity:** version 0.2.44 (2026-12-07). Repo: ~841 stars, 117 forks, 6,195 commits, ~170 issues total. Releases are almost daily.
- **License:** source-available, PolyForm Noncommercial 1.0.0. Free for personal use; commercial use needs a paid work license. (Launch posts called it "open source"; it is not OSI open source.)
- **Platforms:** macOS (Apple silicon + Intel, signed/notarized, bots in the Mac notch), Windows 10/11 x64 (setup.exe, no admin, SmartScreen warning "Run anyway"), Linux Ubuntu 24.04 beta (.deb/.AppImage), iPhone (App Store) + Android (APK) as remote "text your bots" clients, self-hosted server (Ubuntu/Debian one-liner, Docker Compose), dusk cloud.
- **Architecture:** Electron + React + Vite desktop; Node 24 server (SQLite, port 127.0.0.1:8799) running on "the bot computer" (this PC, dusk cloud, or your server); link via direct, Cloudflare tunnel, or dusk relay with AES-256-GCM sealed frames; Capacitor mobile; pnpm/oxlint.

### Pricing (unverified, from everydev.ai listing via search)

| Plan | Price | What |
|---|---|---|
| Free | $0 | All features on your own computer, no account; bots stop when the computer sleeps; no work license |
| Plus | $20/mo or $200/yr (3-day trial) | dusk cloud machine 2 vCPU / 4 GB / 20 GB |
| Pro | $50/mo or $500/yr | 4 vCPU / 8 GB / 60 GB, priority wake, 1 work license |
| Team | $119/mo or $1,190/yr | 2 seats, dedicated 8 vCPU / 16 GB / 160 GB; +$20/member up to 50 |
| Extra work license | $12/mo | |

AI cost: "dusk bot never bills you for AI"; "We pay for no one's AI" (docs/limits.md). No token/coin.

## 3. Features

### AI engines and sign-in (docs/models.md)
- "Sign-in engines" = official CLIs it downloads and drives: Codex CLI (`@openai/codex`) for ChatGPT, Claude Code (`@anthropic-ai/claude-code`), Google Antigravity CLI (`agy acp`) for Gemini, Grok Build, GitHub Copilot CLI, Cursor CLI; also Kimi, Qwen, OpenCode, Hermes, Cline, DeepSeek, Droid. Device-code or browser sign-in; the CLI keeps the token.
- These engines run their own tool loop; dusk mounts its tools (browser, computer, files, apps, memory, other bots) as an MCP server per turn.
- API keys: Anthropic, xAI, Mistral, Groq, Cerebras, MiniMax, OpenRouter / any OpenAI-compatible, Vertex. Local: Ollama, LM Studio. Custom ACP agents.
- Free backup: OpenCode free models (rate-limited per IP).
- Automatic failover: when an AI hits its usage limit, signs out, or fails, the bot carries on with a backup AI and returns when the limit resets.
- Model catalog with context size and $/M tokens from models.dev.
- First run sends a tiny test message ("Reply with the single word OK") to detect a working login.

### Connectors (docs/composio.md)
- **One click:** vendor-hosted MCP servers with dynamic client registration; native OAuth via device code (GitHub, Google Drive `drive.file` only) or code+PKCE (Notion, Linear, Airtable, Todoist, ClickUp, Dropbox), Trello token page. All redirects go through `https://link.dusk.bot/oauth/app-tokens` (a hosted redirect hop, stores nothing per their docs).
- **Paste a token:** GitHub, Notion, Linear, Airtable, Todoist, Trello, ClickUp, HubSpot, Jira, Shopify, Stripe, Cloudflare; Gmail via **app password** (IMAP-style, not OAuth). Token checked live, sealed on disk.
- **Your own Composio:** hundreds more (Composio free tier 10k actions/mo). Dusk's own Composio broker is closed to new installs.
- **Any MCP server** by URL/command; paste an MCP link in chat and the bot connects it (0.2.40). Reuses Claude Code MCP servers and skills. dusk itself is an MCP server (`duskbot mcp`).
- **Not native, on purpose:** Slack and Calendly (no loopback redirect). Google Calendar/Gmail OAuth not native (Gmail = app password; Calendar presumably via Composio/MCP, unverified).
- **Token lifecycle:** refresh every 5 min when expiring within 10; retry once on refusal; `needsReconnect` state; reconnect keeps the same MCP server name so bots keep access. This is the "reconnect when a token dies" UX our ROADMAP R1 targets.

### Bots, teams, rooms
- Each bot is a chat contact with its own model, instructions (`SOUL.md`), skills, memory, voice, permission level, tool selection. Rooms: several bots hand work to each other (`coordinate_bots`); "Chief of Staff" bot whose level flows down to teammates. Cards for one-tap answers. Import bots/memory from OpenClaw, Hermes Agent, Grok bot, ChatGPT, Claude.

### Routines / scheduling (README, docs/routine-schedules.md)
- once, daily on weekdays, interval within a window, cron; triggers from app events (new email, GitHub issue) and webhooks.
- On a laptop: app keeps the PC awake for the hour before a due routine; missed runs can start up to 12 h late. Always-on needs dusk cloud or own server. Cap of 5 pending one-time routines per bot (issue #535).

### Computer and browser use (docs/computer-use-integration.md)
- Built-in Chromium per bot (WebContentsView, CDP), persistent per-bot partitions.
- Desktop control: bundled `cua-driver` on macOS, **Windows x64 (`cua-driver.exe` 0.28.2, no OS permission, one-time "use your computer" question)**, Ubuntu GNOME. Can work on background/hidden windows. Cloud: separate container desktops; local Linux VM in Docker option.
- Live view + "Take control" for sign-ins/captchas/2FA. `Cmd+.` stops a bot.
- Vault: logins typed in by dusk, values never reach the model; 1Password support.
- Server/cloud runs in a bubblewrap sandbox with egress gate (Linux only).

### Approvals (docs/approval-levels.md)
- Levels: Ask / Auto-accept edits / Approve for me (provider auto-review) / Full access / Custom (Codex config.toml). Separate "sending on your behalf" setting with daily cap.
- **Default for every new bot and conversation is Full access** (except hosted company workspaces). Full access applies with no confirmation dialog.

### Memory (docs/memory.md)
- General memory ("About me") shared by all bots + per-bot `MEMORY.md` and topic files; all editable; secrets redacted.
- Background extraction call after a chat goes quiet (2 min or every 6 turns); nightly tidy pass per bot plus a global pass. Imported CLAUDE.md/AGENTS.md notes "recalled when they fit, never loaded every time".

### Files
- Bots answer with files/tables/code; artifacts service. dusk cloud: read-only shared folders synced to cloud; bots' outputs come down to `Documents/Dusk Bot/<bot>/<conversation>`.

### Other
- Voice mode and dictation (Parakeet, 25 languages; Moonshine English; Sarvam STT), calls.
- Phone app: text bots, remote desktop trackpad, push notifications.
- UI languages: en + de, es, fr, hi, ja, pt-br, zh, zh-tw, uk, vi, tr, pl, ru, it, ko (src/locales/index.ts). **No Arabic, Hebrew or Persian pack; no RTL language at all.**

## 4. Speed and context efficiency

Positives (from release notes, GitHub releases page):
- 0.2.41: chat replay resent in 12-message steps so provider prefix caches hold; tool results trimmed past 48 KB.
- 0.2.43: context window read from LiteLLM/OpenAI-compatible servers so long chats compact sooner; compaction keeps corrections and open steps.
- 0.2.40: bot confirms it is working "within a few seconds"; 0.2.44 app opens immediately while bots wake; 0.2.39 phone opens ~2x faster.
- Tool selection per bot (docs/tool-selection.md) to shrink the tool list for small-context local models; manual allow/exclude selectors.

Costs/overheads that eat the user's plan (inferred from docs, not measured):
- Full dusk tool catalog (browser, computer, files, apps, memory, other bots + every connected MCP server) mounted into every turn by default; trimming is manual and expert-level (`native:read`, `mcp:mail:*`). (Token overhead size unverified.)
- Hidden background model calls billed to the user's plan: memory extraction every 6 turns/2 min idle, nightly memory tidy per bot plus global pass, first-run test message, and opt-in "session summary" notes for dusk's analytics ("uses a little of your AI plan").
- Engine processes (Claude Code/Codex CLIs) spawned per turn with per-turn MCP config; cold start on Windows needed a patch (agent-browser Windows cold-start patch, 29 Nov).
- No published latency or tokens-per-task benchmarks. (unverified: none found)

Known complaints / failures (GitHub issues, Dec 2026):
- #503 context window not detected from LiteLLM (fixed in 0.2.43); #492 Antigravity usage limits read via private API; #491 Codex routine test fails with custom stdio MCP; #486 Antigravity silently drops tools with custom MCP; #529 custom bot desktop connection breaks after updates; #521 "dusk bot couldn't start"; #524 Mac auto-update stuck on 0.2.37; #556 typing glitch in prompt; #554/#530/#501 mobile bugs; #520 connected apps stale across devices; 0.2.39 fixed "OpenCode fails every turn as crashed" on Windows; 0.2.38 Antigravity sign-in loop.
- No independent reviews found; Product Hunt shows "No reviews yet"; one directory rating 4.0 from 1 review (unverified). Reddit: nothing indexed.
- Risk inherited from CLIs: subscription usage limits (Claude Code weekly limits, Jan 2026 complaints: https://www.theregister.com/2026/01/05/claude_devs_usage_limits/). Dusk's answer is failover to another AI, not measurement.

## 5. Weaknesses / gaps

1. **No Arabic / RTL.** 16 UI languages, none RTL. Dictation 25 languages (Arabic coverage unverified). Nothing on Arabic-first prompting, bidi rendering, Hijri dates, Arabic fonts.
2. **No exact cost ledger.** Shows per-bot "usage" and a model catalog with $/M tokens, but nothing indicates an exact per-turn token/cost ledger across subscriptions and keys (unverified; not in README/docs read). duskfleet, an unrelated project, does do token+cost per run.
3. **Hidden plan consumption.** Background memory passes, nightly tidies, analytics session notes all spend the user's quota silently.
4. **Unsafe defaults.** Every new bot/conversation starts at Full access, applied without a confirmation dialog. Opposite of our approval-gated PC control.
5. **Hosted dependencies and telemetry.** Account sign-in for analytics, telemetry on by default outside EU/UK/CH, OAuth redirects through link.dusk.bot, relay via dusk servers, Contabo single box hosting account service + relay + Mongo (docs/limits.md). "Local-first" but not fully local.
6. **Connector gaps:** Gmail only via app password (needs 2FA + app password, weak UX, IMAP scope); Slack and Calendly not native; Google Calendar not native; GitHub App "not registered yet" in docs; Drive limited to `drive.file`.
7. **Windows is second-class.** SmartScreen warning (unsigned or low-reputation), Windows bugs in release notes (OpenCode crash, antivirus blocking backups, NSIS updater races), bubblewrap sandbox Linux-only, notch features Mac-only, Linux desktop beta. Windows desktop control works but with no per-action gate when on Auto/Full.
8. **Laptop routines are weak.** Missed routines up to 12 h late; always-on pushes users to paid dusk cloud.
9. **License:** noncommercial; any business use needs $12-$50+/mo work license. Our product can be cheaper/simpler for freelancers and SMBs in MENA.
10. **Complexity and churn.** 0.2.x, near-daily releases, 170 issues, dozens of engines; expert-level tool selection; many settings. Stability issues after updates.
11. **Context efficiency is reactive.** Compaction and 48 KB trimming were only added in Dec 2026; no context budget UI, no per-turn context meter (unverified).
12. **Offline/local:** Ollama/LM Studio supported, but the free fallback is a hosted OpenCode free tier, and sign-in/analytics/relay need internet.

## 6. Manus (brief comparison)

- **What:** hosted autonomous agent by Butterfly Effect (founded in China, HQ Singapore; earlier "Meta company" coverage reported as outdated, unverified). Web + mobile; free desktop app for Mac and Windows; since March 2026 "My Computer"/Computer Use lets it work on local files/apps in authorized sessions.
- **Pricing:** credit-based and opaque. Free ~300 daily credits (Lite model only), paid tiers reported at $20/4,000 credits or $39/7,900 credits (sources disagree); credits expire monthly; no published per-task cost; example: complex web app 80 min = 900 credits.
- **Complaints:** unpredictable credit burn, "super expensive" (G2), Trustpilot reports of credits vanishing (one claims $2,380 deleted; unverified), costs add up (Fast Company).
- **Gaps vs Majarra:** resold hosted credits, cloud execution of your data, no use of your own subscriptions, no exact cost visibility, limited local-model support.
- Sources: https://www.fastcompany.com/91515944/manus-ai-cleaned-up-my-computer-for-a-price , https://eesel.ai/blog/manus-ai-pricing , https://tailkits.com/tools/manus/ , https://www.g2.com/products/manus-ai-agent/pricing , https://nz.trustpilot.com/review/manus.im , https://dev.to/rafsilva85/manus-ai-review-2026-the-complete-guide-after-500-tasks-45ba

## 7. Top gaps Majarra can exploit

1. Arabic-first, full RTL UI and Arabic prompting: dusk has zero RTL locales.
2. Exact per-turn token/cost ledger across CLIs, keys and Ollama: neither dusk nor Manus shows it.
3. Zero hidden spend: every background call (memory, summaries) shows in the ledger or is off by default.
4. Approval-gated by default: we ship Ask as default; dusk ships Full access with no confirmation.
5. No account, no telemetry, no relay, no hosted OAuth hop: a truly local app.
6. Real OAuth for Gmail, Calendar, Drive and Slack: dusk uses Gmail app passwords and skips Slack/Calendar.
7. Windows-native polish: signed installer, Windows-first PC control with per-action approval, no SmartScreen friction.
8. Context efficiency by design: lean default tool set per bot (automatic, not expert selectors), visible context meter, cache-aware prompts from day one.
9. Commercial-friendly licensing and price for MENA freelancers and SMBs (dusk requires a paid work license).
10. Stability and simplicity: fewer engines done well, reliable laptop routines (catch-up with clear status), versus dusk's 0.2.x churn and post-update breakage.

## Sources

- https://github.com/DuskBotAI/duskbot (README)
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/composio.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/models.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/approval-levels.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/computer-use-integration.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/memory.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/tool-selection.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/analytics.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/limits.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/bot-box.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/files.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/docs/localization.md
- https://raw.githubusercontent.com/DuskBotAI/duskbot/main/src/locales/index.ts
- https://github.com/DuskBotAI/duskbot/releases
- https://github.com/DuskBotAI/duskbot/issues
- https://dusk.bot/ , https://dusk.bot/about , https://dusk.bot/alternatives (not fetchable here)
- https://www.everydev.ai/tools/dusk-bot (pricing, via search snippet; unverified)
- https://theagentlog.com/updates/2026-11-16-dusk-bot/ (launch, via snippet; unverified)
- https://www.producthunt.com/products/dusk-bot (not fetchable)
- https://x.com/EXM7777/status/2123449830291001575 (not fetchable)
- https://github.com/duskfleet/duskfleet (different project)
- Grok Bot: https://www.eesel.ai/blog/grok-bot-pricing , https://www.getaiperks.com/en/ai/what-is-grok-bot
