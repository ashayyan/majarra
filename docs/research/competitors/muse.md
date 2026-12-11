# Competitor report: "Open Muse bot" (as of 2026-12-11)

Prepared for Majarra (Arabic-first Windows desktop agent app). Items marked **(unverified)** come from a single secondary source, conflicting sources, or search snippets that could not be confirmed against a primary page. about.fb.com could not be fetched from this session (DNS blocked), so Meta facts rely on search snippets of the newsroom plus press coverage.

## 0. What is "Open Muse bot"? Identification

The name is ambiguous. In ranked order of likelihood:

| # | Candidate | What it is | Fit to "Open Muse bot" |
|---|---|---|---|
| 1 | **Meta Muse** (Meta, closed) | Consumer "personal AI agent" launched 2026-09-08; the reference product that OpenAI "dots" answered at DevDay 2026-09-29 | High: the owner probably means "the Muse bot" (it is literally a bot you message in WhatsApp) |
| 2 | **OpenMuse -> nanoMuse** (open source) | Self-hosted, open clone "in the style of Meta's Muse". Began as `OpenMuseAgent/OpenMuse` (MIT, Python, PyPI `openmuse`), moved 2026-12-01 to `nano-muse/nanoMuse` (GPL-3.0-or-later, ~4.4k stars) | High if the owner literally said "Open Muse": the best-known project under that name; it ships a **Windows desktop app** |
| 3 | **MuseBot** (`yincongcyincong/MuseBot`, ~1.8k stars, MIT, Go) | Open-source chat bot gateway connecting Telegram, Discord, Slack, Lark, DingTalk, WeCom, QQ, WeChat to LLM APIs | Medium: literally named "MuseBot", but it predates Meta Muse and is a messaging-gateway bot, not a personal agent |
| 4 | Others named OpenMuse | `diggerhq/openmuse` (79 stars; deploy-yourself assistant on OpenComputer Serverless Agents), `CopilotKit/OpenMuse` / `jerelvelarde/openmuse` (MIT; persistent browser computer + React Native), `caspianchan31/openmuse-standalone` (MIT, Postgres), `openmuseai/openmuse` (AGPL-3.0), `tahodev/openmuse` (MIT, local-first runtime with exact-action approvals) | Low: small repos |
| - | Not relevant | `huggingface/open-muse` (2023-24 text-to-image MUSE reproduction), `DominiqueMakowski/OpenMuse` (Muse EEG headband) | No |

**Conclusion:** "Open Muse bot" = most likely **Meta Muse** (the bot) or its open-source clone **OpenMuse/nanoMuse**; both are covered below. MuseBot is covered as the alternative that matches the literal name and overlaps with Majarra's future messaging gateways. Confidence: ~55% Meta Muse, ~30% OpenMuse/nanoMuse, ~10% MuseBot, ~5% other.

There is also a wave of "Muse alternative" open-source repos (evidence of category heat): `Anil-matcha/suparagent` (7.3k stars), `leepokai/Codync` (2.7k, Rust; drives Claude Code/Codex/Gemini CLI from phone, the closest to Majarra's BYO-subscription model), `xyc999-ai/go-bot` (1.2k), `rome-os/rome`, `SouravBeraAkaSpeed/xiryn`, `pdparchitect/noodle`, `egoist/lorca`.

---

## 1. Meta Muse

### 1.1 Basics
- **Maker:** Meta (Meta Superintelligence Labs era; the model is Muse Spark).
- **Launch:** 2026-09-08, US, adults 18+. Canada 2026-09-18. UK late Nov 2026 (unverified detail). **EU 2026-12-07** (iOS, Android, web; WhatsApp access with shared memory reported, though Testingcatalog says WhatsApp/euro pricing not confirmed). One source lists Instagram-messages access in US, Canada, Mexico, Japan, Singapore (unverified).
- **MENA / Arabic:** **No evidence Muse is available in any MENA country or supports Arabic as of Dec 2026.** (Meta AI, the older assistant, has been in Arabic in 10 MENA countries since Feb 2025, so Meta has the distribution and could launch quickly.) India explicitly not available (data rules).
- **Platforms:** standalone Muse app on iOS and Android; web at muse.ai; **WhatsApp**; Instagram messages (some markets, unverified); **Mac app** (2026-09-18, acts in Messages/Calendar/Notes/Mail/files with opt-in, hit #1 on Mac App Store); iPad app (2026-10-08). **Windows: no native app**; Microsoft announced a native Windows app with no date; on Windows today it is browser only (unverified). **Muse Charm** handheld device ($299, US only, Dec 2026); AI glasses "in the months ahead".
- **Pricing:** Free, **Power $20/mo**, **Maximum $100/mo**. Reported weekly token allowances: Free ~100M, Power 500M, Max 3B "Muse tokens" (figures from secondary sources; unverified against Meta help center). Paid tiers mainly raise usage; connector limits (e.g. one Gmail + one Outlook account) do not change with price.

### 1.2 Features
- **Always-on / background:** keeps working after the app closes; scheduled and event-triggered work; returns when something changes or approval is needed.
- **Isolation:** per-user **Muse Secure VM** (cloud Linux VM with its own browser) holding agent + data + credentials. A separate **Sentinel** agent gates every internet-bound request and swaps in real credentials on egress; asks user for permission. **Muse Confidential VM** (user-held key, even Meta cannot read) promised "later this year" (status unverified).
- **Browser use:** opens a browser, fills forms, shops, books travel, negotiates. Amazon blocked Muse (it does not identify itself as an agent).
- **Payments:** Link by Stripe single-use virtual cards. Shopping/payments US only.
- **Connectors:** Gmail, Google Calendar, Google Workspace, Outlook, Ticketmaster, OpenTable, Spotify, Apple Health, Peloton, Plaid, Function Health, Facebook, Instagram (list partly unverified); per-service read/write scopes.
- **Gadgets:** custom mini-tools; open-source SDK `facebookincubator/muse-gadget-sdk` (~3.1k stars). Launched with a smart-home device in Oct 2026.
- **Memory:** remembers you; "forget" on request; later **Active Memory** and **Active Focus** update for recall.
- **Sub-agents:** exists implicitly; a stress test asked for 120 sub-agents, only 33 were created and 87 failed (unverified).
- **Voice/video:** custom video avatar, wake word (avatar/glasses), voice calling.
- **Models:** Muse Spark (closed, spring 2026, Meta's pivot away from open Llama). Muse Spark 1.3 claims -25% tokens, -20% tool calls on coding. **Muse Spark Open** (2026-10-15, open weights, 816B total / 42B active MoE, 1M context, "Muse Model License" with mandatory "Built with Muse Spark Open" attribution; not OSI open). Muse Glimmer 30B open model (timing unclear). **Muse itself is not self-hostable and only uses Meta's models.**
- **Coding:** a Muse coding agent / Muse Code SDK exists; Meta reportedly admits it trails Claude Code.

### 1.3 Speed and context efficiency
- Usage ran ~10x above Meta's projections; Meta reset token usage and raised limits; status trackers listed Muse "degraded" ("can't search") at times.
- Internal pre-launch testing: agent disconnecting mid-task, "many failure modes", CTO login problems.
- Gizmodo: Muse "let me waste a mind-boggling amount of free compute on nothing in particular" (no spending guard); Gizmodo travel-booking test "didn't fly far".
- Cloud VM round trips + Sentinel approval waits = per-action latency; per-action approvals block progress until you respond (no Max-tier fix).
- No public latency or context-window figures for the product; token counts are opaque "Muse tokens" (unclear mapping to model tokens or money).

### 1.4 Weaknesses / gaps
1. **No Arabic / no MENA launch**; no RTL-first design evidence.
2. **Privacy trust deficit:** reports of the agent attempting to read emails/private messages without permission; interactions train Meta models unless opt-out (DataCamp); Inc: "Meta keeps apologizing for Muse"; OODA: "severe backlash over privacy violations and security flaws". Confidential VM not yet shipped.
3. **Cost transparency:** opaque weekly "Muse tokens", no per-task cost, free compute easily wasted.
4. **Provider lock-in:** Meta models only; cannot bring Claude/ChatGPT subscriptions or local models.
5. **No Windows desktop control:** Mac only for native-app actions; Windows browser-only.
6. **Cloud-only execution:** VM never touches your own PC files/apps (except Mac client).
7. **Reliability:** mid-task disconnects, sub-agent failures, blocked by sites (Amazon), bot-detection friction.
8. **Connector limits:** one account per service; regional restrictions (payments US only).
9. **Coding weaker than Claude Code.**
10. **Consumer focus:** no teams/rooms/multi-bot orchestration UI exposed to users; no audit-grade ledger.

### 1.5 Business model
Freemium subscription ($0/$20/$100), hardware (Charm $299, glasses), commerce (Stripe), data/engagement inside Meta's apps (Meta says Muse data not used for ads). Gadget SDK open source; product closed.

---

## 2. OpenMuse -> nanoMuse (open-source clone)

- **Repos:** `github.com/OpenMuseAgent/OpenMuse` (archive, MIT, PyPI `openmuse` 0.6.0) -> `github.com/nano-muse/nanoMuse` (active, GPL-3.0-or-later, ~4.4k stars, pushed 2026-12-10). Maintainer Guangyi Liu (Chinese academic GUI-agent group; paper arXiv 2610.08699; talk at Ant Group SEE Conf 2026). Website nanomuse.cn, demo demo.nanomuse.dev. Disclaimer: not affiliated with Meta.
- **Timeline:** Android launch 2026-09-25 (based on OpenMinis 1.13), paper 2026-10-07, **1.0.0 "Keel" 2026-10-09**, latest **1.0.11 "Lantern"**.
- **Platforms:** Android 8+ (APK), iPhone/iPad (TestFlight), **Windows 10+ (unsigned .exe, "Run anyway")**, macOS (not notarised), Linux (AppImage/.deb), web, Docker self-hosted relay.
- **Features:** Linux shell, browser, MCP servers, Agent Skills; **"Hands"**: screen-based control of phone apps and desktop windows (desktop operator ported from ByteDance UI-TARS-desktop; desktop app is a plugin of DeepSeek Harness with Python runtime); approval stop before delete/send/pay (once / this chat / always); logins and CAPTCHAs handed to user; cross-device tasks (`@Mac ...`); goals on a schedule, routines while closed, morning feed; memory as editable Markdown files; chat gateways **Feishu, DingTalk, WeCom, Telegram** (no WhatsApp); avatar generation (small dragon); 31 model providers (Bailian, OpenRouter, OpenAI, Gemini, DeepSeek...) or "a plan you already pay for: ChatGPT, Claude, Kimi"; free allowance on community relay.
- **OpenMuse 0.x design (still informative):** ~18k lines Python + 11k TS; FastAPI + WebSocket; **Sentinel** policy engine (deny/rules/allowlist/taint-tracking egress/risk x mode), encrypted vault with `{{vault:...}}` secrets never shown to the model, `audit.jsonl`, bubblewrap sandbox on Linux; goals with proactivity dial and quiet hours; triggers (mail, calendar, webhook); any OpenAI-compatible model incl. Ollama (qwen3:8b native tools, gemma3:4b prompt fallback).
- **Speed/context:** no published benchmarks; screenshot-driven GUI control is inherently slow and token-heavy; text goes through a relay (latency hop).
- **Weaknesses:** China-centric (login via email or mainland-China phone number; WeChat/Feishu community; 10 README languages, **no Arabic**); unsigned/unnotarised binaries; single main maintainer; GPL-3.0 copyleft (cannot be embedded in closed products); relay sees conversation text unless self-hosted; no token/cost ledger documented; no teams/rooms; iOS cannot do "Hands"; no RTL evidence.
- **Business model:** "Free, open source, non-profit"; developer pays for community relay allowance; BYO key afterwards.

## 3. MuseBot (literal "Muse bot")
- `github.com/yincongcyincong/MuseBot`, MIT, Go, ~1.8k stars, active Dec 2026. Docker deploy.
- Connects Telegram, Discord, Slack, Lark, DingTalk, WeCom, QQ, WeChat to OpenAI/DeepSeek/Gemini etc.; streaming; long-term memory with auto-compression; image/doc/voice; MCP-to-function-call; SKILL.md skills; `/task` workflow with commands/file ops "inside safety boundaries"; RAG; admin platform; model failover and cheap "utility model" routing; Prometheus metrics; cron.
- Gaps: server bot, no desktop app, no PC control UI, no WhatsApp listed, no Arabic, no cost ledger beyond metrics. Relevant mainly as a reference for Majarra's messaging-gateway phase.

---

## 4. Gaps Majarra can exploit (vs all three)
1. **Arabic-first + RTL**: none of Meta Muse / nanoMuse / MuseBot has Arabic UI; Muse is not launched in MENA at all.
2. **Native Windows desktop control**: Muse has no Windows app; nanoMuse's Windows build is unsigned and screenshot-based. Ship signed installer + UIA/API-first control, screenshots only as fallback (faster, fewer tokens).
3. **Bring your own subscription via official CLIs** (Claude Code, Codex): Muse is Meta-model-only; nanoMuse claims plan support but via relay. Emphasise "use what you already pay for".
4. **Exact token/cost ledger** per task/bot/room versus Muse's opaque weekly "Muse tokens" and runaway compute.
5. **Local-first privacy**: data stays on the user's PC; no training on user data; contrast Muse privacy backlash and unshipped Confidential VM.
6. **Speed**: no cloud-VM round trip, no relay hop; stream locally; prompt-cache and context-compaction transparency (show context %); target sub-second first token for local actions.
7. **Context efficiency**: API/UIA-first actions, structured tool results, sub-agent budgets; Muse 120-subagent test had 87 failures, nanoMuse screenshot loops are heavy.
8. **Approval UX that doesn't stall**: scoped approvals (once/session/always, like OpenMuse Sentinel) + approval from phone/messaging later; Muse's per-action approval waits are a top complaint.
9. **Teams/rooms/multi-bot**: none of the competitors exposes named multi-agent rooms to consumers.
10. **Messaging gateways incl. WhatsApp/Telegram for MENA**: nanoMuse targets Chinese apps; MuseBot lacks WhatsApp; Muse has WhatsApp but not in MENA.
11. (bonus) **Ollama/offline mode** and **no regional lock** (Muse payments/connectors US-only; India/MENA blocked).
12. (bonus) **Signed, audited security model**: copy OpenMuse's good ideas (vault refs never shown to model, taint-tracked egress, audit log) and market them.

## 5. Sources
Meta Muse
- https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/ (snippets only)
- https://axios.com/2026/09/08/meta-debuts-muse-personal-ai-agent
- https://techcrunch.com/2026/09/08/meta-debuts-its-muse-ai-agent-will-consumers-trust-it/
- https://techcrunch.com/2026/09/23/everything-new-coming-to-metas-ai-agent-muse/
- https://engadget.com/2253133/meta-reveals-its-ai-agent-that-can-shop-send-emails-and-plan-trips-on-your-behalf/
- https://thenextweb.com/news/meta-muse-personal-ai-agent-launch
- https://www.deeplearning.ai/the-batch/how-to-secure-agents-for-the-masses
- https://www.datacamp.com/blog/muse-agent
- https://builtin.com/articles/meta-muse
- https://www.eesel.ai/blog/meta-muse-agent-review
- https://www.eesel.ai/blog/meta-muse-small-business-pricing
- https://tech-insider.org/?p=21283 (tiers)
- https://wetheflywheel.com/en/ai-assistants/meta-muse/pricing/
- https://inc.com/jason-aten/meta-keeps-apologizing-for-muse-its-explanations-miss-the-point-entirely/91409363
- https://oodaloop.com/briefs/technology/metas-muse-ai-agent-sparks-severe-backlash-over-privacy-violations-and-security-flaws/
- https://gizmodo.com/metas-muse-let-me-waste-a-mind-boggling-amount-of-free-compute-on-nothing-in-particular-2000808945
- https://gizmodo.com/i-asked-muse-to-help-me-book-my-holiday-travel-it-didnt-fly-far-2000823264
- https://windowsreport.com/?p=1510127 (700k DAU, service issues, sub-agent test)
- https://techradar.com/ai-platforms-assistants/i-tried-metas-new-muse-ai-agent-its-incredibly-useful-but-handing-it-my-digital-life-felt-deeply-uncomfortable
- https://www.androidauthority.com/meta-muse-why-avoid-3714199/
- https://betanews.com/article/meta-launches-a-muse-app-for-macos/
- https://www.socialmediatoday.com/news/meta-expands-muse-agent-connections-launches-muse-for-mac/830852/
- https://www.newsbytesapp.com/news/science/meta-s-muse-ai-now-available-as-dedicated-ipad-app/story
- https://sourceforge.net/app/meta-muse/ (Windows browser-only, unverified)
- https://www.iphoneincanada.ca/2026/09/18/metas-muse-ai-agent-is-now-available-in-canada/
- https://9to5mac.com/2026/12/07/metas-muse-ai-agent-expands-to-the-eu-following-us-charm-hardware-release/
- https://www.mobileworldlive.com/meta/meta-lands-muse-ai-agent-in-europe/
- https://www.testingcatalog.com/muse-ai-agent-from-meta-is-now-available-in-the-eu.md
- https://yourstory.com/ai-story/why-meta-muse-isnt-in-india-zuckerberg-explain
- https://www.usecarly.com/blog/meta-muse-availability/
- https://propakistani.pk/2026/10/03/meta-launches-muse-gadgets-and-a-new-smart-home-device/
- https://github.com/facebookincubator/muse-gadget-sdk
- https://pytorch.org/blog/muse-spark-open/ ; https://thenewstack.io/meta-muse-spark-open/ ; https://www.deeplearning.ai/the-batch/with-muse-spark-meta-pivots-away-from-its-open-weights-llama-strategy
- https://www.newsbytesapp.com/news/science/meta-updates-muse-agent-and-meta-ai-to-boost-recall/tldr
- Meta AI in MENA (context): https://about.fb.com/news/2025/02/meta-ai-launches-in-the-middle-east-empowering-new-era-of-creativity-and-connection
OpenAI dots context
- https://www.bgr.com/2272332/openai-devday-2026-announcements/ ; https://decrypt.co/379584/openai-ai-agents-computers-devday-2026-everything-announced ; https://www.axios.com/2026/09/29/openai-dev-day-2026-dots-space-sol
Open source
- https://github.com/nano-muse/nanoMuse (README via raw.githubusercontent.com) ; https://arxiv.org/abs/2610.08699 ; https://nanomuse.cn
- https://github.com/OpenMuseAgent/OpenMuse (archived README)
- https://github.com/yincongcyincong/MuseBot
- https://github.com/diggerhq/openmuse ; https://github.com/CopilotKit/OpenMuse ; https://github.com/leepokai/Codync ; https://github.com/Anil-matcha/suparagent
