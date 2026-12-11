# TASKS.md — Majarra v1 task list

Source: docs/PLAN.md (phases §6, acceptance criteria §7, owners Appendix A). Brand: docs/BRAND.md.
Rules: one owner per task, files only inside the owner's folders, strict TDD (failing test first),
one PR per task, Reviewer gates every PR. A task is done only when its test runs green in CI on
`windows-latest` and the PR is merged. Status: todo | doing | review | done.

IDs: P<phase>-<owner letter><n>. B = Backend, F = Frontend, Q = QA, R = Reviewer.
"Needs" lists tasks that must be merged first.

---

## Open trial follow-ups (before or alongside Phase 0)

| ID | Owner | Task | Done when | Needs | Status |
|---|---|---|---|---|---|
| T-B1 | Backend | Re-run Codex `app-server --stdio` on a signed-in machine | docs/trials/T1.md records a streamed turn with usage and one approval request | – | parked: needs a machine where Codex is already signed in (we never read tokens); blocks only P3-B1 |
| T-B2 | Backend | One FlaUI UIA3 run against Notepad (Server 2022 runner) | T2.md says whether native COM reads/writes Notepad text | – | done: FlaUI UIA3 read and wrote the Arabic test text 31/31 chars, PowerShell 7 and 5.1 (run 48473433208) |
| T-Q1 | QA | Install the T4 NSIS build as a non-admin user | T4.md records a non-admin install result (clean VM or Ahmad's PC) | – | done: per-user install and launch as a standard user, no admin prompt, HKCU only (run 48474967772); window display and uninstall still need Ahmad's PC |
| T-R1 | Reviewer | Merge verdict on `trial/t1-t2`, `trial/t3`, `trial/t4` | Each branch: docs merged to main, trial workflows not merged | – | done: docs merged in c43f0d2 |

---

## Plan update (2026-12-11): competitor study and decisions D21–D24

See docs/COMPETITORS.md and PLAN §9. Effects on this list: new **Phase 1.5 — Speed core** between Phase 1 and Phase 2
(it also fixes a verified bug: bots get no conversation history); language follows Windows (P1.5-F3); ACP adapter
moves to Phase 3 (P3-B8, was P7-B3); new P2-B7 (room and routine caps), P5-B5 (open-source release, Apache-2.0),
P5-F3 (landing page, after v1). Arabic-only wording in messages now means "in the UI language".

## Current state (2026-12-10, 18:20 Riyadh)

Main is at 6944b5d. Merged since 7c2df34: P1-B2 (#18), P1-B4 (#19), P1-F2a-copy (#20), P1-F4a (#21), P0-Q5 (#22), P0-Q3 (#24), P1-Q2 (#25), P1-F1b (#26), P1-Q1 first half (#27), P1-B3 (#28), the roadmap after v1 (#23, 8d65127; Phases 6–10 below), P1-B6 (#32, af47b11), P1-F4b (#31, c026e00), P1-B6a (#33, c303d89), P1-B8 (#34, bfbc780; PR titled "P1-B6c"), the TASKS refresh (#29, 47b92bb) and P1-F2b (#35, 6944b5d). Phase 0 left: P0-B8, P0-Q4 (P0-B5, P0-B6 done).

In progress and next (2026-12-10):

| Owner | Tasks, in order |
|---|---|
| Backend | P1-B6b (MCP bridge + real Claude path); P1-B9 done (`approval.listPending`) |
| Frontend | P1-F4c in review (#36); P1-F2c done with the 2 #35 MINORs, plus the `thread.updated` title pickup, the `engine.prewarm` call and the list bidi fix |
| QA | P1-Q1 second half in review (#30, rebasing on 6944b5d and dropping the card tests #35 already brought in) |

Not verified anywhere yet: an installed build of main (waits on P0-B8 + P0-Q4), real Windows 11 with a physical monitor and a screen reader, real Claude CLI streams end to end.

---

## Phase 0 — Foundations

| ID | Owner | Task | Test that proves it | Needs | Status |
|---|---|---|---|---|---|
| P0-B1 | Backend | pnpm workspace skeleton per Appendix A, TS strict, Vitest, ESLint | `pnpm -r test` and `pnpm -r lint` pass | – | done: PR #1, 2188713 |
| P0-B2 | Backend | `packages/shared`: IPC allowlist + zod (v0: `app.ping`, `thread.list/create/get/send`) | Unit: invalid payload, extra field and unknown channel rejected; errors never echo input | P0-B1 | done: PR #2, d5128b4 |
| P0-B3 | Backend | Electron main: contextIsolation, sandbox, no nodeIntegration, strict CSP, `app://majarra/`, preload exposes only allowlisted channels | Unit on preload surface and handler wiring; launch smoke: no Node in page | P0-B2 | done: PR #3, 080a86e |
| P0-Q1 | QA | Windows CI job: frozen install, Electron binary check, lint, typecheck, test, build | Green on `windows-latest` for every PR | P0-B1 | done: PR #4, 9117548 (NSIS + installed-app smoke moved to P0-Q4) |
| P0-B4 | Backend | SQLite (WAL, `node:sqlite`) + migrations + all §3 tables + thread persistence behind `thread.*` | Migration from empty DB creates every table; re-run no-op; corrupt DB → Arabic error and quit | P0-B1 | done: PR #7, 7f51080 |
| P0-F1 | Frontend | Renderer shell: React + Vite, `dir="rtl"`, local fonts, light/dark tokens | Vitest render; Playwright: RTL, local fonts, no horizontal scroll at 360px, focus ring | P0-B3 | done: PR #5, db0124a |
| P0-F2 | Frontend | i18n: `ar.json`/`en.json`; lint bans inline literals and physical left/right utilities | Lint fails on a seeded bad file, passes on the shell | P0-F1 | done: PR #8, 5e20134 |
| P0-F3 | Frontend | KPI number display (Jersey 10: 36px main, ≥24px secondary, never 16px) + thread list on `thread.list` | Vitest render dark/light, RTL; size rule test | P0-F2 | done: PR #9, 82470cb |
| P0-Q2 | QA | Electron launch smoke: window visible, title "مجرة", `app://` + `dir=rtl`, `app.ping` round-trip, no Node, only 5 channels | Green on Windows + Ubuntu (xvfb) | P0-B3 | done: PR #6, 07ef93f |
| P0-B5 | Backend | Secret store on `safeStorage`: put/get/delete by label; values never cross IPC | Unit round-trip; IPC schema has no field that can carry a value; DB `vault` row holds ciphertext only | P0-B3 | done: `SecretStore` in core (`put`/`get`/`has`/`delete`/`list`) over an injected `SecretCipher`, so core stays Electron-free; main's cipher wraps `safeStorage` and treats Linux `basic_text`/`unknown` backends as unavailable (hardcoded key), so `put` is refused with `SECRET_STORE_UNAVAILABLE` rather than stored weakly. Migration 4 adds `vault` (ciphertext BLOB only, STRICT, FK to `vault_index` with cascade); `vault_index` keeps label/kind/site. Labels `^[a-z0-9][a-z0-9._-]{0,63}$`; values 1..8192 UTF-8 bytes. IPC `secret.put {label,value}` → `{ok}`, `secret.delete` → `{deleted}`, `secret.list {}` → `{labels}`, `secret.has` → `{exists}`; strict zod both ways; a test walks the response schemas and finds no string but labels. `get` is main/core only (for API-key engines later), never a channel. The router logs no payloads; invalid-payload issues carry paths and codes only, and secret handlers drop the underlying error (no message, no cause) before main's error sink. Channels in preload allowlist, renderer bridge + mockBridge, launch.spec; UI later |
| P0-B6 | Backend | OTLP/HTTP receiver on 127.0.0.1, random port, per-run token | Request without token → 401; valid metric lands in `usage_event` | P0-B4 | done: core `startOtlpReceiver` (node:http on 127.0.0.1, random port, started at app start in shipped builds, closed on quit; none in E2E builds). One lease per Claude process (ADR 0001: a warm process serves many runs), random 32-byte bearer token compared in constant time over sha256 digests; missing/wrong/revoked token → 401, Host other than 127.0.0.1:port or any Origin → 403, only `POST /v1/metrics` (else 404/405), JSON only and uncompressed (protobuf or gzip → 415), body over 1 MB → 413, bad JSON → 400; rejections logged by status only, never the token. Reads only `claude_code.cost.usage` and `claude_code.token.usage` (type input/output/cacheRead/cacheCreation), drops every other metric and every attribute but `model` (plain id, else NULL); cumulative sums become per-series deltas (series = metric + all datapoint attributes, in memory per lease; a lower total or new start time = restarted counter), delta temporality counts as sent; one `usage_event` row per model per export with `source='otel'`, `run_id` = the lease's current run (else last run; NULL before the first turn), `bot_id` from that run. `result` rows stay `source='result'`: never summed with `otel`, P1-B5 reconciles. Migration 4 indexes `usage_event(run_id, source)`. Claude adapter `telemetry` option: per spawn `claudeTelemetryEnv` sets CLAUDE_CODE_ENABLE_TELEMETRY=1, metrics exporter otlp http/json (generic and metrics-specific endpoint, headers, compression none, so a user's own OTel env cannot redirect it), logs/traces exporters none, OTEL_LOG_USER_PROMPTS/TOOL_DETAILS/TOOL_CONTENT/ASSISTANT_RESPONSES/RAW_API_BODIES=0, account uuid off, export interval 2 s; token in env only (not argv/fingerprint); `setRun` at each turn start, lease revoked on process exit. Background jobs (P1.5-B6) get no telemetry (their `result` rows carry `purpose=background`). Metric names, the temporality preference and the OTEL_LOG_* switches checked in the installed CLI binary strings; a real CLI export was not run (no network) |
| P0-B7 | Backend | Failed page load handling in main (`main.ts:68`, flagged by Reviewer and QA): `did-fail-load` / missing `index.html` shows an Arabic error and logs, never a blank window | Unit on the handler; QA's smoke with the page removed expects the error, not a blank window | P0-B3 | done: PR #10, 1ae3adb |
| P0-B8 | Backend | Packaging config: electron-builder NSIS per-user, `productName` "Majarra" and install folder set on purpose (T4 finding), Electron fuses (RunAsNode off, cookie encryption on, ASAR integrity on, only load app from ASAR) | `pnpm --filter desktop package` builds an unsigned per-user NSIS exe on Windows CI; fuse check script passes | P0-B3 | **ready** |
| P0-Q3 | QA | RTL visual snapshot baseline: dark/light at 1280 and 360, Windows runner, inside Electron | Snapshots committed under `e2e/`; suite green; 1px diff fails | P0-F1 (#5) | done: PR #24, 2221314 |
| P0-Q4 | QA | Package job: build NSIS from main, install as standard user, launch installed app, run P0-Q2 smoke against it, uninstall | Green on `windows-latest`; install folder and HKCU-only keys asserted | P0-B8, P0-Q2 | blocked on P0-B8 |
| P0-Q5 | QA | CI hardening: pin every GitHub Action to a full commit SHA (Reviewer follow-up on #4); delete `trial/f1-smoke` and `trial/q1-on-pr3` after #6 merges | `grep -E 'uses: .+@v[0-9]' .github/workflows` finds nothing; CI green | P0-Q1 | done: PR #22, b2b409f |

Exit (Reviewer checks): app runs from the installer (P0-Q4), RTL verified (P0-Q3), CI green.

---

## Phase 1 — One provider end to end (Claude Code)

Engine event contract (P1-B1 defines it in `packages/shared`, Frontend and QA build against it):
`EngineEvent = text_delta | tool_call | approval_request | usage | result | error`, each with `runId`, `seq` and a zod schema. Detect states (P1-B3): `not_installed | signed_out | ready | unsupported_version`, with `version?`. Until these land, Frontend uses a local typed stub with the same names and swaps the import in the integration task.

Rule for the "a" tasks below: component-level work against typed mocks, mergeable on its own; the matching "b" task wires it to the real IPC once Backend's piece merges.

| ID | Owner | Task | Acceptance (test that proves it) | Needs | Status |
|---|---|---|---|---|---|
| P1-B1 | Backend | Engine adapter interface (`start`, `send`, `cancel(abortSignal)`, `detect`) + `EngineEvent` zod schemas in `packages/shared` + `FakeEngine` + contract test suite run against recorded streams | Contract suite passes on FakeEngine; schema rejects unknown event types; FakeEngine scripts: plain reply, tool call, approval, error, slow stream | P0-B1 | done: PR #11, 93b112b |
| P1-B2 | Backend | Claude adapter: `claude -p --output-format stream-json --verbose --strict-mcp-config --mcp-config <ours> --tools … --setting-sources …`; stream → `EngineEvent`; cancel | Contract suite on recorded Claude streams (fixtures from T1); cancel kills the child within 1 s (Windows CI) | P1-B1 | done: PR #18, 565df60 |
| P1-B3 | Backend | `detect()` for Claude: installed, version, signed in (via CLI status, never token files) + IPC channel `engine.detect` | Unit with fake PATH for all 4 states; audit test (P1-Q3) passes | P1-B1 | done: PR #28, 9fef984 |
| P1-B4 | Backend | Orchestrator: user message → run → streamed `message` rows; IPC push channel `run.event` (allowlisted, zod) | Integration with FakeEngine: message, run and usage rows written in order; renderer receives events in `seq` order | P1-B1, P0-B4 | done: PR #19, 30fca22 |
| P1-B5 | Backend | Usage ledger: stream-json `result` usage + OTel cost into `usage_event` / `usage_daily` | AC3: ledger tokens equal recorded `result` usage exactly; OTel cost within ±2% | P1-B4, P0-B6 | done: core `UsageLedger`. Per run, `result` rows (and later `api`) are the truth: input, output, cache read and cache write tokens as recorded, cost = the CLI's per-turn delta; `otel` rows are a cross-check, never added: both costs present → `match` within ±2% of the result cost, else `mismatch`; result with no cost → OTel cost used, `costSource='otel'`, tokens compared instead; no OTel → `result_only`; no result (cancelled turn) → `otel_only`, counted from OTel. OTel rows with no run are never counted (unreconcilable; a deleted run leaves both sources behind). A run counts on the local day it started; rows with no run (background jobs) on the local day written. Costs summed as whole nano-dollars (exact decimal sums). Migration 6 recreates `usage_daily` (derived, never written before) keyed by day, bot, engine, model and purpose, plus `runs` and `otel_cost_runs`; `rollupDay` rebuilds one day from `usage_event` inside a savepoint (idempotent). Rollup triggers: orchestrator `onRunEnded` (once per run, any outcome), OTLP receiver `onUsage(runId)` for late OTel rows, background queue `onUsage`; at app start `refreshOnStart` (every day with usage if the rollup is empty, else today and yesterday). Queries: `today()` {tokens = input+output+cache read+cache write, costUsd, backgroundCostUsd, capUsd}, `runs(threadId)`, `daily(1..90)` with zero days filled. IPC: `usage.today {}`, `usage.runs {threadId}` → {runs}, `usage.daily {days 1..90}` → {days} (strict zod both ways, handlers rebuild answers field by field); push `usage.updated` (today's totals) after every rollup, preload `onUsageUpdated`, bridge + mockBridge mirror (mock answers the dev page's 12.4K / $0.31 / cap $2). Renderer: header Today KPI reads `useTodayUsage` (shell) in production, galaxy numbers until main answers. No daily cap setting yet: `capUsd` null → "No daily cap" (P2-B5). AC3 test: 3-turn warm replay session with the OTLP receiver: ledger tokens equal the `result` rows and the fixture's usage exactly, every run `match` |
| P1-B6 | Backend | PolicyEngine v0 as Claude's permission handler; `tool_run` + `approval` rows; IPC `approval.decide` (the localhost MCP bridge half moved to P1-B6b) | Recorded shell tool call → pending approval; Deny → tool not run; approval times out to Deny | P1-B2 | done: PR #32, af47b11 |
| P1-B6a | Backend | #32 follow-ups: approvals keyed per run (runId + approvalId, or our own minted id); fail closed: if writing the approval row fails, send Deny; `respond()` checks the runId or drops the approval path; `tool_run` moves to done/error | Unit test for each: two runs with the same vendor approval id resolve separately; failed approval write → Deny sent; `respond()` with a wrong runId is rejected; `tool_run` ends as done or error | P1-B6 | done: PR #33, c303d89. Phase 1 `tool_run` ends at 'approved' on Approve; moving it to 'done' is part of P1-B6b. MINOR: `#write` should use a SAVEPOINT, not BEGIN/ROLLBACK, inside an open transaction |
| P1-B6b | Backend | Localhost MCP tool bridge on 127.0.0.1 with a per-launch token, plus switching `main.ts` from FakeEngine to ClaudeAdapter so the real Claude path runs through PolicyEngine | Request without the token → 401; a recorded Claude shell call goes through the permission prompt tool to a pending approval; a test proves `--allowedTools` / permission mode can't skip the prompt tool | P1-B6, P1-B2 | **ready**. Also owns the Approve path moving `tool_run` from 'approved' to 'done' (Phase 1 stops at 'approved', accepted on #35) |
| P1-B7 | Backend | Kill switch: global hotkey + IPC; aborts all runs and children | AC4: all children gone within 1 s | P1-B2 | done: `Orchestrator.stopAll()` aborts every live run (each ends as `result: cancelled`), calls the engine's `closeAll` (kills every warm, prewarmed and mid-turn Claude process tree) and `BackgroundQueue.stopAll()` (drops jobs, stays open), never rejects, answers `{stopped}` after at most 2 s; `cancelThread(threadId)` for Esc. IPC `run.stopAll {}` and `run.cancel {threadId}` (strict zod; main, preload allowlist, renderer bridge + mockBridge, launch.spec). Global hotkey `CommandOrControl+Shift+.` via `globalShortcut` (`kill-switch.ts`; a chord another app holds is logged, not fatal; unregistered on quit; Electron maps `.` to the period key code, so layouts that move that key lose the global chord but keep the in-app keymap and button). Quit already kills every tree (`abortAll` → `closeAll`). Renderer: Stop all button, palette and Ctrl+Shift+. call `run.stopAll`; Esc calls `run.cancel`; no toast (the cancelled replies say it). Unit: stuck-grandchild + slow + prewarmed replay processes all gone within 1000 ms; Electron e2e `stop-all.spec.ts` (CI only) |
| P1-B8 | Backend | Clipboard for copy buttons (MAJOR from #21/#31, Reviewer comment on #31): `lockDownSessions` denies every permission, so `navigator.clipboard.writeText` fails. Add a narrow preload `copyText` that main writes with `clipboard.writeText` (string only, length cap), or allow only `clipboard-sanitized-write` from the app origin; every other permission stays denied | Unit: non-string or over-cap input rejected; any other permission still denied; preload exposes nothing else | P1-B6 | done: PR #34, bfbc780 (titled "P1-B6c"); `window.majarra.copyText` |
| P1-B9 | Backend | Pending approvals survive thread switch and reload (MAJOR from #35): main returns a thread's pending approvals so the chat view can show them again, instead of the run staying busy until the 5-min Deny | Unit: pending approvals listed per thread; decided or timed-out ones not listed | P1-B6a | done: IPC `approval.listPending {threadId}` → `{ approvals: [{ approvalId, runId, toolCallId, tool, summary, risk }] }`, oldest first; only live, not-cancelled runs; never the tool input; unknown thread → NOT_FOUND |
| P1-F1a | Frontend | Message components: streaming text (append without reflow jump), markdown, code blocks `dir="ltr"`, bidi-safe paths and URLs (`<bdi>` / isolates), Arabic/English mixed lines | Vitest render on QA's bidi corpus (P1-Q0): every fixture matches expected DOM direction; dark/light; 360px no overflow | P0-F2 (#8) | done: PR #14, 735d037; bidi follow-up PR #15, 5ef356e. Follow-up with P1-F2c: each paragraph, heading and list gets its own `dir` from its first line with a letter (code blocks stay ltr; a block with no letter inherits), so an English list in the Arabic UI keeps its bullets beside the text instead of on the far right edge (the subset has no blockquote or table blocks yet) |
| P1-F2a | Frontend | Approval card component: tool, command (LTR block), risk class badge, approve / deny, keyboard first (Enter = nothing, explicit buttons), Arabic copy reviewed with ux-araby | Vitest: both callbacks fire once; focus lands on Deny; screen-reader names in Arabic; snapshot dark/light | P0-F2 (#8) | done: PR #16, 84a8e4d; Arabic copy review split out as P1-F2a-copy |
| P1-F2a-copy | Frontend | ux-araby review of the approval card's Arabic copy (region name, اسمح / ارفض, الأمر, 5 risk-class labels and descriptions); apply fixes in `ar.json` only | Review notes in the PR body; updated strings; existing ApprovalCard tests and snapshots green | P1-F2a | done: PR #20, 4788a22 |
| P1-F4a | Frontend | Engine connect screen for the 4 detect states: install link, "sign in in the terminal" step with copyable command, version warning, ready; never a password or token field | Vitest per state; lint/test fails if any `input[type=password]` exists | P0-F2 (#8) | done: PR #21, 2b3d1d9 |
| P1-F1b | Frontend | Chat thread view wired to `thread.*` + `run.event` | Playwright with FakeEngine: Arabic prompt → streamed reply | P1-F1a, P1-B4 | done: PR #26, 96e2455 |
| P1-F2b | Frontend | Approval card wired to `approval.decide`; ignore key events for the first ~300 ms after mount so a Space held from the prompt can't decide (Reviewer, PR #16) | Playwright: Deny blocks, Approve runs (FakeEngine); Space held through mount decides nothing | P1-F2a, P1-B6 | done: PR #35, 6944b5d. 2 MINORs: card with no reply text lands below later turns; focus jumps to Deny after a failed decision (https://github.com/ashayyan/majarra/pull/35#issuecomment-7590748164) |
| P1-F3 | Frontend | Usage screen v1: tokens and cost per run and per day (Jersey 10 36px main, ≥24px secondary, Plex tabular below) | Vitest on formatting; snapshot dark/light | P1-B5, P0-F3 | **ready** (P1-B5 done: `usage.runs`, `usage.daily`) |
| P1-F4b | Frontend | Connect screen wired to `engine.detect`, deep link to vendor login | Playwright with stubbed detect states through IPC | P1-F4a, P1-B3 | done: PR #31, c026e00 |
| P1-F4c | Frontend | Electron E2E for Copy: click Copy on the sign-in and update commands and read the clipboard back; the "copy failed" fallback no longer shows | Playwright in Electron on Windows CI: clipboard holds the exact command | P1-B8 | in review: PR #36 |
| P1-F2c | Frontend | Chat view shows a thread's pending approval cards again after thread switch or reload, using P1-B9; also fix the 2 #35 MINORs | Electron E2E: reload while a run waits → card is back and Deny still blocks | P1-B9, P1-F2b | done: ChatView loads `thread.get` and `approval.listPending` together; pending ones merge into chatState by approvalId (never a second card), anchored after the thread's last prompt, and the run is followed from the first seq that arrives (composer held, run line "waiting", what streams after Deny/Approve shows; the text before the gate is not stored until `result`, so the reopened view shows only the part after it); a failed or off-shape answer shows no card (main's timeout Deny still fails closed). MINOR 1: a card whose run left no reply sits after its run's prompt, not below later turns. MINOR 2: after a failed decision the fresh card focuses Deny only if nothing else has focus; a card shown again never takes focus. Electron E2E `approval.spec.ts` "reload while the run waits" (CI only; Electron does not run in the agent sandbox) |
| P1-Q0 | QA | AC7 bidi corpus in `e2e/fixtures/bidi/`: ≥30 cases (Gulf Arabic + English, URLs, Windows paths `C:\Users\…`, code, numbers, @mentions, emoji, neutral punctuation at line ends), each with expected base direction and isolate boundaries, as JSON Frontend can import | Schema-validated JSON; a Vitest in `e2e/` checks every case has expected values; Frontend's P1-F1a test consumes it | – | done: PR #13, 7c2df34 (43 cases) |
| P1-Q3 | QA | AC5 token audit in CI: fail the build if source or bundles reference subscription token paths (`.claude/.credentials.json`, `.codex/auth.json`, keychain service names) or read `~/.claude` / `~/.codex` | Seeded bad file makes the job fail; main passes; runs on every PR. The ccusage cross-check machine (P9-Q1) reads `~/.claude`, so a run there never counts as audit evidence; evidence comes from CI only | P0-Q1 | done: PR #12, e956ba9 |
| P1-Q2 | QA | FakeEngine E2E harness: launch Electron with a test-only FakeEngine script selector (env var, stripped from production build) | Smoke: scripted plain reply renders; production build ignores the env var | P1-B1, P1-B4 | done: PR #25, 834b4c2 |
| P1-Q1 | QA | E2E: Arabic prompt → streamed reply → usage row; shell call → approval card → Deny blocks | Green on Windows CI with FakeEngine; manual note with real Claude on Ahmad's PC | P1-F1b, P1-F2b, P1-Q2 | in review: first half done (PR #27, f32d438); second half PR #30 (approval.decide IPC + timeout tests), rebasing on 6944b5d |

Exit: real conversation with accurate cost; Deny blocks a Claude shell command (needs P1-B6b, not only P1-B6).

---

## Phase 1.5 — Speed core (D23; design in PLAN §3a.1, COMPETITORS §4, research/competitors/speed.md)

Can start now: P1-B6b merged (#41), so the warm process keeps the MCP bridge and PolicyEngine path. Runs before Phase 2 so
bots, rooms and routines are built on warm, streaming, measured engines.

| ID | Owner | Task | Acceptance (test that proves it) | Needs | Status |
|---|---|---|---|---|---|
| P1.5-R1 | Architect | ADR: how a thread recovers after a crash or idle close: rebuild from our own message history/summary, or `--session-id`/`--resume` (CLI keeps transcripts; we still never read them). Also: idle timeout, max warm processes, memory cap per process | ADR merged in docs/adr/; Backend and Reviewer sign | – | done: docs/adr/0001-warm-engine-process.md |
| P1.5-B1 | Backend | **History fix + warm Claude process per thread:** one long-lived `claude` per active thread over stream-json stdin; `result` ends a turn, not the process; cancel with the stream-json `interrupt` control message, kill only as fallback; idle close (fake clock); recovery per P1.5-R1. Kill switch still ends every process within 1 s | Unit with the recorded fake-claude: 2nd message in a thread goes to the same pid and the model input holds turn 1; cancel leaves the process usable; idle close fires at the timeout; crash → next message recovers with history; P1-B7 test still passes | P1-B6b, P1.5-R1 | done: warm session per thread in `ClaudeAdapter` (BUSY, interrupt then kill, fingerprint incl. `--append-system-prompt`, idle 10 min, LRU cap 4, `closeAll` on quit); orchestrator sends `threadId` + history; recovery block 24k chars; replay fake is multi-turn. Real-CLI interrupt `result` shape unverified (P1.5-Q2) |
| P1.5-B2 | Backend | Live token streaming: `--include-partial-messages`; map `stream_event` `content_block_delta`/`text_delta` to `EngineEvent.text_delta`; the final assistant message must not repeat text already streamed | Recorded stream fixture: first `text_delta` emitted before the assistant message arrives; joined deltas equal the final text exactly once; contract suite green | P1-B2 | done: `--include-partial-messages`, stream_event text deltas, no repeated text (fixture partial.jsonl is synthetic; re-record on a real CLI in P1.5-Q2) |
| P1.5-B3 | Backend | Delta batching in main: coalesce deltas into 16–33 ms frames before the SQLite update and the `run.event` IPC send; one schema check per frame | Unit: 500 deltas in 100 ms → ≤ 8 DB writes and ≤ 8 IPC sends, order kept, final text identical; `seq` stays gapless per run | P1.5-B2 | done: orchestrator merges deltas into 24 ms frames (first delta after a quiet spell goes out at once, so slow streams stay delta by delta); other events flush first; pushed seq renumbered gapless; frames capped at 16k chars; `abortAll` flushes; manual-clock unit gives 6 writes/sends for 500 deltas |
| P1.5-B4 | Backend | Cache-stable prefix + pre-warm: model, effort, `--tools`, MCP config and role prompt fixed per thread (changing them starts a new process); volatile context after the user text; IPC `engine.prewarm(threadId)` spawns and waits for `system/init` when a thread opens or the user starts typing; never sends a prompt | Unit: argv and injected prefix byte-identical across 3 turns; prewarm then send → no second spawn; prewarm never writes to stdin; token audit green | P1.5-B1 | done: `EngineAdapter.prewarm?({threadId, instructions})` (Claude spawns the thread's warm process, counts toward the 4-session LRU and 10-min idle close, writes nothing to stdin; FakeEngine has none, so false; Codex later); the CLI (2.1.345, checked) prints `system/init` only after the first user message, so prewarm resolves once the CLI has loaded (first stdout line, 5 s cap), not on init (ADR 0001 §7); a prewarmed process's first turn still carries the recovery block; `Orchestrator.prewarm(threadId)` + `instructionsFor` option (role text fixed per thread at first use, byte-identical on every turn and prewarm); IPC `engine.prewarm {threadId}` → `{warmed}` (allowlist, main handler, bridge mirror, mockBridge; renderer call done with P1-F2c: after an opened thread loads and 300 ms after typing, at most once per thread per 30 s, never while the thread has a running turn or for a chat with no thread yet, errors ignored); the recovery block stays in a new process's first user message, never in argv or the system prompt; tests: argv/role byte-identical across 3 turns and across restarts, prewarm → send reuses the process, no stdin on prewarm, config change → new process. No separate token audit exists yet: covered by "prewarm never writes stdin" |
| P1.5-B5 | Backend | Speed telemetry: per run `t_spawn`, `t_init`, `t_first_token`, `t_first_paint` (reported by renderer), `t_result`, `cache_read_ratio` in the `run` table (migration) | Migration test; integration with FakeEngine timed script writes all 6 values in order | P1-B4 | done: migration 2 adds the 6 columns + `warm` on `run` (ms from run start, `performance.now`); adapters report spawn/init via `EngineRunRequest.onTiming` only on a cold turn; `Orchestrator.reportPaint` + IPC `run.reportPaint` (main stamps arrival; renderer call lands in P1.5-F1); FakeEngine `timed` script |
| P1.5-B6 | Backend | Background job queue for small-model work off the critical path (thread titles now; summaries, memory extraction and room routing later), runs only after `result`, cheapest configured engine, own budget line in the ledger | Unit: job never starts before the run's `result`; reply latency unchanged with the queue full; job usage recorded with `purpose=background` | P1-B5 | done: core `BackgroundQueue` (concurrency 1; starts only when no reply is in flight, a running job is left to finish on its own process; bounded at 8, one job per key, oldest dropped; 60 s job timeout; `closeAll` from `Orchestrator.abortAll`/`cancelAll`); orchestrator holds the queue per reply and calls `runCompleted` only after `result: completed`; first job = thread title after the thread's first completed run, in the first message's language (Arabic/English), ≤ 6 words, cleaned to plain text, written only if the title is unchanged since queueing (no `updated_at` bump); migration 3 adds `usage_event.purpose` (`foreground` default / `background`); daily background cap $0.05 (local day, unknown cost counts $0.002), over cap → skipped, never queued; failures logged by code only; main: `createBackgroundClaudeEngine` = fresh one-shot `claude --model haiku`, no tools, empty strict MCP, `--max-budget-usd 0.01` per job (never the thread's warm session); E2E builds run no jobs; new push channel `thread.updated {threadId,title}` (shared schema + main sender; preload `onThreadUpdated`, bridge + mockBridge mirror, rail and chat header rename live: done with P1-F2c). P1-B5 done: the ledger rolls background rows up on their own `purpose` line in `usage_daily` |
| P1.5-F1 | Frontend | Paint streamed text on `requestAnimationFrame`; re-parse only the last markdown block while streaming; report first paint to main for `t_first_paint` | Vitest: 1,000 deltas → ≤ 1 markdown parse of earlier blocks; first-paint event sent once per run | P1.5-B3 | done: `chat/frameBatch.ts` holds deltas outside React and commits once per rAF (any non-delta event flushes at once, so order holds); `messages/blockStream.ts` cuts the reply at blank lines outside fences, parses finished parts once (same objects) and re-parses only the open tail, equal to `parseMarkdown` after every delta; reducer `textRunId` + `run.reportPaint` after the next paint (rAF then task), once per run, never for a run without text |
| P1.5-F2 | Frontend | Virtualized message list with bounded history pages; tool output collapsed and loaded only when expanded (T3 rules); moved forward from P7-F3 | Vitest: 2,000-message thread renders ≤ 60 message nodes; expanding a tool row fetches its output once | P1-F1b | todo |
| P1.5-F3 | Frontend | Language follows Windows (D21): main reads `app.getPreferredSystemLanguages()` on first run, Arabic → `ar`/RTL, else `en`/LTR; settings switch persists; onboarding and errors in both | Unit for the mapping (ar-SA, ar-AE, en-US, fr-FR → en); Playwright launches with each locale; RTL snapshots unchanged for `ar` | P0-F2 | done: first run from `app.getPreferredSystemLanguages()`, header switch, saved in settings.json; native startup dialogs still Arabic-only (follow-up) |
| P1.5-Q1 | QA | Speed budgets in CI: Electron E2E with a timed FakeEngine stream; Majarra overhead from engine first token to paint < 150 ms (p95 of 20 runs); a follow-up message reuses the warm engine; numbers posted in the job summary; a regression fails the job | Green on Windows CI; a seeded slow path (sleep in main) fails it | P1.5-B5, P1.5-F1 | done (pending first CI run): `e2e/tests/speed.spec.ts` sends 20 messages in one thread with the `timed` script, reads `run` from the profile DB, overhead = `t_first_paint − t_first_token`, p95 < 150 ms (nearest rank: 19th of 20), p50/p95/max/count appended to `$GITHUB_STEP_SUMMARY` on Windows and Ubuntu; run 1 must be `warm = 0`, runs 2–20 `warm = 1` (FakeEngine now reports spawn/init only on a thread's first turn, like the warm Claude process, so this checks the orchestrator's record, not a real process; real cold/warm numbers are P1.5-Q2). Guard: E2E builds honour `MAJARRA_E2E_SLOW_PAINT_MS` (sleep in main before the paint is recorded; stripped from the shipped build, checked by `check-shipped-bundle.mjs`); run CI by hand with input `slow_paint_ms=300` to see the job fail. Evaluator pass/fail paths unit-tested in `e2e/unit/speed-budget.test.ts`. Not yet run in Electron (no binary in the agent sandbox) |
| P1.5-Q2 | QA | Real-CLI speed note on Ahmad's PC: cold vs warm first token with real Claude, using `docs/research/competitors/bench/init.mjs` extended to a full turn | docs/trials/T15-speed.md with Windows numbers | P1.5-B1 | todo |

Exit (AC18): a second message in a thread reuses the warm process with turn 1 in context; live streaming; overhead budget green in CI.

---

## UX track (runs alongside Phase 1.5 and 2; spec in docs/UX.md)

Frontend, against typed mocks first; wiring follows the backend task named in "Needs".

| ID | Owner | Task | Acceptance | Needs | Status |
|---|---|---|---|---|---|
| UX-1 | Frontend | App shell: galaxy rail (Sun, bot planets with state, room constellations, threads), header KPI (today tokens/cost + budget bar), Stop-all button, responsive 1280/1024/360 | Vitest + Playwright both languages and themes; no horizontal scroll at 360; Stop all reachable by keyboard | P1.5-F3 | done: `src/shell/` (Topbar, TodayKpi, GalaxyRail, useShellLayout) + `styles/shell.css`; typed `galaxy/model.ts` (empty by default, `SAMPLE_GALAXY` on the dev page); Stop all + Ctrl+Shift+. call `onStopAll` (no-op until P1-B7); Ctrl+K button is a labelled stub until UX-5; run panel slot reserved for UX-4; Electron baselines change (UX-7) |
| UX-2 | Frontend | Pixel sprite kit: Suhail idle/thinking, 5 planets, comet, Sadu tile, starfield; stepped motion, reduced-motion first frame | Vitest per sprite; reduced-motion → no running animation; crisp at x2/x3/x4 (snapshot) | – | done: `src/sprites/` (Suhail, Planet, Comet, SaduBand, Starfield, Orbit), stepped motion, reduced-motion first frame, fixed `--art-*` planet palette |
| UX-3 | Frontend | Thread polish: per-reply chips (tokens · cost · latency), pixel caret while streaming, collapsed tool rows, run state line | Vitest on chip formatting both locales; Playwright streaming with FakeEngine | P1.5-B2 | done: `chat/replyMeta.ts` (chips: tokens from summed usage, cost only when the engine sends `costUsd`, reply time send→end of a completed run; Latin digits, unknown values left out), `chat/ToolRow.tsx` (disclosure button with aria-expanded, status in words, approval-aware), run line (`runPhase`: thinking/tool/waiting/writing with Suhail's pulse), caret `data-motion` still under reduced motion; stored replies show no chips (thread.get has no usage yet); dev page `?demo=thread`; e2e chat/approval strings updated, Electron baselines change (UX-7) |
| UX-4 | Frontend | Run panel / Activity view from `run.event` (steps, tools, approvals, usage) | Playwright with FakeEngine tool + approval scripts | P1-B4 | done: `chat/activity.ts` (step log kept in chatState from the same ordered events: thinking → reply/tool/approval → end, times from the commit `at`, usage in/out/cache/cost; `activityView` memoised so text deltas after the first of a stretch change nothing) + `runpanel/RunPanel.tsx` (ChatView publishes into a small store, no second run.event subscription; `complementary` landmark, `<ol>` timeline with pixel planet nodes and Suhail on the active step (`aria-current=step`), polite live region per step change, run clock ticks without rendering, "Stop this run" → `run.cancel {threadId}`); ≥1280 side panel, 1024–1279 folds to a strip (disclosure, mini orbit), <1024 strip + modal drawer (focus in, Tab trapped, Esc back to the opener, keymap never sees Esc) + `styles/runpanel.css`; copy in ar/en; dev page `?demo=approval`; smoke `runpanel.spec.ts` stubs the preload; earlier runs of a stored thread are not shown (no run history in thread.get yet); Electron baselines change (UX-7) |
| UX-5 | Frontend | Command palette `Ctrl+K` + keymap (`Ctrl+1..9`, `Esc` cancel, `Ctrl+Shift+.` stop all) | Vitest keymap; Playwright palette jump | UX-1 | done: `src/keymap/` (one table, `event.code` so the Arabic layout works, plain keys never taken from inputs; Ctrl+N new chat; the Ctrl+Shift+. listener moved here from Topbar) + `src/palette/` (modal dialog, combobox/listbox APG pattern, Arabic-folding fuzzy filter, both-language search, focus back to the opener) + `styles/palette.css`; commands: new chat, message box, theme, language, stop all, first 9 threads (no settings screen yet, so no command); Esc calls `App.onCancelRun` (no-op TODO: main has no per-thread cancel channel yet) |
| UX-6 | Frontend | Empty/loading/error states in Suhail's voice (UX §4), both languages, stepped skeletons, no spinners | Vitest per state; copy lint passes | UX-2 | done: `chat/ChatEmpty.tsx` (Suhail rising once over a pixel `Dunes` horizon, 3 starters that fill the composer), `states/Skeleton.tsx` (4-frame stepped shimmer, thread + list), `states/SuhailNote.tsx` (load error with retry, run failure "The bot stopped: …" + partial reply kept, no engine text); copy in ar/en; dev page `?slow=1`, `?slow=list`, `?fail=thread.get`, `?demo=fail` |
| UX-7 | QA | Visual snapshot refresh for the new shell: dark/light × 360/1280 × ar/en, deliberate baseline update | Windows CI green; 1 px diff fails | UX-1..UX-6 | todo |

---

## Phase 2 — Bots, teams, rooms, memory

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P2-B1 | Backend | Bot CRUD (name, planet avatar, role prompt, engine, model, approval_level, budget_daily, tone), limit 8 | Unit: 9th bot rejected; zod validation | P1-B4 |
| P2-B2 | Backend | Rooms + members + @mention routing; untagged → room lead | AC14 integration with 2 FakeEngine bots | P2-B1 |
| P2-B3 | Backend | Memory store (FTS5, scope user/bot, supersede) + retrieval top 5 | Unit: supersede hides old fact; query returns top 5 | P0-B4 | done: core `MemoryStore` on node:sqlite FTS5 (checked in Node 24; Electron 45 ships the same Node sqlite build). Migration 7 `memory-store` (self-contained, renumber at merge) rebuilds the never-written v1 `memory`: `seq INTEGER PRIMARY KEY` as the FTS content rowid (VACUUM-stable, unlike v1's implicit rowid), `text` 1..500 chars, `search_text`, `source` user/extracted + `source_run_id` (run deleted → NULL), `superseded_by`; `memory_fts` indexes `search_text` with `unicode61 remove_diacritics 2`. unicode61 folds Latin accents only (Arabic harakat are separators to it, يُحِبُّ → ي ح ب), so `normalizeForSearch` folds in JS for facts and queries alike: NFKD + drop combining marks (tashkeel, hamza/madda seats), tatweel, alef wasla, ى→ي, ة→ه, the definite article (ال وال بال كال فال لل) when ≥ 2 letters remain, lower-case. API: `add`, `supersede(oldId, newText)` (new fact keeps scope/bot; old kept for audit, hidden from `list` by default and from `retrieve`), `forget(id)` (hard delete incl. FTS row and every earlier version, so nothing resurfaces), `list(scope, includeSuperseded)`, `retrieve(query, {scope/botId, limit 5})`: query words quoted and OR-ed (never FTS5 syntax), bm25 then newest; bot scope = user facts + that bot's, never another bot's. `renderMemoryBlock(facts, {maxChars 1200})`: one line per fact (whitespace collapsed), greedy fill under the cap, returns the fact ids it holds; exported for P2-B4, not in prompts yet. IPC `memory.list {scope, botId?, includeSuperseded?}` → {facts}, `memory.add {scope, botId?, text}` → {fact} (source always user), `memory.update {id, text}` (= supersede) → {fact}, `memory.forget {id}` → {forgotten}; strict zod (scope/botId must agree), unknown fact or bot → NOT_FOUND; bridge + mockBridge (4 AR/EN sample facts) mirror |
| P2-B4 | Backend | Context budgeter: token cap, running summary by cheapest model (via P1.5-B6 queue, at turn end while the cache is warm); summary keeps an index of exact ids, paths and error lines (Hermes idea); per-member compaction in rooms | Unit: over-cap history summarized; prompt under cap; every id/path/error in the fixture survives the summary | P2-B3, P1.5-B6 |
| P2-B5 | Backend | Per-bot daily budget: stop at cap with a message in the UI language | AC16 integration | P1-B5, P2-B1 |
| P2-B7 | Backend | Hard caps per room and per routine (not only per bot), checked before each run and between tool steps; a cap hit stops the run cleanly and records why | Unit: room cap stops the 2nd bot's run; routine cap stops mid-run between steps; ledger row has `stopped_by=cap` | P2-B5 |
| P2-B6 | Backend | Starter team on first run: General, Researcher, Computer operator | Integration: fresh DB → 3 bots + 1 room | P2-B1 |
| P2-F1 | Frontend | Galaxy home: user as Sun, bots as pixel planets with stepped orbit, thinking pulse, comet hand-off; reduced-motion off | Playwright: reduced-motion → no animation; snapshot | P2-B1 |
| P2-F2 | Frontend | Bot editor + room view with @mention autocomplete (Arabic names) | Playwright: create bot, mention routes (FakeEngine) | P2-B2 |
| P2-F3 | Frontend | Memory panel: view, edit, forget | Playwright CRUD | P2-B3 | **ready** (P2-B3 done: `memory.*`) |
| P2-Q1 | QA | E2E AC9 + AC14 + AC16 | Green on Windows CI | P2-F2 |

Exit: a 3-bot team answers a task with a visible per-bot cost breakdown.

---

## Phase 3 — More providers and routing

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P3-B1 | Backend | Codex adapter via one shared, warm `codex app-server --stdio` (started after first paint): `thread/start` per thread, `turn/start` per message, `turn/steer` mid-turn, `turn/interrupt` to cancel, `thread/resume` after restart; approvals mapped to PolicyEngine | Contract suite on recorded app-server streams; 2nd thread reuses the same process | P1-B1, T-B1, P1.5-B1 |
| P3-B2 | Backend | Gemini API-key adapter | Contract suite; exact tokens + list-price cost | P1-B1 |
| P3-B3 | Backend | Anthropic API adapter with prompt caching | Contract suite; cache-hit tokens recorded | P1-B1 |
| P3-B4 | Backend | OpenAI-compatible adapter (base URL per provider) | Contract suite against recorded OpenAI and DeepSeek streams | P1-B1 |
| P3-B5 | Backend | Ollama adapter | Contract suite; AC13 with recorded stream | P1-B1 |
| P3-B6 | Backend | OpenCode fallback runtime | Contract suite | P1-B1 |
| P3-B7 | Backend | Health checks, fallback chains, light/heavy router per bot | Unit: failing engine falls back; pinned model respected | P3-B1..B5 |
| P3-B8 | Backend | ACP adapter (moved from P7-B3, D24) for Grok Build and other Agent Client Protocol CLIs; each CLI enabled only after a terms check in RESEARCH.md | Contract suite on a recorded ACP stream; a CLI without a terms row cannot be enabled | P1-B1 |
| P3-F1 | Frontend | Model picker with real per-run cost; connect screens for each engine (API key entry via main only) | Playwright; key never appears in renderer state | P3-B7 |
| P3-Q1 | QA | E2E: switch provider mid-thread keeps context; AC8 Arabic error on expired login | Green on Windows CI | P3-F1 |

Exit: switching provider on one thread preserves context.

---

## Phase 4 — Computer control

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P4-B1 | Backend | `packages/uia` driver: FlaUI UIA3 (or windows-rs) → Win32 messages → SendInput, chosen per target | Unit with recorded trees; CI Notepad Arabic round-trip | T-B2 |
| P4-B2 | Backend | Risk classes + per-app allow list + untrusted-content forcing "ask" | Unit: risky call after web read forced to ask | P1-B6 |
| P4-B3 | Backend | Audit log append-only, secrets redacted. Until this lands, `tool_run.input_json` stores commands unredacted (since #32) | Unit: seeded secret never in log | P0-B4 |
| P4-B4 | Backend | Screenshot fallback, accessibility tree first, truncated with expand handle | Unit on truncation | P4-B1 |
| P4-F1 | Frontend | Live action feed + audit viewer | Playwright with recorded actions | P4-B3 |
| P4-Q1 | QA | AC15: Computer operator opens Notepad, types Arabic, saves to Documents, approval first, Deny stops | Green on Windows CI | P4-B1, P4-B2 |
| P4-Q2 | QA | Manual real Windows 11 check: new Notepad, save file, one Electron app; Excel table on Ahmad's PC | Signed checklist in docs/trials/P4-win11.md | P4-Q1 |

Exit: P4-Q1 green and P4-Q2 signed. `packages/uia` is not done before P4-Q2.

---

## Phase 5 — Scheduler, dashboard, packaging

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P5-B1 | Backend | Scheduler: cron/interval, wake-lock, missed-run catch-up, Arabic one-sentence routine parse ("كل يوم الساعة 9") | Unit with fake clock; AC10 | P2-B1 |
| P5-B2 | Backend | Fair-use guard: warn before a routine exceeds the daily cap on a subscription CLI | Unit | P5-B1, P1-B5 |
| P5-B3 | Backend | Auto-update from GitHub Releases; uninstall data wipe option | AC11 on CI runner | P0-Q1 |
| P5-F1 | Frontend | Usage dashboard: tokens, cost, cache-hit, failures over time; Hijri toggle | Snapshot + Vitest on aggregates | P1-F3 |
| P5-F2 | Frontend | First-run onboarding in the UI language, English and Arabic (primary flow steps 1 to 3) | Playwright fresh profile in both locales | P2-B6, P1-F4, P1.5-F3 |
| P5-Q1 | QA | NSIS per-user installer job, productName and install folder set deliberately; clean VM install as non-admin | AC12 + AC1 recorded | P5-B3 |
| P5-B5 | Backend | Open-source release (D22): Apache-2.0 `LICENSE` + `NOTICE` + third-party notices, licence check in CI, CONTRIBUTING and SECURITY files, secret scan of the full git history before the repo goes public | CI licence job green; history scan report clean; Ahmad signs before visibility changes | P5-B3 |
| P5-F3 | Frontend | Landing page (after v1 ships; static site, not a bot web app): what it is, our CI speed and cost numbers, download, GitHub link | Lighthouse ≥ 95 on performance and accessibility; both languages | P5-B5 |
| P5-R1 | Reviewer | Release gate: AC1 to AC17, secret audit (AC5, AC17), coverage ≥ 80% | Signed release checklist | all |

Exit: installer on a clean Windows VM; unsigned with SmartScreen note until Ahmad approves a code-signing certificate.


---

## Roadmap phases 6–10 (after v1; design and sources in docs/ROADMAP.md)

Not started. None of these begins before Phase 1 exits; none changes a Phase 0–5 task. Status for all: later.

### Phase 6 — Connections (ROADMAP R1)

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P6-B1 | Backend | MCP client in `packages/core` (stdio + Streamable HTTP), OAuth 2.1 + PKCE, RFC 9728/8414 discovery, dynamic registration when offered, loopback redirect on `127.0.0.1` via system browser (RFC 8252) | Integration against a local test MCP server with an OAuth stub: discovery, PKCE verifier checked, tool list returned; no embedded webview | P1-B6, P0-B5 |
| P6-B2 | Backend | Connection store: tokens in `safeStorage` vault only, refresh/rotation, `connection.list/connect/revoke/revokeAll` IPC (no token field in any schema) | Unit: IPC schemas cannot carry a token; revokeAll clears vault rows; token never in logs (seeded) | P6-B1 |
| P6-B3 | Backend | Connectors: GitHub (device flow or OAuth app, expiring tokens), Notion (`mcp.notion.com`), Google Calendar + Drive (`drive.file`), Slack (PKCE, user scopes) | Recorded-session tests per connector; scopes asserted to the minimal list in ROADMAP R1 | P6-B2 |
| P6-B4 | Backend | PolicyEngine rules for connector tools: reads allow, writes/sends ask; connector output marked untrusted (feeds R4 S2) | Unit: Gmail/Slack send → approval card; web/connector read taints the run | P6-B1, P4-B2 |
| P6-B5 | Backend | Gmail via "bring your own Google Cloud client" (user pastes client id; secret in vault) | Unit on config path; manual note on Ahmad's PC | P6-B3 |
| P6-F1 | Frontend | Connections screen: connect card per app, status, "reconnect" when a token dies, revoke and revoke all, Arabic copy | Vitest per state; no token or secret ever in renderer state (test) | P6-B2 |
| P6-Q1 | QA | E2E: connect GitHub against a stubbed OAuth server, list repos via a bot, revoke; AC5-style audit that no token reaches renderer, logs or DB plaintext | Green on Windows CI | P6-F1, P6-B3 |

### Phase 7 — Workspace and agent UX (ROADMAP R2, ideas from T3 Code, MIT)

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P7-B1 | Backend | Event-sourced runs: append-only `run_event` table, thread rebuilt by replay; checkpoint + "edit from here" fork; queued and steering messages during a run | Unit: replay equals live state; fork from event N keeps 1..N; queued message sent after `result` | P1-B4 |
| P7-B2 | Backend | Spike: Claude via Claude Agent SDK vs `claude -p` stream-json (cancel, approvals, usage accuracy, licence and bundle size) | docs/trials/T7-agent-sdk.md with a go/no-go | P1-B2 |
| P7-B3 | Backend | Moved to P3-B8 (D24) | – | – |
| P7-B4 | Backend | Git worktree per coding thread; per-turn diff; commit / push / open PR through the GitHub connector (ask before push) | Integration on a temp repo: worktree created, diff matches, push blocked until approved | P7-B1, P6-B3 |
| P7-B5 | Backend | Permission presets per bot: Supervised (default), Auto-accept edits, Auto, Full (opt-in, warning) mapped onto PolicyEngine | Unit: each preset's allow/ask table; Full never set by default or by a skill | P1-B6 |
| P7-B6 | Backend | Terminal panel backend (`node-pty`) for coding bots, behind PolicyEngine | Unit: spawn, resize, kill; kill switch ends it within 1 s | P1-B7 |
| P7-F1 | Frontend | Diff view (unified/split, forced LTR inside RTL shell) + commit/PR buttons | Vitest snapshots dark/light; 360px no overflow | P7-B4 |
| P7-F2 | Frontend | Permission preset picker, plan-mode card | Vitest per preset; Full shows a warning and needs a second click | P7-B5 |
| P7-F3 | Frontend | Keyboard-first: configurable keymap, model/permission/effort pickers, jump to thread 1–9, composer queue/steer state; virtualized thread list and messages | Vitest keymap; perf test: 2,000 messages scroll without dropped frames budget | P7-B1 |
| P7-Q1 | QA | UI performance budget in CI: thread switch and 3 concurrent FakeEngine streams under a fixed frame/latency budget | Green on Windows CI; regression fails the job | P7-F3 |

### Phase 8 — Learning loop and reach (ROADMAP R3, R4)

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P8-B1 | Backend | Memory split: `user_profile` (≤1,500 chars) + `bot_memory` (≤2,500) pinned, archive in FTS5; `memory` and `session_search` bot tools | Unit: caps enforced, overflow asks the bot to consolidate; search returns top 5 | P2-B3 |
| P8-B2 | Backend | Background review after each run on the cheapest model: proposes memory/skill adds and patches; approval required by default | Integration with FakeEngine: proposal row created, nothing applied until approved | P8-B1 |
| P8-B3 | Backend | Skill store: `SKILL.md` folders, agentskills.io frontmatter + `origin/version/uses`, progressive loading, verify-before-keep replay | Unit: only name+description in context; a proposal that fails replay is dropped | P8-B2 |
| P8-B4 | Backend | Safety S1–S5 from ROADMAP R4 + curator (stale 14 d, archive 30 d) | **S1 test:** learned skill with `allowed-tools: [shell]` still triggers an approval card; tainted proposals always ask; seeded secret rejected; undo restores | P8-B3 |
| P8-B5 | Backend | `delegate` tool: up to 3 sub-runs in parallel, shared budget, structured result | Integration: 3 FakeEngine sub-runs, budget cap stops the 4th | P2-B2 |
| P8-B6 | Backend | Messaging gateway v1: Telegram bot (token in vault), routed to a room; WhatsApp after | Integration with a stubbed Telegram API; unknown chat ids rejected | P2-B2, P0-B5 |
| P8-B7 | Backend | Import from Claude Code: user-chosen folder of skills and CLAUDE.md into Majarra skills/memory, marked `origin: imported` (S1 stripping applies) | Unit on fixtures; `allowed-tools` stripped and logged | P8-B4 |
| P8-F1 | Frontend | "Learned" cards (Keep / Edit / Discard), skills and memory manager with version history and undo, prompt-diff approval | Vitest per card state; Arabic copy reviewed | P8-B2 |
| P8-F2 | Frontend | `/model` slash command, `todo` and `clarify` cards | Vitest | P3-F1 |
| P8-Q1 | QA | E2E learning loop: repeated task → skill proposed → approved → used next time with fewer steps; poisoning test: instruction planted in a fetched page never becomes an un-approved memory or skill | Green on Windows CI | P8-F1, P8-B4 |

### Phase 9 — Engine efficiency (ROADMAP R5; measure first)

Bundling rule: only MIT / Apache-2.0 / BSD (checked in R5). context-mode (ELv2) and Serena (GPL) are ideas only.

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P9-B1 | Backend | Token bench harness on top of the usage ledger: fixed task list (10 tasks, 5 in Arabic), runs a real CLI on a test account, writes per-run input / output / cache-read / cache-write tokens to CSV; per-technique on/off flags | Unit: CSV totals equal the `usage` events of recorded streams; P1-Q3 token audit green (no read under `~/.claude`) | P1-B5 |
| P9-Q1 | QA | **Baseline first.** Run P9-B1 on Claude and Codex; cross-check our totals against ccusage on a dev test machine only (never in CI, never shipped; that machine never runs the P1-Q3 token audit as evidence, so AC5 stays clean); write docs/trials/T9-baseline.md | Our ledger within ±5% of ccusage per run; baseline doc merged | P9-B1 |
| P9-B2 | Backend | Cache-stable injection: role prompt, pinned memory, tool allowlist and MCP config byte-stable per thread, volatile parts last; side tasks to subagents where the engine has them | Unit: injected prefix hash identical across 3 turns; bench shows cache-read share up vs baseline | P9-Q1 |
| P9-B3 | Backend | rtk output trimming as an opt-in hook (bundled with Apache NOTICE), off by default | Unit on fixtures: output trimmed; failing-test output keeps every error line and the exit code; Windows CI green | P9-Q1 |
| P9-B4 | Backend | Own tool-output store in our MCP server (context-mode idea, no code): big outputs go to FTS5, the model gets a short summary plus a `search_output` tool | Unit: 200 KB output → under 2 KB in context; search returns the exact error line | P9-Q1, P8-B1 |
| P9-B5 | Backend | Repo map tool via repomix `--compress` (MIT) for coding threads, on demand only | Unit: map of a fixture repo under the token budget; never injected unless the tool is called | P9-Q1 |
| P9-B6 | Backend | Spike: sqlite-vec + transformers.js in Electron main on Windows (extension load under `node:sqlite`, model size, cold start); if go, hybrid FTS5 + vector search for memory and skills | docs/trials/T9-vectors.md go/no-go; if go, unit: hybrid ranks an exact keyword hit first | P8-B1 |
| P9-Q3 | QA | **Arabic embedding quality** (Radar didn't check it): 100 labelled queries over a memory set (MSA, Gulf dialect, Arabic/English mixed, with and without diacritics, Arabic-Indic digits); compare FTS5 alone, multilingual-e5-small, bge-m3 | Recall@5 and MRR per method in the T9 doc; embeddings adopted only if they beat FTS5 by ≥10 points Recall@5 | P9-B6 |
| P9-B7 | Backend | Spike: Mem0 (Apache-2.0) vs Hindsight (MIT) vs our own (P8-B1 + P9-B6) on the P9-Q3 set, incl. installer size and Python sidecar cost | Spike doc with a pick; nothing bundled unless it beats our own | P9-Q3 |
| P9-B8 | Backend | Router rules for API-key / Ollama modes (claude-code-router ideas, MIT) folded into P3-B7; never reroutes subscription CLIs | Unit: routing table per task type; budget cap; subscription engines untouched | P3-B7, P9-Q1 |
| P9-F1 | Frontend | Usage panel: tokens and cache share per bot / thread / day, limit headroom, toggles for output trimming and repo map | Vitest per state; dark/light; no overflow at 360px; Arabic copy reviewed | P9-B1 |
| P9-Q2 | QA | Savings A/B: bench each technique on vs off; report saving per technique and keep a technique on only if success rate doesn't drop | T9 doc table; trimming never drops an error line or exit code (seeded check fails the job) | P9-Q1, P9-B2..B5 |

### Phase 10 — Cloud tier for bots (ROADMAP R6; v2, after v1 ships)

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P10-B1 | Backend | Cloud host: per-user isolated runtime (container or microVM) on a shared host, CPU/RAM limits, same `packages/core` as desktop | Integration: two users on one host cannot read each other's files or processes; runtime killed at its RAM limit, others unaffected | v1 shipped |
| P10-B2 | Backend | Desktop to cloud pairing: device key, encrypted channel; user-chosen API keys encrypted to their runtime only; vendor CLI tokens never leave the PC | Unit + integration: pairing, revoke, re-pair; audit shows no vendor token file read (AC5) | P10-B1 |
| P10-B3 | Backend | Billing: mada and cards via Moyasar, HyperPay or Tap (one shortlist with ROADMAP R6; pick after fee check), monthly plans, VAT invoice, webhook-driven state; failed payment pauses bots, data kept 30 days | Integration on the provider sandbox: pay, renew, fail, refund, cancel; invoice shows 15% VAT | P10-B1, P10-Q2 |
| P10-B4 | Backend | Provider gate in the cloud: ChatGPT-plan engines disabled in Cloud/Pro; Claude Code subscription behind a flag, off until Anthropic's written OK; API keys and Ollama-compatible endpoints allowed | Unit: gate table per tier; flag off by default; a ChatGPT-plan engine cannot start in a managed runtime | P10-B1 |
| P10-B5 | Backend | BYO VPS installer: one command sets up our runtime on a user's own Linux server and pairs it | Integration on a fresh VM: install, pair, run a scheduled bot, uninstall cleanly | P10-B2 |
| P10-F1 | Frontend | Plan picker, billing and pairing screens in Arabic; shows which engines each tier allows and why | Vitest per state; dark/light; no overflow at 360px; Arabic copy reviewed | P10-B3, P10-B4 |
| P10-Q1 | QA | Load test before any price is published: Claude Code and Codex sessions plus API-key bots on a 2 GB shared runtime vs a dedicated 4 GB; report RAM p50/p95, failures, users per host | T10 doc: users per host and cost per user; if p95 RAM per user is far above 2 GB, the 49 SAR tier is flagged | P10-B1 |
| P10-Q2 | QA | PDPL review checklist with outside counsel: hosting region, cross-border transfer, consent, retention, export and delete, breach notice; also confirms the payment fees and STC Cloud option | Signed checklist in docs/; every item has an owner and a fix task or a "not needed" note | v1 shipped |
| P10-Q3 | QA | E2E billing on the provider sandbox: subscribe, pay with mada test card, renew, fail, cancel, export and delete data | Green Playwright run; data gone after delete within the stated window | P10-B3, P10-F1 |

---

## Ready queue (pick in order, top first)

- **Architect:** P1.5-R1 (warm-process recovery ADR) now.
- **Backend:** (P1-B6b merged #41, P0-B8 merged #42; table rows above still need a status sync) P1.5-B2 (streaming, small, independent) → P1.5-B1 (history + warm process) → P1.5-B4 → P1.5-B5 → P1.5-B3, then P0-B5 → P0-B6 (done) → P1-B7 → P1-B5 (done) → P1.5-B6.
- **Frontend:** P1-F4c (in review, #36) → P1.5-F3 (language follows Windows) → P1-F2c (done) → P1.5-F1 → P1.5-F2; P1-F3 (ready: P1-B5 done).
- **QA:** P1-Q1 second half (#30, in review) → P1.5-Q1 after P1.5-B5/F1. P0-Q4 is unblocked (P0-B8 merged).
- **Reviewer:** each new PR; Windows CI green required.
- **After v1:** Phases 6–10 in docs/ROADMAP.md (connections, T3 Code ideas, Hermes-style learning loop, engine efficiency with measurement first, cloud tier after v1 ships); not before Phase 1 exits.
- **Parked:** T-B1 (Codex signed-in re-run), blocks only P3-B1.
