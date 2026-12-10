# ROADMAP.md — Majarra after v1 (research + design)

Owner: Architect. Status: proposed 2026-12-10, not started. v1 (PLAN.md §6, Phases 0–5) stays first:
nothing here starts before Phase 1 exits, and nothing here changes a Phase 0–5 task.
Tasks live in docs/TASKS.md under "Roadmap phases 6–8". Sources are listed under each section; facts we could
not confirm are marked *(unverified)*.

Ground rules carried from PLAN.md: local-first, one owner per task, TDD, secrets only in main via `safeStorage`,
never read vendor token files (AC5), ideas not copied code unless a licence clearly allows it, our own names and art.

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
| Codex via app-server JSON-RPC, other agents via ACP | **Adopt** | Matches P3-B1; add an ACP adapter for the long tail (P7-B3) |
| Per-thread git worktree, per-turn diffs, commit/push/PR button | **Adopt (for coding bots)** | core: worktree manager; renderer: diff view (split/unified, LTR) (P7-B4, P7-F1) |
| Permission modes: Supervised / Auto-accept edits / Auto / Full | **Adopt, safer default** | PolicyEngine presets; our default stays "ask" (Supervised), Full is opt-in per bot (P7-B5, P7-F2) |
| Plan mode | **Adopt** | engine flag + plan card in renderer (P7-F2) |
| Queued and steering messages while a run streams | **Adopt** | orchestrator queue + composer state (P7-B1, P7-F3) |
| Keyboard-first: model/permission/effort pickers, `mod+1..9` threads, configurable keymap file | **Adopt** | renderer keymap with RTL-aware labels (P7-F3) |
| Built-in terminal (`node-pty`) | **Adopt later** | main + renderer xterm panel; v1.x only for coding bots (P7-B6) |
| Fast UI with many runs (virtualized lists, server-side state) | **Adopt** | renderer: virtualized thread list/messages; budget test (P7-Q1) |
| Remote control from phone (LAN, Tailscale, relay) | **Defer to cloud tier** | R6 |
| Scheduled tasks, webhooks, durable workflows | **Already planned** | P5-B1; webhooks join R6 |
| iOS/Android emulator panels, browser panel, HTML renders | **Skip** | outside our users' needs |
| Many SCM hosts (GitLab, Bitbucket, …) | **Skip for now** | GitHub only via R1 |

Sources: [20] https://github.com/pingdotgg/t3code · [21] https://raw.githubusercontent.com/pingdotgg/t3code/main/AGENTS.md ·
[22] https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/package.json ·
[23] https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/internals/03_providers.md · [24] https://t3.codes ·
[25] https://betterstack.com/community/guides/ai/t3-code/ · [26] https://raw.githubusercontent.com/pingdotgg/t3code/main/LICENSE ·
also https://flaviocopes.com/t3-code and https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/permission-modes.md

---

## R3. Hermes Agent (Nous Research) and Nous Portal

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
   pick top 5 by FTS5 match (embeddings later, behind Engine efficiency).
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

## R5. Engine efficiency (placeholder)

Radar is surveying open-source projects for token and cost efficiency: prompt caching, memory, context compression.
This section gets their findings and the tasks that follow. Until then PLAN.md §3a (memory and token efficiency) stands.
Open questions for it: cache-friendly prompt layout per engine, summary model choice, embeddings vs FTS5 for skill and
memory retrieval (R4 item 5), measured savings per technique on our own usage ledger.

## R6. Cloud tier for bots (placeholder, v2)

Market is sizing a paid "cloud for bots" tier (about 50 SAR a month, or bring your own VPS). This section gets their
numbers and the design. Items parked here until then: bots running while the PC is off (messaging gateways, schedules),
phone control (T3's remote relay idea), remote terminal backends (Hermes), optional Composio cloud connectors (R1),
webhook triggers.
