# PLAN.md — Majarra (مجرة) v1 build plan

2026-12-24: Majarra is English only and dark only (owner). Older Arabic, right-to-left and light-theme rules below are history.

Owner: Ahmad Hayyan. Authors: Architect (v1 spec + reconciliation D1-D20 + trial results) + dusk (research corrections), 2026-12-10.
Companion docs: [`RESEARCH.md`](./RESEARCH.md) — every correction below cites it;
[`COMPETITORS.md`](./COMPETITORS.md) — gap study and positioning (2026-12-11, decisions D21–D24 in §9).
This plan supersedes the uncorrected v1 spec where they conflict; conflicts are listed
in §9 so nothing is lost silently.

---

## 1. What we are building

The fastest, safest desktop agent for Windows. It runs the user's **own** AI subscriptions
through their **official** CLIs (plus API keys and local models), wraps them in a bot/team/rooms
workspace, meters every token and riyal with hard caps, and controls the user's PC safely on request.
English and Arabic are equal first-class languages; the app follows the Windows display language (D21).
Open source under Apache-2.0 (D22).

One line: *"Your AI team on your desktop, on your own account."* / *"مجرة — فريق وكلاء على سطح مكتبك، بحسابك أنت."*

### Primary flow v1 must nail
1. Install, app opens in the Windows display language (Arabic RTL or English LTR).
2. Connect one engine (detected CLI login, API key, or Ollama).
3. App creates a starter team: the user (Sun) plus 3 planets: General, Researcher, Computer operator.
4. User writes: "tidy my Downloads folder and send me a summary" / "رتب ملفات التنزيلات وارسل لي ملخص".
5. The first words of the reply appear at model speed (warm engine, live streaming); the bot plans, asks
   approval for risky steps, does it, and reports with tokens and cost.
6. User turns it into a routine in one sentence ("every day at 9" / "كل يوم الساعة 9").

### Table stakes
Streaming chat, markdown/code, file attach, model picker, history with search, web
search/fetch, MCP client, light/dark theme.

Not a dusk/Manus clone: no account, no relay server, no telemetry, no resold credits (dusk resells
none either, but needs an account, routes OAuth through its own domain and sends telemetry by default; COMPETITORS §2).

### Differentiators (ordered by moat; evidence in COMPETITORS.md §3)
1. **Fastest bots** — engines stay warm per thread, replies stream token by token, nothing boots in a
   cloud VM; every run records its own latency (Phase 1.5).
2. **Smallest context bill** — zero tokens while idle (event triggers, no LLM heartbeat), lean byte-stable
   prompt, tools loaded on demand, compaction that keeps exact ids, paths and errors.
3. **Exact usage ledger with hard caps** — tokens, cost, cache-hit rate, failures per message, bot, room
   and routine, from first-party telemetry; caps stop the bot. Competitors show estimates or nothing.
4. **Any subscription, one app** — Claude Code, Codex, Grok Build and other ACP agents, API keys, Ollama.
   OpenAI, xAI and Meta lock users to their own models.
5. **Safe by default on the user's own PC** — approval for risky steps, kill switch within 1 s, audit log.
   dusk and T3 default to full access; Hermes lets a second model auto-approve.
6. **Light, stable Windows app** — per-user installer, no Python/WSL/account.
7. **Bilingual done right** — real RTL and Arabic typography, not a translation layer (no competitor has it).

---

## 2. Target user & scope

- Primary: people and small teams who already pay for Claude/ChatGPT/Grok/Gemini (or run local
  models) and want one fast, safe workspace of bots that uses those plans, with exact cost. First
  market Gulf/MENA (bilingual), but the product is built for any English or Arabic user.
- v1: Windows 10/11 desktop, single user per machine, English + Arabic UI following the Windows language.
- v1 limits: up to 8 bots; DM and group rooms; Windows 10/11 per-user install, no admin.
- Later (v1.x/v2): app-event triggers (Gmail/Telegram), Windows Sandbox mode, voice, skills
  marketplace, native Sign in with ChatGPT, cloud sync, native iOS.
- Out of v1: payments/billing, multi-user accounts, our own hosted models.
- Explicitly out of v1: hosted multi-tenant cloud, iPhone native app (v1.1: paired web
  app via QR), team billing, Linux/macOS (v1.2).

---

## 3. Architecture (v1)

- **Shell:** Electron + React + TypeScript (confirmed; RTL-capable, one codebase, mature
  Windows packaging). Tauri rejected for v1: WebView2 RTL/UIA edge cases cost more than
  the bundle-size win.
- **Process model:** renderer (UI) ↔ main (orchestrator, SQLite, secret store, OTLP
  receiver) ↔ child processes (official provider CLIs, sandboxed tools).
- **Provider runtimes:** spawn official binaries; stream stdout/stderr as structured
  events. Never inject tokens; never reimplement auth.
- **Storage:** SQLite (WAL) for chats, bots, rooms, ledger, audit log. Files under
  `%APPDATA%/Majarra`.
  Tables: `bot` (name, planet avatar, role prompt, engine, model, approval_level,
  budget_daily, tone), `room`, `room_member`, `thread`, `message`, `run`, `tool_run`
  (pending|approved|denied|done|error), `approval`, `usage_event`, `usage_daily`,
  `memory` (scope user|bot, text, source, superseded_by, FTS5), `job` (schedule,
  instructions, next_run_at), `vault_index` (label, kind, site; values only in encrypted
  blobs, in `vault`), `audit_event` (append-only, secrets redacted; P4-B3).
- **Secrets:** Electron `safeStorage` (Windows DPAPI) encrypts API keys and saved site logins;
  only the main process decrypts; values never reach the renderer, logs or telemetry.
  Subscription tokens stay inside provider CLIs; we never read them.
- **Telemetry in:** loopback OTLP/HTTP collector (`127.0.0.1`, random port, per-run token)
  feeding `usage_event`. Telemetry out: **none** by default.
- **Automation:** native UIA COM (FlaUI UIA3 or windows-rs) first, then Win32 messages
  (`WM_SETTEXT`/`WM_GETTEXT`), then simulated typing (`SendInput`); optional CDP channel;
  screenshot vision last. Managed `System.Windows.Automation` is not used (failed T2).
  All actions pass the approval gate.
- **Scheduler:** in-app cron/interval engine with wake-lock and missed-run catch-up.
- **Engine adapter:** every runtime implements one interface:
  `detect() -> {installed, version, signedIn}`, `signIn()` (opens the vendor's own login,
  or stores an API key), `models()`, `run(req, abortSignal) -> stream of
  text | tool_call | usage | error | done`, and `capabilities {tools, streaming, images, costKnown}`.
  A scripted `FakeEngine` ships for tests; one shared contract test suite runs against every
  adapter using recorded streams.
- **Tool bridge:** core runs a localhost MCP server exposing our tools (computer, memory,
  vault-backed logins, web) to every CLI engine, with the PolicyEngine inside it. CLI-native
  tools are gated too: Claude Code runs with a restricted permission mode and our MCP tool as
  its permission prompt handler; Codex runs with a read-only or workspace-write sandbox and an
  approval policy. Exact flags are confirmed in T1. No engine runs a shell command or writes
  outside allowed folders without passing the PolicyEngine.

---

## 3a. Memory and token efficiency
- Memory: per-bot facts plus one shared user profile, editable in the UI, retrieved by FTS5 (top 5).
- Context budget per turn: system + role prompt + top memories + recent messages within a
  token cap; older turns rolled into a running summary by the cheapest configured model.
- Tool output and UIA trees truncated with an "expand" handle; accessibility tree before screenshots.
- Prompt caching on Anthropic/OpenAI APIs (stable prefix first).
- Router: per bot, rules pick a light or heavy model; the user can pin one.
- Budgets: daily cap per bot; at the cap the bot stops and says so in the UI language.

### 3a.1 Speed core (Phase 1.5, D23; detail in COMPETITORS §4 and research/competitors/speed.md)
- **History:** a thread keeps its conversation; today each message starts a blank `claude` process (bug, fixed in P1.5-B1).
- **Warm engines:** one long-lived `claude` process per active thread over stream-json stdin (`result` = end of
  turn, `interrupt` to cancel, idle close after 10–15 min); one shared `codex app-server` with thread/turn/steer.
  Pre-warm when a thread opens or the user starts typing; never warm with a dummy prompt.
- **Live streaming:** `--include-partial-messages`, `text_delta` mapped; deltas batched into 16–33 ms frames in main
  before DB write and IPC; renderer paints on `requestAnimationFrame`.
- **Cache-stable prefix:** model, tools, MCP config and role prompt fixed per thread; volatile context after the user text.
- **Small model off the critical path:** titles, summaries, memory extraction, room routing run after the reply on
  the cheapest configured model.
- **Measured:** every run records spawn, init, first token, first paint, result and cache-read ratio; CI budgets fail on regression.

---

## 3b. Security
- Electron: contextIsolation on, sandboxed renderer, no nodeIntegration, strict CSP, typed IPC allowlist validated with zod.
- IPC channels v0 (P0-B2, PR #2, merged d5128b4; defined in `packages/shared/src/ipc.ts`). Only these exist; anything else is rejected, as are bad payloads and extra fields, and errors never echo input:

  | Channel | Purpose |
  |---|---|
  | `app.ping` | health check main ↔ renderer |
  | `thread.list` | list threads (stub, returns `NOT_IMPLEMENTED` until Phase 1) |
  | `thread.create` | create a thread; ids from `crypto.randomUUID()` (stub) |
  | `thread.get` | get one thread by id (stub) |
  | `thread.send` | send a message to a thread; whitespace-only text rejected (stub) |

  New channels are added in `packages/shared` by Backend, reviewed by Reviewer, then used by the renderer.
- Approval levels per bot: Ask every time / Ask for risky / Just do it. Risky classes: shell,
  file writes outside allowed folders, password fields, payment pages, app launches.
- Prompt injection: web, file and screen content is tagged untrusted; any risky tool call in
  a turn that read untrusted content is forced to "ask".
- Kill switch aborts every run, kills CLI child processes and stops UIA actions.
- God mode (owner, 2026-12-17; TASKS P12-L10): off by default and in memory only, so a restart
  turns it off. The person turns it on per chat or per bot from a full-screen warning (ar, en) by
  typing a phrase, with a time window (15 min, 1 h by default, 4 h) and a spending cap; it ends at
  the window's end, at the job's end (unless the person keeps the whole window), at Stop on its red
  bar and at the kill switch. While on, a step runs with no yes: any app on the PC, installs
  (winget, choco, scoop), file moves, deletes to the Recycle Bin, app settings, the browser, an
  app's reads, writes and sends inside the job, and purchases with a readable amount within the cap
  and a connected payment method. Floors that stay, as hard checks (core `policy/god-mode.ts`,
  tested): the kill switch; the cap; every step and every refusal in the audit log; never turning
  off antivirus, the firewall, Windows security or updates; never password managers, banking apps
  or security settings; never a password or a card number typed; never the engines' token files
  (~/.claude, ~/.codex); no trades or crypto. What God mode cannot judge still asks: a permanent
  delete, other system changes, the engines' config, an input not seen, an app's delete or public
  post, an unnamed app tool, an unreadable purchase, a browser pay button no counted purchase
  opened. The person's own Ask first rules and steps only they can approve still win.
- Redaction filter on logs, audit and telemetry.

---

## 4. Provider integration (corrected)

| Provider | Runtime | Auth | Notes |
|---|---|---|---|
| Anthropic (subscription) | official `claude` binary, unmodified, `-p --output-format stream-json --verbose`, always with `--strict-mcp-config --mcp-config <ours>`, an explicit `--tools` list and `--setting-sources` (T1) | user signs in inside the CLI | Never read/store tokens; no resale; UI says "connect your installed Claude Code" (RESEARCH §1.1). Strict config stops the user's other MCP servers and settings from loading and adding cost |
| OpenAI (subscription) | official `codex` binary, `codex app-server --stdio` (T1) | user's saved CLI login | Never read `~/.codex/auth.json`; app-server gives approvals, token usage and rate limits; `codex exec --json` is fallback only; native Sign in with ChatGPT is v1.x |
| Google (subscription) | `agy` (Antigravity CLI) | n/a | **No-go for v1 (T1).** Revisit in v1.x |
| Google (API) | Gemini API via HTTP | user API key | Guaranteed Google path in v1 |
| Anthropic API | HTTP | user API key | Prompt caching on |
| OpenAI-compatible (OpenAI, DeepSeek, MiniMax, OpenRouter) | HTTP | user API key | One adapter, base URL per provider |
| Local | Ollama on localhost | none | Offline and zero-cost path |
| OpenCode | `opencode run` | user, inside OpenCode | Fallback runtime; inherits the provider terms above |
| ACP agents (Grok Build, others) | one Agent Client Protocol adapter (D24) | user signs in inside each CLI | Phase 3; each added only after its terms allow third-party driving |

Correction vs v1 spec: **`gemini` CLI replaced by a Gemini API key (guaranteed) plus `agy`
(only if T1 passes)**; the free Google account path in Gemini CLI is gone (RESEARCH §1.3).

Discovery step at onboarding: detect installed CLIs, show version + signed-in state,
deep-link to each vendor's official login. Majarra never shows a password field.

Fair-use guard: Anthropic states plan limits "assume ordinary, individual usage". Routines
and multi-bot rooms default to API-key or local engines when configured; when they run on a
subscription CLI, the meter shows plan usage and warns before a routine would run more than
the user's set daily cap.

**OpenAI plan-usage terms (checked 2026-12-10, ROADMAP R6 [74]).** v1 drives the Codex CLI the user signed in to
themselves, on their PC, and never reads its tokens. That fits the Sign in with ChatGPT terms ("the user's local
runtime", tokens "local and under the user's control"), so v1 local use is **not blocked**. Two limits apply to v1:
ChatGPT-plan use must work "without paying you or upgrading to a paid version of your application", so no paywall or
upgrade gate in front of a Codex-on-ChatGPT engine; and no sharing one user's plan with another user or tool. Open
risk: whether driving the official CLI counts as a SIWC integration at all; the SIWC terms let OpenAI suspend access (SIWC terms §7).
No "apply to OpenAI" step was found in the terms. Counsel checks this before any paid tier (§10 item 3). The managed
cloud tier cannot run ChatGPT plans (R6).

---

## 5. Bilingual / RTL design system (build rules)

- Language at first run follows the Windows display language (`app.getPreferredSystemLanguages()`); Arabic → `dir="rtl"`, otherwise English `dir="ltr"`; switchable in settings (D21).
- Root `dir` set from the active language; all spacing/borders via logical properties; no
  `left`/`right` except for genuinely physical things (drop shadows, icons in LTR runs).
- Bundle IBM Plex Sans Arabic + Latin companion (final pick after trial 3); numerals
  Western by default, toggleable.
- No `letter-spacing` on Arabic; no gap-y justification; `<bdi>` for paths/URLs/code.
- Bot persona tone: formal Gulf Arabic default, per-bot override (فصحى / خليجي / مختصر).
- Every UI string goes through `ar.json` from day one — no inline literals.
- Hijri dates via `Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura')` as a toggle.
- Lint rule bans physical utilities (`ml-`, `mr-`, `left-`, `right-`); code blocks and paths forced `dir="ltr"`.

---

## 5a. Visual identity
Source of truth: docs/BRAND.md and docs/brand/brand-board.html (pixel-art desert night).
- The user is the Sun; each bot is a pixel planet with its own orbit; rooms are constellations; Suhail is the guide.
- Stepped sprite motion (orbit, thinking pulse, comet hand-off), off under prefers-reduced-motion.
- Body text IBM Plex Sans Arabic / Readex Pro; Jersey 10 for KPI numbers at 24px and up; anything smaller uses
  IBM Plex Sans Arabic with tabular digits; Pixelify Sans only for short Latin labels and the wordmark, never digits (T3).
- All art, names and layouts are our own; nothing copied from other agent apps.

---

## 6. Phases (Superpowers: one phase = one plan = TDD, verification before completion)

### Phase 0 — Foundations (2–3 days)
Repo scaffold, Electron+React+TS build, CI, SQLite migrations, secret store, RTL shell
with one screen, OTLP collector skeleton. Exit: app runs, RTL verified, CI green.

### Phase 1 — One provider, end to end (1 week)
Claude Code adapter (spawn, stream, cancel) behind the engine adapter interface, FakeEngine,
thread model, markdown+code rendering in RTL, OTel ingest to ledger, usage screen v1,
PolicyEngine v0 gating Claude Code's native tools through the MCP permission handler, kill switch.
Exit: real conversation + accurate cost; a shell command from Claude Code shows an approval card and Deny blocks it.

### Phase 1.5 — Speed core (1 week, D23)
Conversation history, warm Claude process per thread, live token streaming, delta batching, pre-warm,
speed telemetry with CI budgets, cache-stable prefix, Codex app-server warm path design (built in P3-B1).
Exit: on Windows CI with recorded streams, a second message in a thread reuses the same process, earlier turns are
in context, and Majarra's own overhead to first painted token on a warm thread is under 150 ms.

### Phase 2 — Bots, teams, rooms (1 week)
Bot definitions (name, avatar, tone, model, tools, permissions), rooms with multiple
bots, @mentions, routing (cheapest capable model first), per-bot usage split.
Memory store + context budgeter + per-bot daily budget (§3a).
Exit: a 3-bot team answers a user task with a visible cost breakdown.

### Phase 3 — More providers + routing (1 week)
Codex, Gemini API key, Anthropic API, OpenAI-compatible, Ollama adapters, one ACP adapter (Grok Build and others, D24); `agy` only if T1 passed;
health checks; fallback chains; model picker that shows real per-run cost. Exit: switching provider on one thread preserves context.

### Phase 4 — Computer control (1.5 weeks)
UIA driver (COM first, then Win32 messages, then SendInput, per §3), approval gate, per-app
allow list, kill switch, audit log, screenshot fallback.
Exit: CI: Computer operator opens Notepad, types Arabic, saves to Documents, with the save
approved first and Deny stopping it. Manual on Ahmad's PC: "open Excel and fill this table" with every step approved.
`packages/uia` is not done until it passes on a real Windows 11 PC: new Notepad, save to a file, and one Electron app.

### Phase 5 — Scheduler, dashboard polish, packaging (1 week)
Routines (daily briefs, watch tasks), dashboard (tokens/cost/cache/failures over time),
installer (NSIS, per-user, no admin; unsigned with a SmartScreen note until Ahmad approves a
code-signing certificate), auto-update from GitHub Releases, first-run onboarding in the UI language (English and Arabic).
Exit: installer on a clean Windows VM (signed once a cert is approved).

Total: ~7–8 weeks solo, one provider path proven and made fast before breadth.

---

## 7. Acceptance criteria (v1)

1. Fresh Windows 11 install → onboarding in the Windows language (tested in both) → first real Claude reply in < 10 min.
2. Every model call produces a `usage_event` row with provider, model, tokens, cost.
3. Claude Code: ledger tokens match the run's own stream-json `result` usage exactly, and
   OTel cost within ±2%. API-key engines: monthly totals within ±2% of the provider console.
4. Kill switch stops any automation within 1 s, always reachable (global hotkey).
5. No subscription token is ever read, stored, or logged by Majarra (auditable).
6. All UI strings externalized; full Arabic + English; no clipped RTL text at 125–200% DPI.
7. Mixed AR/EN/URL/code rendering correct (bidi test suite passes).
8. Provider failure (expired login, quota) surfaces an actionable message in the UI language, never a stack trace.
9. Room with 3 bots produces a routed answer with per-bot cost shown.
10. Scheduler runs a daily task unattended and reports via in-app notification.
11. Uninstall offers to delete all app data; when chosen, no encrypted secrets or DB remain.
12. Installer runs per-user without admin; app opens in the Windows display language (Arabic RTL or English) in under 5 s, cached thread list painted in under 1.5 s.
13. Same prompt (one English, one Arabic) works on one API-key engine and on Ollama, with tokens in the ledger.
14. In a 2-bot room, "@الباحث" routes only to Researcher; untagged goes to the room lead.
15. Computer operator Notepad flow (Phase 4 exit) passes on the Windows CI runner.
16. Per-bot daily budget reached: the bot stops and says so in the UI language.
17. No secret in logs, DB plaintext or the renderer (Reviewer audit); E2E suite green on
    Windows CI; core unit coverage at least 80%; RTL visual snapshots pass.
18. Speed: on a warm thread Majarra adds under 150 ms between the engine's first token and its paint; a follow-up
    message reuses the warm engine and keeps the conversation; speed budgets are enforced in CI.
19. Idle cost: bots with no trigger firing spend zero tokens (no LLM heartbeat), checked by the ledger over 24 h.

---

## 8. Risk trials (timeboxed, one day each, before Phase 1 commitment)

- **T1 — Provider terms in practice:** fresh machine, install each CLI, sign in with a
  personal account, confirm Majarra can drive it without touching tokens. Kill criterion:
  any provider requires our app to hold subscription credentials.
  Also confirm: headless/JSON flags and permission-handler flags for claude, codex, agy,
  opencode; agy third-party terms. Owner: Backend.
- **T2 — Windows control:** UIA against Excel + one Electron app + one legacy Win32 app.
  Kill criterion: < 70% success on the three target flows. Owner: Backend.
- **T3 — Arabic/RTL + fonts:** real screens at 100/150/200% DPI with long Gulf strings.
  Kill criterion: any layout requiring CSS rewrite. Owner: Frontend.
- **T4 — Windows CI/test rig:** build + run tests on GitHub Actions Windows runner.
  Kill criterion: no reliable CI within one day. Owner: QA.

---

## 9. Deltas from the v1 spec (explicit)

| # | Original spec said | Now | Why |
|---|---|---|---|
| 1 | Google via `gemini` CLI with Google account | Gemini API key is the guaranteed Google path; `agy` (Antigravity CLI) with Google account only if T1 passes | Google ended consumer Gemini CLI 2026-06-18 (RESEARCH §1.3); `agy` headless mode and third-party use unverified |
| 2 | Drive official CLIs, never handle tokens | Unchanged, now backed by Anthropic's verbatim terms; plus: no Anthropic/Claude Code name or logo in our product name, never disable any auth method in the binary | RESEARCH §1.1 |
| 3 | Tokens from engine events; cost "included in subscription" when unknown | Claude: OTel + stream-json `result` usage; Codex: exact tokens and rate limits from `codex app-server` events; API keys: exact tokens and list-price cost; `agy`: `/usage` if T1 confirms, else "estimated" label | RESEARCH §2, learn.chatgpt.com/docs/non-interactive-mode |
| 4 | UIA sidecar, Playwright/CDP for browsers | UIA primary (`winapp ui` or UIA COM/C#/PowerShell, decided in T2), CDP optional, vision last resort | Electron partial UIA coverage (RESEARCH §3) |
| 5 | iPhone PWA in v1.1 | Unchanged | No $99 Apple cert; test on own device first |
| 6 | Codex: official CLI, user's own login | Unchanged, runtime now `codex app-server --stdio`; "local-only/FOSS-only" removed as a constraint (not in current OpenAI docs); native Sign in with ChatGPT integration is v1.x | learn.chatgpt.com/docs/sign-in-with-chatgpt |

### Decisions 2026-12-11 (Ahmad, after the competitor study in COMPETITORS.md)
| # | Decision | Effect |
|---|---|---|
| D21 | Default language follows the Windows display language; English and Arabic equal | Arabic-first is no longer the headline; i18n and RTL stay; onboarding, errors and budget messages in the UI language |
| D22 | Desktop app released open source under Apache-2.0; cloud-tier service code stays private | LICENSE + NOTICE task (P5-B5); third-party notices already required by ROADMAP R5 |
| D23 | New Phase 1.5 "Speed core" right after Phase 1, before bots and rooms | §3a.1; tasks P1.5-* in TASKS.md; parts of Phase 9 move forward |
| D24 | More official agent CLIs (Grok Build and other ACP agents) through one ACP adapter in Phase 3 | P7-B3 moves to P3-B8; each CLI only after its terms allow it |
| D25 | North star: Majarra finishes the job, 0 to 100%. A bot keeps working until the task is done or it hits a hard block (a login, a payment, a CAPTCHA, a decision only the owner can make), then asks once, clearly, and carries on | ROADMAP R0; new Phase 11 "Finish the job" in TASKS.md; every phase is judged against it |
| D26 | Every major agent engine: Claude Code, Codex, Google Antigravity / Gemini, GitHub Copilot CLI, Devin (Cognition, Windsurf), Grok Build, Cursor, opencode and the other ACP agents, each enabled only after its terms allow a third-party app to drive it | Phase 3 grows (P3-B9..); engine list and order in docs/research/engines-2026-12.md |
| D27 | Speed and efficiency are measured, not claimed: a public benchmark of Majarra's overhead, tokens per finished task and success rate against the same engine run bare and inside T3 Code and Hermes Agent | P9 bench (P9-B1, P9-Q1) moves forward; results on the landing page |
| D28 | Before the public open-source release, ask Anthropic in writing whether a desktop app may drive the user's own signed-in `claude` (their legal page bars routing Free/Pro/Max/Ultra credentials "on behalf of" users); until answered, Claude via API key is the documented-safe path | P3-B10; release checklist (P5-B5) blocks on it; owner action |

---

### Trial results (2026-12-10, write-ups in docs/trials/)
| Trial | Result | Plan effect |
|---|---|---|
| T1 | claude go; codex go via app-server (needs one signed-in re-run); agy no-go; opencode fallback only | §4 rows |
| T2 | Managed UIA fails on Notepad; Win32 messages and SendInput round-trip Arabic exactly | §3 Automation order; Phase 4 real Win11 gate |
| T3 | RTL shell go at 100/125/150%; Pixelify digits no-go | §5a fonts (Jersey 10 at 24px+) |
| T4 | Windows CI + per-user NSIS + Playwright go (3 min 14 s, window ready in 439 ms) | Phase 0 CI follows T4 |

## 10. Immediate next actions

1. T1 to T4 done (above). Still open: codex re-run signed in; one FlaUI UIA3 run; no-admin install as a normal user.
2. Scaffold Phase 0 repo layout per Appendix A.
3. Counsel review of provider terms before any paid tier (Anthropic Commercial Terms acceptance, OpenAI plan-usage program, agy terms).
4. Keep this plan and RESEARCH.md in sync; any provider change updates both.

---

## 11. After v1 (roadmap)

Researched and designed in docs/ROADMAP.md (2026-12-10), tasks in docs/TASKS.md Phases 6–10:
R1 connections (own MCP client + native OAuth, tokens stay local, Composio opt-in only),
R2 ideas from T3 Code (MIT; event-sourced runs, worktrees and diffs, permission presets, keyboard-first, fast UI),
R3 Hermes Agent feature map (have / add / skip), R4 learning loop (memory, learned skills, prompt proposals; a learned
skill never gives itself new permissions), R5 Engine efficiency (measure first, permissive licences only; Phase 9), R6 cloud tier for bots (v2, Phase 10: BYO VPS free, Cloud 49 SAR shared, Pro 99 SAR; API keys only in the managed cloud, no ChatGPT plans there; load test and PDPL review before prices go out).
None of it starts before Phase 1 exits.
Competitor gap study (2026-12-11): docs/COMPETITORS.md — dusk bot, OpenAI dots + ChatGPT desktop, Grok Bot, Meta Muse /
nanoMuse, OpenClaw and clones, Hermes Agent 1.0, T3 Code; ROADMAP R7 maps each gap to a phase.

### 11a. Trophies, the season pass and partner rewards (owner, 2026-12-17; TASKS P12-G9)

Trophies are earned only by results the app already records (a job finished, a routine on time, a skill kept, tokens a
cache saved); spending alone earns nothing. The season pass is a free track: 8-week seasons from 14 December 2026, fixed
challenges, fixed cosmetic rewards (badges, planet skins, galaxy themes) that stay after the season. No streak is held
against the person, no countdown is shown, nothing is random and nothing is for sale. All of it lives in the local
database; there is no leaderboard and nothing is sent anywhere.

**Partner rewards (reserved, not built).** The data model keeps an empty slot: table `partner_reward` (migration 51) and
`partnerRewards` in `trophies.get`, which the schema holds at zero items, so nothing can appear by accident. When offers
from AI companies (a credit, a trial) come, they follow these rules:

1. Marked as the partner's own: the partner's name on the offer, never dressed as Majarra's reward.
2. Opt-in per offer: `opted_in` starts false and only the person's own press sets it; no offer is pre-selected and a
   declined offer is not shown again that season.
3. Nothing about the person is shared: no name, mail, account, usage, trophies or progress goes to the partner. Majarra
   shows the offer from a list it fetched, and any claim happens on the partner's own site, by the person.
4. Never a trophy or a challenge: partner offers sit beside the track, never on it, and never change what earns points.
5. The schema's zero-item limit, this note and the empty table change in one reviewed PR when the first offer lands.

---

## Appendix A. Repo layout and owners (disjoint files)
```
packages/core/          Backend  engines, orchestrator, tools, policy, vault, store, scheduler, meter, OTLP receiver
packages/shared/        Backend  IPC types + zod schemas (Frontend reads; changes need Backend review)
packages/uia/           Backend  UIA driver (per T2)
apps/desktop/main/      Backend  Electron main, IPC, tray, updater
apps/desktop/renderer/  Frontend UI, i18n, theme, RTL, dashboard
e2e/                    QA       Playwright Electron tests, FakeEngine fixtures
docs/                   Architect spec, ADRs, plan
.github/workflows/      QA (Reviewer approves)
```
pnpm workspaces, TS strict, Vitest, Playwright, ESLint, electron-builder (NSIS).

## Appendix B. Task list
The owned task list lives in docs/TASKS.md, mapped onto the phases above. Reviewer gates every PR.
