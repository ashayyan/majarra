# ROADMAP.md — Majarra after v1 (research + design)

Owner: Architect. Status: proposed 2026-12-10, not started. v1 (PLAN.md §6, Phases 0–5) stays first:
nothing here starts before Phase 1 exits, and nothing here changes a Phase 0–5 task.
Tasks live in docs/TASKS.md under "Roadmap phases 6–10". Sources are listed under each section; facts we could
not confirm are marked *(unverified)*.

**Update 2026-12-11:** competitor gap study in [`COMPETITORS.md`](./COMPETITORS.md) (reports in `research/competitors/`).
Decisions D21–D24 (PLAN §9): language follows Windows, Apache-2.0, new Phase 1.5 "Speed core" before Phase 2, ACP adapter
moves to Phase 3. R7 below maps every gap to a phase; R8 covers the open-source release and the landing page.

Ground rules carried from PLAN.md: local-first, one owner per task, TDD, secrets only in main via `safeStorage`,
never read vendor token files (AC5), ideas not copied code unless a licence clearly allows it, our own names and art.

---

## R0. North star: finish the job (D25, 2026-12-11)

Majarra is not a chat bot. Ask it for a website and it builds the site, deploys it, finds a domain, asks you once to
approve the purchase, buys it with the card you saved, points the domain at the site and reports back with the live
link. The owner's words: "something that can get the job done, from 0 to 100%".

**The owner's brief, 2026-12-11 (second note).** "I don't want you to stop until you ship the full product, not only a
version 1." The target is a bot that can do anything once the right tools are connected:

- **"Build me a website":** it builds the site from scratch, designs with Canva or Figma, deploys it, finds a domain,
  asks to buy it, buys it with the saved card after approval, and reports the live link.
- **"I need an iPhone app":** it plans the app, tells the person which tools it needs (for example an Apple Developer
  account, a cloud build service, an App Store Connect key), asks them to connect each one, builds, tests on a
  simulator or cloud device, and prepares the submission. Signing up, paying Apple and accepting Apple's terms stay
  the person's steps.
- **"Start a SaaS company":** it plans the product and the business, builds and deploys the product, sets up billing,
  domain, email and analytics, and prepares the company paperwork. Anything that signs, files or accepts terms in
  the person's name is handed to them to sign.

"Asks for the tools" is part of the job: when a step needs an app that isn't connected, the bot names the app, says
why, and offers the connect card (R1, P11-B3), then carries on once it is connected.

**The owner's third note, 2026-12-11.** "The website and the domain are just an example." Goal mode is general: the
same loop (plan, work to the end, prove it, ask once at a hard block) runs any job that the connected apps or the
bot's own browser can reach:

- **Build:** apps and websites, from design to a live link.
- **Book:** a table, a trip, an appointment. A booking that charges or holds a card is a purchase and gets its own
  approval card.
- **Buy:** shopping (for example Amazon) and food orders, where the store or delivery service has a connector, an API
  or a site the bot's browser can use (R9). Checkout is always an approval card; where a site needs the person's own
  sign-in or a card typed in, the bot prepares everything and hands that one step to them.
- **Use the PC:** apps on the person's own computer (for example Spotify), only after they allow it (R9).

When a job can't be done with what is connected, the bot says what is missing instead of pretending (P11-B8).

**One example run, in the owner's words (2026-12-11, "just an example, not the full outcome").** With Supabase,
Vercel, GitHub and a design app connected, "build me a site" goes: design it in Figma (or whichever design app is
connected), set up the Supabase database, put the code in a GitHub repository, find and buy the domain (approval
card), deploy to Vercel, point the domain at it and hand the person the live URL. The same pattern holds for any
other set of connected apps.

**The main bot builds its own team (P11-B11).** For a big job the main bot can create specialised bots (a designer,
a database bot, a deploy bot) and run subagents for parts of the work in parallel, then join their results. They
work inside the job: they share its budget cap and the person's approval rules, can never have more access than the
main bot, show in the job view, and job-only bots are removed when the job ends unless the person keeps them.

The bar is the leaders in this category: T3 Code for a fast, many-engine workspace (R2) and Hermes Agent for a
self-improving agent that reaches the person anywhere (R3). Majarra should match them where they are strong and beat
them on finishing the job, speed and cost (D27). Version 1 (Phases 0–5) is a milestone, not the finish line: the
phases after it (6–11) are the product.

**What "done" means for a bot run**

1. **Plan, then work to the end.** A job becomes a checklist the person can see. The bot works through it, retries
   what fails, switches approach when stuck, and only stops when every item is checked or it reaches a hard block.
2. **Hard blocks are the only reason to stop.** A login only the person can do, a payment, a CAPTCHA, a choice that
   changes the outcome, or a cap reached. The bot asks once, in the UI language, with everything prepared, and resumes
   the moment it gets the answer (a routine, a phone notification or the app itself).
3. **It proves it finished.** Every job ends with evidence: a live URL that loads, tests that pass, a file that
   exists, a receipt. "I think it's done" is not done.

**What it can reach**

- **Engines (D26):** every major agent CLI the person already pays for, so the work runs on their own plan.
- **Connections (R1):** a catalogue of apps through MCP (the official MCP registry plus vetted hosted servers), so
  "connect your apps" is one click per app: GitHub, Google, Notion, Slack, Canva, Figma, Vercel, Cloudflare,
  Stripe and the long tail. Target: 1,000+ connectable apps, with a quality tier for the ones we test.
- **Design and build:** Canva and Figma through their official MCP servers / APIs; build and deploy through
  Vercel, Netlify or Cloudflare APIs.
- **Purchases:** domains first (registrar APIs), then other purchases the job needs.

**Money rules (non-negotiable)**

- The model never sees a card number. Cards are stored by a payment provider as a token (or an agentic-commerce
  credential such as a network token); Majarra's main process holds only the token.
- Every purchase is shown as an approval card: what, from whom, the exact price with tax, and why the job needs it.
  The person approves each one. No standing "auto-buy" in v1 of this phase.
- Hard caps per purchase, per day and per bot, set by the person; a purchase over a cap is refused, not asked.
- Every purchase lands in the audit log (P4-B3) with the receipt.

**How we know we're winning (D27)**

A public benchmark, run in CI where it can be and on a real PC where it must: Majarra's own overhead per turn,
tokens per finished task, and the share of jobs finished end to end, against the same engine run bare and inside
T3 Code and Hermes Agent. We publish the numbers, including where we lose.

Tasks: Phase 11 in TASKS.md. Research: docs/research/engines-2026-12.md (engines, finish-the-job patterns, payments).

---

## R1. Connections (GitHub, Notion, Gmail, Calendar, Drive, Slack, …)

### Options compared

| | A. Composio SDK | B. MCP servers (official, hosted) | C. Native OAuth in the app |
|---|---|---|---|
| Cost | Free 10k tool calls/mo, hard stop; "Standard" $18/seat/mo + $0.005/call, still "coming soon" [1] | Free (servers are vendor-run) | Free, except Google restricted-scope assessment for Gmail (yearly third-party audit) [9][10] |
| OAuth on desktop | Composio's managed OAuth apps or your own; done in their cloud [2] | MCP auth spec: OAuth 2.1 + PKCE, RFC 9728/8414 discovery, localhost or HTTPS redirects [5] | RFC 8252: system browser, PKCE, loopback `127.0.0.1:<any port>` or custom scheme; embedded secret is not secret [8] |
| Where tokens live | Composio cloud, even with your own OAuth app [3] | On the user's PC (our vault) | On the user's PC (our vault) |
| Desktop fit | Project API key must stay secret, so it needs a small backend of ours *(our inference from [4])* | Good: one MCP client covers many apps | Good for GitHub; Notion needs `client_secret` at token exchange [12]; Slack PKCE limits bot scopes [11] |
| Risk | May 2026 breach: ~0.3% of connections incl. 5,001 GitHub connections, 5,241 API keys potentially exposed [3a] | Community servers get archived (old Notion and Slack servers) [6][7] | DPAPI protects against other Windows users, not other apps of the same user [13] |

Official hosted MCP servers today: GitHub `api.githubcopilot.com/mcp/` (MIT, PAT or OAuth) [14]; Notion
`mcp.notion.com/mcp` (OAuth; SSE endpoint retires 2027-02-23) [6]; Slack `mcp.slack.com/mcp` (needs our own Slack app) [7];
Google Gmail/Drive/Calendar remote MCP servers (need our own Google Cloud project and client; Gmail scopes still restricted) [15].

### Decision

**B + C: one spec-compliant MCP client in `packages/core`, pointed at official hosted servers, with OAuth done natively
in main. Composio is opt-in only, never the default.** Reasons: tokens stay on the user's PC (local-first), no per-call
bill, one client covers every MCP server, and a third-party breach can't leak our users' tokens.

- v1.x connectors, in order: GitHub (device flow or OAuth app with expiring tokens [16]), Notion (hosted MCP),
  Google Calendar + Drive (`drive.file`, Calendar scopes; *(unverified)* sensitive not restricted, so no paid audit),
  Slack (our app, PKCE, user scopes only).
- Gmail: (a) "bring your own Google Cloud client" for power users (personal-use exemption [10]); (b) later, pay for
  restricted-scope verification once there are users. Cost is not published; one forum report says ~$540/yr *(unverified)*.
- Composio: optional "cloud connector" for long-tail apps with no official MCP server, labelled "tokens stored in Composio's cloud",
  through a tiny backend so no Composio key ships in the app. Only after the cloud tier (R6) exists.
- Token rules: main process only, never in renderer state, never in model context or logs; narrowest scopes;
  prefer expiring/rotating tokens; "Revoke all connections" button; every connector tool call goes through PolicyEngine
  (reads = allow by default, writes/sends = ask).
- dusk bot parity is about the user experience (connect card, "reconnect" when a token dies), not about using the same vendor.

Sources: [1] https://composio.dev/pricing · [2] https://docs.composio.dev/docs/authenticating-tools ·
[3] https://docs.composio.dev/docs/security/token-custody · [3a] https://composio.dev/content/how-composio-rebuilt-credential-security-after-may-2026 ·
[4] https://docs.composio.dev/docs/sessions-via-mcp · [5] https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization ·
[6] https://developers.notion.com/guides/mcp/get-started-with-mcp · [7] https://docs.slack.dev/ai/slack-mcp-server/ ·
[8] https://www.rfc-editor.org/rfc/rfc8252 · [9] https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification ·
[10] https://support.google.com/cloud/answer/13465431 · [11] https://docs.slack.dev/authentication/using-pkce ·
[12] https://developers.notion.com/docs/authorization · [13] https://www.electronjs.org/docs/latest/api/safe-storage ·
[14] https://github.com/github/github-mcp-server · [15] https://developers.google.com/workspace/guides/configure-mcp-servers ·
[16] https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps

---

## R2. T3 Code (Theo, pingdotgg) — what it is and what we take

**What it is:** "the open-source control plane for coding agents": a local Node server plus React/Vite web UI, wrapped in
Electron for desktop, plus CLI, web and mobile clients [20]. Server built on Effect with event-sourced orchestration and
checkpointing, `node-pty` terminal, SQLite under `~/.t3/userdata` [21]. Drives Claude Code through the Claude Agent SDK [22],
Codex through the Codex app-server JSON-RPC protocol, and other agents through ACP [23]. Uses the user's own subscriptions:
"No keys resold. No quota caps." [24]

**Why the hype:** one fast UI over many agents with mid-thread model switching and hand-off [24]; reviewers report instant
thread/project switching and no UI slowdown with several agents running, which is rare for Electron (impression, no benchmark) [25];
per-thread git worktrees with inline diffs and one-click commit/push/PR [24]; very fast growth (~95k GitHub stars) [20].

**Licence:** MIT, "Copyright (c) 2026 T3 Tools Inc." [26]. Code reuse is allowed if we keep the notice in the copied files
and in our third-party notices. The name, logo and branding are not covered [20]. **Rule for us:** take ideas; copy code only
for a small, isolated, clearly useful piece, with the MIT notice kept and Reviewer sign-off. Nothing from T3's UI look.

| T3 Code feature | Adopt? | Where it goes in Majarra |
|---|---|---|
| Event-sourced run log + checkpoints ("Edit from here", rewind) | **Adopt** | `packages/core` orchestrator: append-only `run_event` table, replay to rebuild a thread; rewind = fork from event N (P7-B1) |
| Claude via Agent SDK instead of raw `claude -p` | **Evaluate** | `packages/core/src/engines`: spike after P1-B2; keep CLI path if SDK needs anything we can't ship (P7-B2) |
| Codex via app-server JSON-RPC, other agents via ACP | **Adopt** | Matches P3-B1; ACP adapter for Grok Build and the long tail moved to Phase 3 (P3-B8, D24) |
| Per-thread git worktree, per-turn diffs, commit/push/PR button | **Adopt (for coding bots)** | core: worktree manager; renderer: diff view (split/unified, LTR) (P7-B4, P7-F1) |
| Permission modes: Supervised / Auto-accept edits / Auto / Full | **Adopt, safer default** | PolicyEngine presets; our default stays "ask" (Supervised), Full is opt-in per bot (P7-B5, P7-F2) |
| Plan mode | **Adopt** | engine flag + plan card in renderer (P7-F2) |
| Queued and steering messages while a run streams | **Adopt** | orchestrator queue + composer state (P7-B1, P7-F3) |
| Keyboard-first: model/permission/effort pickers, `mod+1..9` threads, configurable keymap file | **Adopt** | renderer keymap with RTL-aware labels (P7-F3) |
| Built-in terminal (`node-pty`) | **Adopt later** | main + renderer xterm panel; v1.x only for coding bots (P7-B6) |
| Fast UI with many runs (virtualized lists, server-side state) | **Adopt** | renderer: virtualized thread list/messages; budget test (P7-Q1) |
| Remote control from phone (LAN, Tailscale, relay) | **Defer to cloud tier** | R6 |
| Scheduled tasks, webhooks, durable workflows | **Already planned** | P5-B1; webhooks join R6 |
| Browser panel | **Adopt, as Majarra's own browser** | the bots' browser for sites with no connector, shown to the person as it works (R9, P11-B9) |
| iOS/Android emulator panels, HTML renders | **Skip for now** | an iPhone app job uses cloud build and test services instead (R0) |
| Many SCM hosts (GitLab, Bitbucket, …) | **Skip for now** | GitHub only via R1 |

Sources: [20] https://github.com/pingdotgg/t3code · [21] https://raw.githubusercontent.com/pingdotgg/t3code/main/AGENTS.md ·
[22] https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/package.json ·
[23] https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/internals/03_providers.md · [24] https://t3.codes ·
[25] https://betterstack.com/community/guides/ai/t3-code/ · [26] https://raw.githubusercontent.com/pingdotgg/t3code/main/LICENSE ·
also https://flaviocopes.com/t3-code and https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/permission-modes.md

**Where T3 Code is strong and where we aim to beat it (2026-12-11; to be measured in P11-Q2, nothing here is measured
yet).**

- **Speed of the app:** T3's strength. Fast thread switching with several agents running. We match it with the
  P7 items above and hold it with a frame-budget test (P7-Q1).
- **Finishing the work:** T3 is a control plane. The agent inside it decides when it is done, and T3 adds no goal
  checklist, proof checks or one-question hard blocks. This is where Majarra should win: goal mode (P11-B1, P11-B2)
  keeps going until each step is proven or a real block stops it.
- **Tokens:** with the same engine on the same plan, a single turn costs about the same in both. Our savings have to
  come from fewer wasted turns (a proof check stops a false "done" early), compact context and a warm engine
  (Phase 1.5, R5). Our own overhead is already measured at about 1 ms per turn (docs/bench/harness-overhead.md).
- **Showing it live:** tokens per second while a run streams, and tokens and time per finished job, in the chat
  and on the dashboard (P11-F4), so the person sees the speed rather than taking our word for it.

---

## R3. Hermes Agent (Nous Research) and Nous Portal

**Update 2026-12-11 (Hermes 1.0 "Olympus", shipped 2026-12-08; full report research/competitors/hermes.md):** the desktop
app now has named bots, 2–6-bot group chats with @mentions, Kanban and routines (our core idea); Windows computer use;
a vault the model never sees; partial Arabic (1,837 strings untranslated). Claude only through Max "extra usage".
Take: compaction that keeps an index of exact ids/paths/errors, pruned tool output on disk with a pointer, cache pings
only when cheaper than a re-send, cheap-model room router (→ P1.5-B6, P2-B4, P9-B4). Their gaps: 16–30 KB fixed prompt per
turn, room history bloat with a manual "compress" button, estimates only and no caps, "smart" mode lets a model auto-approve.

**What it is:** MIT-licensed "self-improving AI agent" with a built-in learning loop; CLI/TUI, desktop app, web dashboard,
native Windows installer [30]. Nous Portal is one account for Hermes Agent, an inference API (~200–300 models) and a
hosted "Hermes Cloud" agent; plans Free / $20 / $100 / $200 a month [31][32].

| Hermes feature | Majarra status | Decision and reason |
|---|---|---|
| Provider sign-in: Nous Portal OAuth (refresh token on disk, short-lived per-request token), ChatGPT/Codex sign-in, ~30 API-key providers, custom endpoint [32][33] | Have (planned): Claude/Codex CLI sign-in in their own terminals, API-key adapters P3 | **Add** OpenRouter + any OpenAI-compatible endpoint (P3-B4 covers it). **Skip** taking Claude OAuth ourselves: we never handle vendor subscription tokens (AC5) |
| Mid-session `/model` switching, fallback providers, credential pools [30][34] | Planned P3-B7, P3-F1 | **Keep**; add `/model` slash command (P8-F2) |
| Agent-curated memory: `MEMORY.md` (agent notes) + `USER.md` (user profile), frozen snapshot at session start, `memory` tool add/patch/remove, size caps [35] | Planned P2-B3 (FTS5 memory) | **Add** the two-scope split and size caps (P8-B1) |
| Background review "nudges": forked agent re-reads the turn and saves memory or a skill; can run on a cheap model; optional write approval [35] | No | **Add**, with approval required by default (P8-B2) |
| Skills: `SKILL.md` + frontmatter, agentskills.io compatible, progressive loading, created after complex tasks, patched during use [36] | No | **Add** (R4) |
| Skill curator: stale after 14 days, archived after 30, optional merge pass [37] | No | **Add** archive, skip auto-merge in v1.x (P8-B4) |
| Skills Hub with security scan; `/learn` from docs/URLs [36] | No | **Defer**: import only from a local folder or our own curated list; no public hub until we can scan |
| Session search: SQLite FTS5 across all sessions, ~20 ms, no LLM [35] | Planned P2-B3 | **Keep**; expose as a bot tool `session_search` (P8-B1) |
| User modelling plugins (Honcho, Mem0, …) [38] | No | **Skip**: cloud memory conflicts with local-first |
| Tools: web search/extract, terminal, files, browser over CDP, vision, image gen, TTS, todo, clarify, `execute_code` [39] | Partial (Claude's tools + UIA in P4) | **Add** `todo` and `clarify` cards (P8-F2); browser over CDP later; **skip** image gen in v1.x |
| MCP client (stdio + HTTP) [40] | Planned via R1 | **Add** (P6-B1) |
| Messaging gateways: Telegram, Discord, Slack, WhatsApp, Signal, email, Teams, … [41] | No | **Add** Telegram first, then WhatsApp; others on demand (P8-B6). Needs the PC on, or the cloud tier |
| Cron/natural-language scheduling, deliver to any platform, script-only jobs, webhook triggers [42] | Planned P5-B1 | **Keep**; add "deliver to Telegram" once gateway exists |
| Subagents: `delegate_task`, up to 10 parallel, structured results [43] | Rooms in P2 | **Add** `delegate` tool with a cap of 3 and a shared budget (P8-B5) |
| Terminal backends: local, Docker, SSH, Modal, Daytona [30] | Local only | **Defer** remote backends to cloud tier (R6) |
| Voice: STT (Faster-Whisper), TTS, wake word [44] | No | **Defer**: Arabic STT quality needs its own trial |
| `hermes import-agent claude-code|codex|…` [30] | No | **Add** import of Claude Code skills and CLAUDE.md memory (P8-B7) |
| Batch runner / RL trajectories [30] | No | **Skip**: research feature, not for our users |
| Nous Portal Tool Gateway (search, image, TTS, browser under one subscription) [32] | No | **Skip** now; revisit with cloud tier pricing |

Sources: [30] https://github.com/NousResearch/hermes-agent · [31] https://portal.nousresearch.com ·
[32] https://hermes-agent.nousresearch.com/docs/integrations/nous-portal · [33] https://hermes-agent.nousresearch.com/docs/integrations/providers ·
[34] https://hermes-agent.nousresearch.com/docs/user-guide/features · [35] https://hermes-agent.nousresearch.com/docs/user-guide/features/memory ·
[36] https://hermes-agent.nousresearch.com/docs/user-guide/features/skills · [37] https://hermes-agent.nousresearch.com/docs/user-guide/features/curator ·
[38] https://hermes-agent.nousresearch.com/docs/user-guide/features/memory-providers · [39] https://hermes-agent.nousresearch.com/docs/user-guide/features/tools ·
[40] https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp · [41] https://hermes-agent.nousresearch.com/docs/user-guide/messaging ·
[42] https://hermes-agent.nousresearch.com/docs/user-guide/features/cron · [43] https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation ·
[44] https://hermes-agent.nousresearch.com/docs/user-guide/features/voice-mode

---

## R4. Learns and grows with the user (item 6)

### What others do
- **Claude Code / Agent Skills:** a skill is a folder with `SKILL.md` (frontmatter `name`, `description`); only name and
  description sit in context, body loads when relevant, files only when needed [50]. `allowed-tools` pre-approves tools
  while active, and a project skill "can grant itself broad tool access" [51]. skill-creator tests each draft against a
  baseline with evals before keeping it [52].
- **Voyager:** skills are executable programs indexed by an embedding of their description, top-5 retrieval, and a skill is
  added only after self-verification passes [53].
- **Letta / MemGPT:** small core memory blocks pinned in context and edited by the agent through tools; archival and recall
  memory searched on demand; background "sleep-time" agents consolidate memory [54][55].
- **Hermes:** agent-curated `MEMORY.md`/`USER.md` with caps, background review after turns, skills created after hard tasks
  and patched in use, curator archives unused skills (R3).
- **Prompt improvement:** Reflexion keeps verbal self-reflections in memory with no retraining [56]; GEPA evolves prompts
  reflectively with far fewer rollouts [57]; Claude Code keeps human-written CLAUDE.md apart from agent-written memory [58].
- **Safety:** OWASP ASI06 memory and context poisoning: scan writes, never auto-ingest the agent's own outputs as trusted,
  keep provenance, expiry and rollback [59]; install skills only from trusted sources [50].

### Our design
1. **Three stores, all local SQLite + files under the app data folder:**
   - `user_profile` (facts about the user, ≤ 1,500 chars, always in context),
   - `bot_memory` per bot (≤ 2,500 chars, always in context) + archive searchable by FTS5 (P2-B3),
   - `skills/<name>/SKILL.md` per bot or shared, agentskills.io-compatible frontmatter plus our fields
     `origin: user|learned|imported`, `version`, `uses`, `last_used`, `created_from_run`.
2. **Learning loop (background, after a run ends, on the cheapest model):**
   a reviewer pass reads the finished run and may propose: a memory add/patch, a new skill (only if the run had ≥ 3 tool
   steps, or recovered from an error, or the user corrected the bot), or a patch to a skill that was used.
3. **Verify before keep (Voyager + skill-creator):** a proposed skill is replayed on the original task with FakeEngine
   tools stubbed from the recorded run; it is kept only if it reaches the same result.
4. **User approval:** every proposal shows as a card ("Suhail learned: …", Keep / Edit / Discard). Default: approval
   required. Setting "auto-keep memory" exists; skills always need approval in v1.x.
5. **Retrieval:** only names + descriptions of the bot's skills in context; body loaded on demand; when > 30 skills,
   pick top 5 by FTS5 match (embeddings only if P9-Q3 shows they beat FTS5 on Arabic, see R5).
6. **Prompt improvement:** a weekly reflection pass proposes edits to the bot's role prompt from thumbs-down and
   corrections, shown as a diff the user approves. Never auto-applied. Old versions kept for one-click rollback.
7. **Curator:** unused 14 days → stale, 30 days → archived (never deleted without the user).

### Safety rules (hard, tested)
- **S1. A learned skill never gives itself new permissions.** A skill's frontmatter cannot carry `allowed-tools`,
  approval level, budget or connector scopes; if present on a learned or imported skill, the loader strips it and logs it.
  Tools a skill uses still go through PolicyEngine with the bot's own level. Test: a learned skill declaring
  `allowed-tools: [shell]` still produces an approval card for a shell call.
- **S2. Memory and skills from untrusted input are tainted.** A proposal made in a run that read web pages, email or
  files from a connector is marked `tainted`, always needs approval, and shows its source.
- **S3. No secrets in memory or skills:** writes are scanned for vault labels, tokens and key patterns and rejected.
- **S4. Provenance + rollback:** every memory and skill change is versioned with the run id that made it; "undo" restores.
- **S5. Learned text never edits human-written instructions** (role prompt, user rules) without an approved diff.

Sources: [50] https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills ·
[51] https://code.claude.com/docs/en/skills · [52] https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md ·
[53] https://arxiv.org/abs/2305.16291 · [54] https://arxiv.org/abs/2310.08560 · [55] https://docs.letta.com/guides/agents/memory ·
[56] https://arxiv.org/abs/2303.11366 · [57] https://arxiv.org/abs/2507.19457 · [58] https://code.claude.com/docs/en/memory ·
[59] https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/

---

## R5. Engine efficiency

Input: Radar's survey (2026-12-10). Licences checked by Architect against each project's LICENSE file on 2026-12-10.
Savings figures are the projects' own claims or Radar's estimates, **not measured by us**; Phase 9 measures first.

### Where savings are possible

- **Subscription mode (Claude Code, Codex CLI on the user's plan):** we cannot change the prompt the CLI builds, so
  request compression (LLMLingua), per-request routing (RouteLLM) and server KV caches do not apply. What we control:
  what the CLI loads (hooks, MCP servers, subagents, CLAUDE.md/AGENTS.md we pass through `--setting-sources` and
  `--mcp-config`) and how much we inject (role prompt, pinned memory, tool lists, tool output). Savings show up as
  **more usage-limit headroom**, not money.
- **API-key and Ollama modes (P3-B2..B5):** we build the request, so prompt caching layout and routing apply directly.
  Savings show up as money.

### Candidates, licence and decision

| # | Project | What it does | Licence (checked) | Applies to | Decision |
|---|---|---|---|---|---|
| 1 | ccusage [60] | Reports token use from Claude Code / Codex local logs | MIT | Both | **Dev tool only.** It reads `~/.claude` logs, which the app must never read (AC5, P1-Q3 audit). Used by QA on a test machine to cross-check our own ledger (P1-B5), never shipped or called by the app |
| 2 | rtk [61] | Hook that trims shell command output before the model sees it; claims 60–90% less | Apache-2.0 | Subscription + API | **Bundle candidate, opt-in**, keep NOTICE. Off by default until P9-Q2 shows errors and exit codes survive trimming. Windows build *(unverified)* |
| 3 | Native prompt caching + subagents [62] | Cache reads billed at 0.1x on Anthropic; subagents keep side work out of the main context | n/a (vendor feature) | Both | **Adopt (our side):** everything we inject is byte-stable per thread, volatile parts last; heavy side tasks go to subagents |
| 4 | context-mode [63] | Sandboxes large tool output, indexes it, returns a summary; claims ~98.8% less tool output | **Elastic License 2.0** | Subscription + API | **Do not bundle.** ELv2 forbids offering it as a hosted or managed service, which clashes with the cloud tier (R6), and forbids touching its licence-key code. **Take the idea only**: our own tool-output store in our MCP server (P9-B4). Users may install it themselves |
| 5 | Mem0 [64] / Hindsight [65] | Long-term memory layers | Mem0 Apache-2.0; Hindsight MIT | Both | **Spike, not default.** Both lean on a Python service; a Python sidecar adds installer size and a second runtime. P8-B1 FTS5 memory ships first; adopt one only if it beats our own on the P9-Q3 Arabic set (P9-B7) |
| 6 | sqlite-vec [66] + transformers.js [67] | Vector search inside SQLite + local embeddings in Node, offline | sqlite-vec MIT or Apache-2.0 (dual); transformers.js Apache-2.0 | Both | **Bundle candidate** after the P9-B6 spike (extension loading under `node:sqlite` on Windows *(unverified)*, model size, cold start). Hybrid FTS5 + vector, never vector alone |
| 6a | Embedding model | Arabic-capable embeddings | multilingual-e5-small: MIT; bge-m3: MIT (Hugging Face model card tags) [68]; EmbeddingGemma: Gemma terms, not OSI | Both | Compare e5-small (small, fast) vs bge-m3 (bigger, stronger) on Arabic in P9-Q3. EmbeddingGemma not bundled without a licence review |
| 7 | repomix `--compress` [69] | Repo map via tree-sitter; claims ~70% fewer tokens than full files | MIT | Both | **Bundle candidate** as an on-demand tool for coding threads (called, never pinned, so the cached prefix stays stable) |
| 8 | claude-code-router [70] | Routes Claude Code requests to other models/providers by task | MIT | **API-key / Ollama only** | **Ideas into P3-B7 router**, code may be vendored with the MIT notice. Never used to reroute a subscription CLI's traffic |
| – | Serena [71] | LSP-based code tools for agents | **GPL-3.0-or-later** (app); its SolidLSP part is MIT | – | **Do not bundle** (GPL would cover our app). SolidLSP may be studied or reused separately under MIT |
| – | LLMLingua [72] / RouteLLM [73] | Prompt compression / learned router | MIT / Apache-2.0 | API only | **Park.** Licences are fine, but they don't help subscription mode; revisit after P3 with data from P9-Q1 |

### Estimates to test (Radar, not measured)

- Long coding sessions: 30–50% fewer input tokens. Short tasks: 10–20%.
- API mode with routing: 40–70% less money.
- Targets are set only after the P9-Q1 baseline. A technique stays on only if P9-Q2 shows it saves tokens **and** the
  task success rate does not drop.

### Rules

- Measure first: no technique ships on by default before the P9-Q1 baseline and its P9-Q2 A/B result.
- Only bundle permissive licences (MIT, Apache-2.0, BSD). ELv2, GPL, AGPL and custom model licences need Reviewer and
  Ahmad sign-off, and are not bundled by default. Keep every NOTICE in our third-party notices file.
- Trimming or summarising output must never hide an error line, a non-zero exit code or an approval request.
- Nothing here reads vendor token or log files from the app (AC5).

Sources: [60] https://github.com/ryoppippi/ccusage · [61] https://github.com/rtk-ai/rtk ·
[62] https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching · [63] https://github.com/mksglu/context-mode (LICENSE: ELv2) ·
[64] https://github.com/mem0ai/mem0 · [65] https://github.com/vectorize-io/hindsight · [66] https://github.com/asg017/sqlite-vec ·
[67] https://github.com/huggingface/transformers.js · [68] https://huggingface.co/intfloat/multilingual-e5-small , https://huggingface.co/BAAI/bge-m3 ·
[69] https://github.com/yamadashy/repomix · [70] https://github.com/musistudio/claude-code-router ·
[71] https://github.com/oraios/serena (LICENSE: per-component) · [72] https://github.com/microsoft/LLMLingua · [73] https://github.com/lm-sys/RouteLLM

## R6. Cloud tier for bots (v2; design, prices not final)

Goal: bots keep running while the user's PC is off (messaging gateways, schedules, webhook triggers, phone control,
remote terminal backends, optional Composio cloud connectors from R1). Numbers below come from the pricing brief [75];
the math is ours. Nothing here is published before P10-Q1 (load test) and P10-Q2 (PDPL review) pass.

### Tiers (proposed)

| Tier | Price (incl. 15% VAT) | What runs | Engines allowed |
|---|---|---|---|
| BYO VPS | Free | Our runtime on a server the user rents and alone controls (P10-B5 installer) | API keys, Ollama; Claude Code / Codex on the user's own login only if the provider terms allow a user-controlled remote runtime (see below) |
| Cloud | 49 SAR / month | Shared host, isolated per-user runtime, about 2 GB RAM average per user | API keys and Ollama-compatible endpoints only at launch |
| Pro | 99 SAR / month | Dedicated 4 GB runtime, more bots and schedules | Same as Cloud; Claude Code subscription only after Anthropic's written OK |

### Unit cost (pricing brief, our arithmetic)

- Cloud at 49 SAR: net of 15% VAT is about 42.6 SAR; after the mada fee about 42 SAR. Shared host on Oracle at about
  2 GB per user costs about 33 SAR, so the margin is **about 10 SAR per user**. This only holds if the average stays
  near 2 GB.
- A dedicated 4 GB runtime costs about 57 SAR, more than the 42 SAR we keep from Cloud: **loss of about 15 SAR per user.**
  So Cloud must be shared; dedicated 4 GB only fits Pro (99 SAR, about 86 SAR net, about 28 SAR margin before support).
- Risk: Claude Code's system requirements list 4 GB of RAM or more [76]. If a Claude Code or Codex session needs close
  to 4 GB, the 2 GB shared average breaks. **P10-Q1 load test runs before any price is published**; if it fails, Cloud
  launches API-key only or the price moves.
- *(unverified)*: STC Cloud prices (local hosting option); Moyasar, HyperPay and Tap fees (mada, card and STC Pay); Saudi PDPL
  rules on hosting personal data and cross-border transfer. Each needs a check against the vendor page or counsel
  before launch.

### Provider terms in the cloud

- **OpenAI (ChatGPT plan via Sign in with ChatGPT) [74]:** the terms allow apps to let users "apply their ChatGPT plans",
  but: requests "must originate from the user's local runtime or a remote runtime only that user controls" (§3.1);
  persistent token storage "must be local and under the user's control, not in a remote or managed environment" (§1);
  no "pooling, transferring, reselling … or sharing ChatGPT plan usage" and no "using one user's subscription to
  fulfill another user's requests" (§3.1); users must be able to use their plan "without paying you or upgrading to a
  paid version of your application" (§3.1). **Result: no ChatGPT-plan engines in our managed Cloud or Pro tier.**
  BYO VPS that only the user controls may fit "a remote runtime only that user controls" (our reading, needs counsel).
- The pricing brief says a paid app "has to apply to OpenAI". **The terms page does not say this** (no application step
  or user threshold found on 2026-12-10). Treat it as unconfirmed; OpenAI's other terms (devkit licence, Service Terms)
  were not read.
- **Anthropic (Claude Code subscription):** not in the managed cloud until Anthropic confirms in writing that a
  user's subscription may run on our servers (P10-B4 keeps it behind a flag). API keys are fine.
- **Launch rule:** Cloud and Pro launch on API keys (and the user's own Ollama-compatible endpoints) only.

### Design

- One container (or microVM) per user on a shared host; CPU and RAM limits per runtime; no shared filesystem between users.
- Same core as the desktop (`packages/core`), so `EngineEvent`, PolicyEngine and the kill switch behave the same.
- Desktop pairs with the cloud runtime (P10-B2). API keys the user chooses to send are encrypted to that runtime only;
  vendor CLI tokens never leave the PC.
- Billing (P10-B3): mada and cards through Moyasar, HyperPay or Tap, monthly, VAT invoice; a failed payment pauses bots, never
  deletes data for 30 days.
- Data: user can export and delete everything; hosting region decided by P10-Q2.

Sources: [74] https://openai.com/policies/sign-in-with-chatgpt-terms/ (read 2026-12-10, "Effective: November 4, 2026") ·
[75] pricing brief from big boss, 2026-12-10 (Oracle, STC Cloud, payment fees; not re-checked by us) ·
[76] Claude Code system requirements, docs.anthropic.com Claude Code setup page *(not re-checked)*

---

## R7. Competitor gaps → where we close them (from COMPETITORS.md, 2026-12-11)

| Gap nobody fills well | Who fails it (evidence in research/competitors/) | Phase / task |
|---|---|---|
| Bots keep the conversation, warm engine, live token streaming | Our own code today; T3 cold-starts after 2 min idle; dots boot a VM (~2 min) | Phase 1.5 (P1.5-B1..B4) |
| Speed measured and gated in CI | Nobody publishes latency numbers | P1.5-B5, P1.5-Q1 |
| Zero tokens while idle | OpenClaw heartbeat, Grok re-sends 200K+/turn, dusk background passes on the user's plan | P1.5-B6 (small model off path), P5-B1 (event triggers, no LLM heartbeat), AC19 |
| Lean prompt, tools on demand, compaction that keeps details | Hermes 16–30 KB fixed prompt; Codex compaction loses rules; dusk mounts all tools | P1.5-B4, P2-B4, P9-B4 |
| Exact ledger with hard caps per bot, room and routine | All show estimates or nothing; Grok users report $1,500/week | P1-B5, P2-B5, P2-B7 (room + routine caps) |
| Any subscription in one app | dots/ChatGPT, Grok Bot, Muse locked to own models; Hermes no Claude Pro | P3-B1..B8 |
| Safe defaults, kill switch that really stops | dusk and T3 default to full access; OpenClaw ignored "stop"; Hermes AI auto-approve | P1-B6, P1-B7, P7-B5 (Supervised default) |
| Native Windows control on the user's PC | dots/Grok/Muse act on a cloud VM; ChatGPT takes over the screen | Phase 4 |
| Activity view of everything a bot did | dots has it; others partial | P4-F1 (extended to all bot actions) |
| Safe skills (signed, verified before keep) | ClawHub had 341 malicious skills; Hermes saves skills that claimed false success | P8-B3, P8-B4 |
| Light, signed Windows install, no account or telemetry | Hermes pulls Python+Node+FFmpeg; dusk needs an account, telemetry on; OpenClaw via WSL | P0-B8, P5-Q1, code signing (§10 PLAN) |
| Messaging channels (WhatsApp, Telegram) | Grok Bot and dots only Slack/Teams | P8-B6 |
| Open source with commercial use allowed | dusk noncommercial; dots/Grok/Muse closed | R8, P5-B5 |

## R8. Open-source release and landing page (D22)

- **Licence:** Apache-2.0 for the desktop app (`LICENSE`, `NOTICE`, third-party notices from R5). Cloud-tier service
  code (Phase 10) lives in a separate private repo. Trademark note: the name "Majarra/مجرة" and the art are not
  licensed for reuse.
- **Release steps (P5-B5):** licence headers check in CI, CONTRIBUTING and SECURITY files, secret scan of full git history
  before the repo goes public, signed release builds on GitHub Releases, issue templates.
- **Website (after v1, P5-F3 and P11-F5):** a landing page plus an account dashboard, and nothing more (owner, 2026-12-11).
  The landing page says what Majarra is, shows speed and cost numbers from our own CI benchmarks, and has the download
  button, the open-source link and later cloud-tier pricing (after P10-Q1/Q2). The dashboard is where a signed-in person
  manages their account and settings, sees usage and stats (tokens, cost, finished jobs, speed), their paired PCs and,
  after Phase 10, their plan and billing. Nobody runs Majarra or a bot from the web: the bots run on the person's PC
  (or their own cloud runtime, R6).

## R9. Majarra's own browser and control of the PC (owner, 2026-12-11)

- **Own browser (P11-B9):** a browser inside the app that the bots use for sites with no connector. It runs in its own
  session, separate from the app and from the person's own browser, so no cookies or sign-ins cross over. The person
  can watch it work and take control for a step (a sign-in, a CAPTCHA, typing a card). Every rule on money and
  sign-ins still holds: the bot never types a card number or a password, and a purchase is an approval card.
- **Control of the PC (P11-B10):** after the person allows it, a bot can use apps on the paired PC (for example
  Spotify): open apps, read the screen, click and type. Off by default; allowed per app and per bot; a visible
  "Majarra is using your PC" bar with Stop; the kill switch ends it at once; every action is in the logbook. Some
  things stay closed even when allowed: password managers, banking apps, system security settings.
- **Live speed (P11-F4):** tokens per second while a run streams, and tokens, time and cost per finished job.

