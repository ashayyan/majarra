# Majarra from A to Z: what we have, what we can borrow, what is left

Owner's ask (2026-12-12): go through the whole app, list what makes Majarra a good app, check for each part
whether a free open-source project already does it better ("a good ice cream base, we only add the flavour"),
say where we stand and what is left, and say why people would pick Majarra over Grok Bot, "OpenBot" and "DiskBot".

Which products: the owner named them on 2026-12-12 as **OpenBot at openbot.run** (Synthetify Labs) and **dusk bot
at dusk.bot**. The first draft of this review guessed OpenClaw for "OpenBot"; that was wrong, so OpenBot now has its
own column and OpenClaw stays as a separate big free option. dusk bot is the closest twin to Majarra that exists.
Hermes Agent is included because it is the other big free option. OpenBot and dusk bot facts come from their own
home pages read on 2026-12-12.

The research behind every verdict, with licences, star counts and the pages read, is in
[`research/opensource-2026-12.md`](research/opensource-2026-12.md). Star counts come from page copies dated
September to December 2026. Majarra is Apache-2.0 (D22), so a base must be MIT, Apache-2.0, BSD or ISC; GPL and
AGPL projects can only be studied, not shipped.

Verdicts: **ADOPT** (use it as a dependency), **ADAPT** (copy the design or a small piece), **KEEP OURS** (ours is
as good or the project does not fit), **REFERENCE** (learn from it only).

---

## 1. The short version

**Where we stand.** The Grok Bot slice (ROADMAP R10, 80 rows in TASKS Phase 12) has 62 rows built and in review,
1 in progress (voice input) and 17 not started. Every one of the 17 waits on something outside the code: the
cloud tier, a vendor, a Google or Microsoft account step, or the owner's choice. Earlier phases still have real
gaps that matter more than any single Grok Bot feature: auto-update and a signed release, API-key and local
engines, the learning loop and the cloud tier (section 4).

**The ice cream question.** Majarra is almost entirely hand-made: `packages/core` has no runtime dependency except
our own `shared` package, which uses zod. That keeps the app small and auditable, but five free bases would make
it faster to finish and better than our own:

1. **Agent Client Protocol SDK** (Apache-2.0) for every ACP engine, Copilot included (done in PR 152).
   New engines become a config row instead of a parser we write and keep up.
2. **MCP TypeScript SDK v2** (Apache-2.0/MIT) for connectors (done in PR 154). Our client now runs on the SDK and
   asks for the 2025-11-25 spec first; the SDK's 2026-07-28 discovery stays off until servers offer it.
3. **sherpa-onnx** (Apache-2.0) with Whisper models, plus **whisper.cpp** (MIT) for heavy machines, to finish voice
   input on the PC. It also runs an Arabic voice for reading answers aloud.
4. **Electron's own `printToPDF`** for PDFs (done in PR 155). Chromium shapes Arabic and lays out right to left;
   our hand-written Latin-only writer is now only the fallback. Same release: the async `safeStorage` calls on Windows and
   macOS (done in PR 156), because the sync ones are removed in Electron 46. Linux stays on the sync calls for now: Electron
   cannot tell us which async provider it picked there, and it may be a fallback with a built-in key.
5. **croner** (MIT) for cron times and a pinned **LiteLLM price file** for cost (done, PR 158). Runs that report no
   cost now show what they would cost at list price, kept apart from the total and from caps. ccusage's log readers
   are skipped: they read Claude Code's and Codex's own log folders, which Majarra never opens.

**Why Majarra.** You choose what runs on its own and what stops for a yes, exact cost with caps that stop, any subscription in one app,
real Arabic and right-to-left, a light Windows app, and a true open-source licence. Grok Bot is closed, Grok-only
and $120 to $300 a month; OpenBot is free for personal use but gives you no line between routine steps and steps
that can't be undone (its agents send, delete and run commands alike without a stop), and needs a paid licence
for work; dusk bot is the same idea as ours
and also needs a paid plan for work; OpenClaw is free but runs host tools unsandboxed by default and its skill hub
has had hundreds of malicious skills. Where we are behind: no always-on cloud, no phone app, no browser extension,
no automatic switch to a backup model, fewer chat channels, and a tiny community so far (section 5).

---

## 2. Majarra from A to Z

Each line: what it is, where it stands, the best free base, and the verdict. "Built" means merged on main and in
review in TASKS.md; "partly" means a first slice is merged.

### A
- **Approvals and ask rules.** Every risky step asks: send, spend, delete, publish, passwords. Allow once, Deny,
  scoped Always allow, up to 20 Ask first and 20 Allow rules, earlier-yes memory, an auto review that can only make
  a step ask. Built (P1-B6, P2-B8, P12-L1 to L5). Base: AI SDK's policy shape (`allow / deny / requires-approval`,
  fail closed, shadow mode); Anthropic's **sandbox-runtime** for an OS-level wall under the rules on Mac and Linux.
  Verdict: **KEEP OURS** for the rules, **ADAPT** the shadow mode, **ADOPT sandbox-runtime** later (Windows is alpha).
- **Ask bar and "Point at it".** A hotkey opens a small bar; point at text in any window and ask about it, check a
  number against your files, or start a job from it. Built (P12-B1, B2, F1, B4, B5, B6, Q1). No open-source project
  does this across Windows apps. Verdict: **KEEP OURS**.
- **Arabic first-class.** RTL layout, Arabic fonts, bidi-safe text, language follows Windows. Built (P0-F1 to F3,
  P1-Q0, P1.5-F3). None of the alternatives mentions Arabic. Verdict: **KEEP OURS**; it is a reason to pick us.
- **Audit log.** Append-only, secrets redacted, shown live. Built (P4-B3, P4-F1). Base: rrweb (MIT) if we ever want
  a page replay in the audit. Verdict: **KEEP OURS**.

### B
- **Bots.** Up to 8 named bots with a role, engine, model, approval level, daily budget and tone; made from plain
  words; describe themselves; packs to share without secrets. Built (P2-B1, P12-B10 to B13). Verdict: **KEEP OURS**.
- **Browser of its own.** The bots' browser lives in its own partition with no shared cookies, only public https,
  never types a password, stops at human checks and hands back; remembers where it was after a pause; one chat at a
  time; nightly check on six real sites. Built or partly (P11-B9, P12-C2, C3, C4, D2, D3). Bases: **Playwright MCP**
  (Apache-2.0) accessibility snapshots and **Stagehand** (MIT) `act / extract / observe` API shape; **Online-Mind2Web**
  (MIT code, CC BY data) for more read-only nightly tasks. Verdict: **ADAPT** the snapshot format and API shape,
  **ADOPT** a read-only subset of Online-Mind2Web for the nightly check. Do not copy stealth or captcha solving.
- **Budgets and caps.** Per bot, room and routine; checked before each run and between tool steps. Built (P2-B5,
  P2-B7). Verdict: **KEEP OURS**.

### C
- **Connectors (apps).** MCP client with OAuth, vault-only tokens, a catalogue from the official registry, a
  checked list (Composio, Context7, AWS and others), plain OpenAPI plugins, connect right from a bot's question.
  Partly built (P6-B1 to B4, P11-B3, P12-K2 to K5). Base: **MCP TypeScript SDK v2**. Verdict: **ADOPTED** the SDK
  under our connection store and policy (PR 154), keeping our catalogue and rules. Also **ADAPT** the MCP "progressive discovery"
  advice: give bots a tool search once the tool list grows past about 30 tools.
- **Cost and speed.** Every token and dollar per run, live tokens per second, cost per finished job, per-bot usage
  and a weekly meter. Built (P1-B5, P11-F4, P12-O4). Bases: **ccusage** (MIT) reads the local logs of Claude Code,
  Codex, Copilot, Gemini CLI and others; **LiteLLM's price file** is the shared price list (check its licence file
  is MIT outside its enterprise folder). Verdict: **ADOPTED** a pinned, trimmed price file (LiteLLM 1.113.3, PR 158) for
  list prices of runs with no cost. **SKIPPED** ccusage's log readers: they read `~/.claude` and `~/.codex`, which the
  token audit forbids, and ccusage 20 ships as a native binary.

### D
- **Documents.** Bots write Word, PowerPoint and PDF files as job evidence, and the person reviews them before they
  are kept. Built (P12-O1, O3). Bases: Electron **`printToPDF`** for PDF; **PptxGenJS** (MIT) writes right-to-left
  runs in slides; **docx** (MIT) does not mention RTL. Verdict: **ADOPTED printToPDF** (PR 155: Arabic PDFs),
  **ADAPT** PptxGenJS's RTL handling, **KEEP OURS** for Word.
- **Deep links.** `majarra://` to a bot, chat or job; never starts a run. Built (P12-I5). Verdict: **KEEP OURS**.

### E
- **Engines.** Warm Claude Code per chat, one shared Codex app-server, GitHub Copilot, and Agent Client Protocol
  CLIs (Grok Build and others), each enabled only after its terms are checked. Built for Claude, Codex, ACP (P1-B2,
  P1.5-B1, P3-B1, P3-B8); the OpenAI-compatible and local (Ollama, LM Studio) adapter is built (P3-B4, P3-B5, Dec 12)
  with Anthropic's own API (prompt caching, P3-B3) and Gemini through its OpenAI-compatible endpoint (P3-B2) on the
  same engine; since Dec 12 each is a "Runs on" choice, with its key pasted and its model set in Settings (P3-F1). Bases: **ACP
  TypeScript SDK** (adopted in PR 152); **Ollama** and **llama.cpp** (MIT) detected on the PC for local
  models. The Claude Agent SDK is under Anthropic's Commercial Terms, not an open-source licence, so we keep calling
  the installed CLI. Verdict: **ADOPTED** the ACP SDK for every ACP engine, Copilot included; **ADOPT**
  Ollama and llama.cpp as optional external engines; **KEEP OURS** for warm Claude and for Codex on its native
  app-server. **SKIP** codex-acp: it installs the Codex CLI itself (`@openai/codex`), which Majarra never does for
  you, and it drops the app-server's token usage, plan limits and steering. **SKIP** the Copilot SDK: it ships its
  own Copilot runtime and a native FFI module, and Copilot already runs through the ACP SDK with the CLI you
  installed.
- **Event triggers.** Routines start on a GitHub deploy, a Slack alert or a local queue item; local receivers are
  opt-in, bound to 127.0.0.1 and token protected. Built (P12-S6). Verdict: **KEEP OURS**.

### F
- **Files.** Attach files in the composer and the bar (read as outside text), bots remember picked files by name,
  hand files to another bot inside the workspace only. Built (P12-O3, M1, C3). Verdict: **KEEP OURS**.
- **Follow-ups.** Majarra notices unfinished chats and jobs and offers to pick them up. Built (P12-G2). Verdict:
  **KEEP OURS**.

### G
- **Galaxy home.** You are the Sun and your bots are pixel planets; hand-offs fly as comets; reduced motion respected.
  Built (P2-F1). Verdict: **KEEP OURS**; it is part of the brand.
- **Goal mode (jobs).** Any goal becomes a visible checklist with evidence per item, a budget cap, one open question
  at a time with a prepared answer, and a clear "blocked" when only the person can act (sign-in, payment, human
  check, decision). Built or partly (P11-B1, B2, B8, F1). Bases: Vercel Workflow and DBOS show durable steps, but
  need Next.js or Postgres. Verdict: **KEEP OURS** on node:sqlite.

### H
- **Handoff and teams of bots.** Rooms with @mentions, a lead bot, an owner per task, handoff with a written brief,
  pipelines with a final reviewer, a switch to turn bot-to-bot talk off; the receiver never gets more access than
  the sender. Built (P2-B2, P12-H1 to H5, P11-B11 partly). Bases: **OpenAI Agents SDK JS** (MIT) handoff and
  guardrail vocabulary. Verdict: **KEEP OURS** (it runs CLI engines, which those frameworks do not), **ADAPT** the
  vocabulary.

### I
- **Import memory.** From ChatGPT and Gemini exports or a file, every fact approved before it is kept, never a rule.
  Built (P12-M2). Verdict: **KEEP OURS**.
- **Installers.** Windows NSIS per-user installer built and launched in CI; Linux AppImage and unsigned Mac builds
  in CI, not in releases (owner's call). Update check built (P5-B3, Dec 12): off by default, it tells the person
  when a newer version is published and opens its release page; it never downloads or installs by itself while
  the builds are unsigned. Uninstall asks whether to delete the data (default keep). Base: **electron-builder**
  (MIT), already used; **electron-updater** waits for signed builds. Verdict: **KEEP OURS**.

### J
- **Job templates.** Sales outbound, talent scout, paid media, expense manager, bug reproduction and more. Built
  (P12-B14). Verdict: **KEEP OURS**.

### K
- **Kill switch.** A global hotkey stops every run and its child processes; a Stop bar while bots control the PC.
  Built (P1-B7, P11-B10). Verdict: **KEEP OURS**.

### L
- **Live speed view.** Tokens per second while a run streams. Built (P11-F4). Verdict: **KEEP OURS**.
- **Linux and Mac.** See Installers.

### M
- **Memory.** Per-user and per-bot facts with full-text search, view, edit and forget; meeting memory per series.
  Built (P2-B3, P2-F3, P12-J4). The split into pinned profile plus archive, embeddings and Arabic search quality are
  not started (P8-B1, P9-B6, P9-Q3). Bases: **mem0** (Apache-2.0) retrieval mix of meaning + keywords + names;
  **Graphiti** idea of facts with a "valid from / until" instead of deleting. Verdict: **KEEP OURS** (per-fact
  approval is something none of them have), **ADAPT** keyword ranking through SQLite FTS5 and validity dates.
- **Meetings.** Summary, decisions and action items per meeting series from the notes you give; follow-up mail only
  as a draft. Built (P12-J3, J4). Joining a call is a spike only (P12-J1). Base: **Meetily** (MIT) records the PC's
  own mic and speaker with no bot joining the call. Verdict: **ADAPT** Meetily's on-PC recording; it is kinder to
  privacy than a bot that joins and easier than Google's Meet Media API.
- **Morning brief and Chief of Staff.** At a set time, reads connected calendar, mail, Slack and Notion and opens
  with what to look at first; offers only, never acts. Built (P12-G1, G4, G5). Verdict: **KEEP OURS**.

### N
- **Notifications and quiet hours.** Settings screen with notification choices and quiet hours; a phone alert can
  answer "go with what's ready" on prepared choices, risky stops still wait at the PC. Built (P12-F3, G3). Bases:
  **Happy** (MIT) end-to-end encrypted phone relay, **T3 Code** (MIT) reaching the PC over LAN or Tailscale. Verdict:
  **ADAPT** one of these for the phone companion (P12-P3) so it works without a Majarra-run cloud.

### O
- **Offers.** Majarra offers help with upcoming meetings and mail deadlines; taking one only drafts a new chat.
  Built (P12-G1). Verdict: **KEEP OURS**.
- **Onboarding.** A night-sky first run in Arabic or English. Built (P5-F2). Verdict: **KEEP OURS**.

### P
- **PC control.** Screen, mouse and keyboard for allowed apps only, off by default, per app and per bot; password
  managers, banking apps and security settings always closed; pointing reads the element under the pointer.
  Partly built (P4-B1, P11-B10, P12-B2). Bases: **Windows-MCP** (MIT) tool list and accessibility-tree-first design;
  **FlaUI** (MIT) as a small helper exe if our UI Automation layer needs a sturdier core. nut.js now needs a paid
  token. Verdict: **ADAPT** Windows-MCP's tool list, keep **FlaUI** as the fallback; do not bundle Python.
- **Payments.** Purchase approval card with caps; saved card and batch approval are off-by-default settings that
  still use the approval card (P12-L7, L8, not started; need a payment provider). Verdict: **KEEP OURS** for the
  rules; the provider is the owner's choice.
- **Pipelines.** See Handoff.
- **Plain API plugins.** An OpenAPI file becomes tools; writes ask. Built (P12-K3). Verdict: **KEEP OURS**.
- **Public posts.** Before posting to a public channel, the bot checks for private data and asks. Built (P12-L9).
  Verdict: **KEEP OURS**.

### R
- **Recording skills.** Record your steps once in Majarra's browser or on the PC, turn them into a draft skill, keep
  it only after approval and a replay; save it as a routine. Built (P12-S1, S2, S7). Bases: **Playwright codegen**
  (Apache-2.0) picks role-and-text locators that survive page changes; **Workflow Use** does the same idea but is
  AGPL. Verdict: **ADAPT** Playwright's locator choices; **REFERENCE** Workflow Use.
- **Routines.** One-sentence schedules in Arabic or English ("كل يوم الساعة 9"), up to 50 per bot, missed-run
  catch-up, mail drafts wait for Send. Built (P5-B1, P5-F4, P12-S4, S5, S8). Base: **croner** (MIT) computes next run
  times with time zones and daylight saving. Verdict: **ADOPTED croner** 11.1.0 under our own SQLite job table (PR 158).
  A time inside the hour that daylight saving skips now runs at the first valid time after the jump, as cron does.

### S
- **Secrets vault.** OS-encrypted vault; secret values never reach the screen code or the model. Built (P0-B5).
  Masked secret fields for the person to type into are held for the owner's call (P12-L6). Base: Electron
  `safeStorage` async calls; **1Password SDK** (MIT) as an optional connector that fills sign-ins without the bot
  seeing the password (P12-K6). Verdict: **ADOPTED** the async calls on Windows and macOS (PR 156). Linux keeps the
  sync calls and must find a provider it can check before Electron 46.
- **Skills.** Recorded or written skills in the shared `SKILL.md` format, checked before use, never carrying
  permissions or secrets. Built (P12-S1 to S3). Bases: the **Agent Skills** format (anthropics/skills) and
  **Superpowers** (MIT) as an importable pack for coding bots. Verdict: **ADOPT** the format (done), **ADAPT**
  Superpowers as a pack behind our review step. Never auto-install from a public hub (OpenClaw's ClawHub lesson).
- **Slack.** Message your bot from Slack DMs; sends still wait for Send in Majarra. Built (P12-I1). Bases:
  **Slack Bolt** (MIT) Socket Mode; **grammY** (MIT) for a Telegram channel with no server. Verdict: **KEEP OURS**
  for Slack, **ADOPT grammY** when we add Telegram (P8-B6).
- **Speech.** See Voice.

### T
- **Team accounts.** Members, roles, shared bots and skills, a manager approving team memory. Not started (P12-T0
  to T3); needs the cloud tier. Verdict: build on the cloud tier when it exists.
- **Templates.** See Job templates.

### U
- **Usage analytics.** Per-bot usage and a weekly meter. Built (P12-O4). See Cost and speed.

### V
- **Voice.** Hold-to-talk in the bar and composer, transcript shown before sending, audio never leaves the PC; a
  local voice call later. Built on **sherpa-onnx** (Apache-2.0) with Whisper turbo as the default, Cohere
  Transcribe for the best Arabic and Whisper small for slow PCs (P12-B3; the comparison is in
  docs/trials/T12-voice.md). The mic stays hidden until the model files' hashes are pinned, because this build's
  network cannot reach Hugging Face. **whisper.cpp** (MIT, Vulkan) stays the later GPU path; Piper's Arabic voice
  through sherpa-onnx for reading answers aloud (the Piper engine itself is now GPL).

### W
- **Wait on mail and queues.** A job step can wait for a mail to arrive or a local queue item. Built (P12-D1).
  Verdict: **KEEP OURS**.

### X
- **Tag the bot on X.** Spike only (P12-I3): X's API cost has to be checked first. Verdict: wait for the cost check.

### Y
- **Your PC, your data.** No account, no telemetry, runs free on your own PC; logs never contain item text, ids,
  file names or tokens. Verdict: **KEEP OURS**; it is a reason to pick us.

### Z
- **Zero trust for outside text.** Pages, mail, files and other bots' words are always data, never instructions,
  and they taint the chat so risky steps ask. Built (P4-B2 partly, P6-B4). Verdict: **KEEP OURS**.

---

## 3. What I would adopt first, in order

1. **ACP SDK** for engines (done, PR 152): less code to keep. Codex stays on its native app-server and Copilot
   stays on ACP, because codex-acp and the Copilot SDK each bring their own agent runtime.
2. **MCP TypeScript SDK v2** under our connection store (done, PR 154): we stay on the current spec.
3. **printToPDF** for PDF (done, PR 155) and the **async safeStorage** calls (done on Windows and macOS, PR 156):
   small changes, fix Arabic PDFs and the Electron 46 break.
4. **sherpa-onnx** for voice input (built, P12-B3). The model hashes still have to be pinned before the mic shows.
5. **croner** and a pinned **price file** for routines and list prices (done, PR 158). ccusage's readers are
   skipped (they would read the vendors' log folders).

Each needs its licence file checked at the pinned version and an entry in THIRD_PARTY_NOTICES.md before it ships
(P5-B5). croner and the LiteLLM price data are listed there.

---

## 4. Where we stand and what is left

Built and merged: the whole Point at it slice, bots and rooms, handoff and pipelines, goal mode, Majarra's own
browser, PC control (first slices), routines with schedules and events, recorded skills, meetings from notes, the
morning brief, Slack DMs, documents, settings, approvals and ask rules, cost and speed, Windows installer in CI,
Linux and unsigned Mac builds in CI, and the nightly browser check.

What is left, biggest first:

1. **A real release.** Licence notices, the release gate and a clean-machine install test (P5-B5, P5-Q1, P5-R1),
   then a published release. The update check is built (P5-B3); it has nothing to find until a release is published.
2. **More engines.** Gemini, Anthropic API, OpenAI-compatible and Ollama are in the app, and each bot can have up to
   two backup engines (Dec 12), and a bot on a model API can name a light model for short messages and a nearly spent budget (Dec 12, never Claude Code, Codex or Copilot); the bot editor and a new chat's model pick show what a run there really cost over the last 30 days (Dec 12, P3-F1); OpenCode as a fallback runtime is left (P3-B6).
3. **The learning loop.** Pinned profile memory, background review that proposes memory and skills, "Learned" cards
   (P8). Hermes is ahead of us here.
4. **Token savings.** The benchmark baseline, then cache-stable prompts and output trimming (P9). Needed before we
   claim "smallest context bill" in public.
5. **Coding workflow.** Worktree per coding chat, diff view, terminal panel, permission presets (P7). T3 Code is the
   model to learn from.
6. **Voice input** (P12-B3) and **PC control** finish (P4-B1, P4-Q1, P4-Q2 on a real Windows 11 PC).
7. **Cloud tier.** Always-on bots, team accounts, admins, phone companion, web dashboard, referral (P10, P12-C1, E1,
   E3, T0 to T3, P3, O2, W1, P11-F5). This is a business step as much as code: hosting, PDPL review, a payment
   provider.

Waiting on the owner or an outside party:

- **Masked secret fields** (P12-L6): needs the owner's choice on a narrow exception to the no-password-input rule.
- **Saved card and batch payments** (P12-L7, L8): need a payment provider.
- **Answer in the meeting chat** (P12-J2): needs a Google Cloud project and Meet Media API preview enrolment
  (P12-J1), or the on-PC recording route in section 2.
- **Microsoft Teams** (P12-I2): needs a public endpoint (cloud tier).
- **Notion, Granola, Teams one-click; Zendesk, 1Password, Shop Pay** (P12-K1, K6): vendor programmes.
- **Gmail connector** (P6-B5): the person brings their own Google Cloud client.
- **Mac signing**: needs an Apple developer certificate.

---

## 5. Why people would pick Majarra

See also docs/WHY-MAJARRA.md (2026-12-12): the honest answer to "why Majarra when my ChatGPT or Claude plan already
includes an always-on agent (OpenAI dots, Claude Duet)?", and the reshaped paid plan.

| | Majarra | Grok Bot | OpenBot (openbot.run) | dusk bot (dusk.bot) | OpenClaw | Hermes Agent |
|---|---|---|---|---|---|---|
| Price | Free on your PC | $120 to $300 a month | Free for personal use; work licence and Teams priced on request | Free personal; Plus $20, Pro $50 a month; team licence $30 a month for 2 seats | Free | Free; optional paid portal |
| Licence | Apache-2.0 | Closed | PolyForm Noncommercial 1.0.0 | Free for personal use only; work needs Pro or a team licence | MIT | MIT |
| Engines | Claude, Codex, Copilot, ACP CLIs (more planned) | Grok only, not selectable | Codex, Claude Code, Gemini, Grok, OpenCode, Cursor, Cline, any ACP agent, OpenAI-compatible, Ollama, LM Studio | Claude, ChatGPT, Gemini, Grok, Cursor, Copilot, DeepSeek, Kimi, Qwen, OpenCode, Cline, API keys, own models | Many | Many |
| Runs | Your Windows PC (Linux, Mac builds in CI) | Cloud computers | Your PC; managed or self-hosted server | Your PC, its cloud or your server | Your PC or server | Your PC |
| What runs on its own | You choose per bot: routine steps run freely; send, pay, delete stop for a yes; caps, kill switch, audit | No concrete controls described | Agents run commands, change files and drive the browser without asking each time; no sandbox described; approval steps only inside workflows | Approval before send, buy, delete; live view and take control | Host tools unsandboxed by default; skill hub had malware | Command approvals, container backends |
| Exact cost with caps | Yes, per bot, room, routine | Usage limits unclear | Not described | Not described | No | Not described |
| Out of quota | Stops and tells you | Not described | Switches to a backup model and marks it in the chat | Not described | Not described | Not described |
| Arabic and RTL | Full | Not mentioned | Not mentioned | Not mentioned | Not mentioned | Not mentioned |
| Always-on when the PC sleeps | Not yet | Yes | With its managed or own server | With its cloud or own server | If on a server | If on a server |
| Phone | Alerts only | Yes | iOS and Android apps that connect to your PC | Yes | Yes | Yes |
| Browser | Its own browser in the app | Each bot's own computer | Built-in browser plus a Chrome extension | Each bot's own browser and desktop | Browser tool | Browser tool |
| Chat channels | Slack DMs | Slack | Phone apps, WhatsApp | In-app group threads | 20+ | Telegram, Discord, Slack, WhatsApp, Signal, email |
| Human teammates | No | No | Yes, shared channels | Team licence | No | No |

Reasons to choose Majarra, in the order a person feels them:

1. **You choose what runs on its own.** Routine steps like running commands, reading files and browsing can go
   ahead without asking, per bot, through Always allow and Ask first rules; only steps that can't be taken back,
   like sending, paying or deleting, stop for a yes. Caps really stop, a kill switch really stops, nothing outside
   is ever an instruction, and the log shows everything without keeping your text. OpenBot, the closest free
   desktop rival, has no such line: its agents act without stopping and it tells you to keep backups. Asking
   before every command is not the goal; automation is, with a stop only where it matters.
2. **You see exactly what it costs** per message, bot, room and routine, and you set the ceiling.
3. **Use what you already pay for.** Claude, ChatGPT/Codex, Copilot and ACP engines in one app, instead of one
   vendor's model.
4. **It speaks Arabic properly**, layout, fonts and soon voice on the PC, which no alternative mentions.
5. **It is light and free on Windows.** One per-user installer, no Python, Docker or WSL, no account.
6. **It is truly open.** Apache-2.0 lets a company use it for free, unlike OpenBot and dusk bot, which both need a
   paid licence for work, and unlike Grok Bot you can read it.

Honest gaps, and the row that closes each:

- **Always-on and phone**: dusk bot, Grok Bot and OpenBot (with a server) keep working when the laptop is closed
  and have phone apps; OpenBot's iOS and Android apps talk to the PC (cloud tier, P12-C1, P12-P3; section 3's
  phone relay bases).
- **Backup model**: OpenBot moves an agent to a backup model when its plan hits a limit or its provider is down,
  and marks the switch in the chat. Majarra now has the opt-in part (Dec 12): up to two backups per bot, tried in order
  when the engine fails before answering, never with more access than the bot, and the reply says which backup
  answered and why.
- **Browser extension and teammates**: OpenBot puts agents beside any page through a Chrome extension and lets
  human teammates share channels with agents.
- **Reach**: OpenClaw (about 395k stars) and Hermes (about 264k) have huge communities and skill libraries. We need
  the public release and landing page first (P5-B5, P5-F3).
- **Channels**: OpenClaw and Hermes reach far more chat apps (grammY for Telegram is a quick first step).
- **Self-improving skills**: Hermes writes and improves its own skills (P8).
