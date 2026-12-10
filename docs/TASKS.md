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

## Phase 0 — Foundations

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P0-B1 | Backend | pnpm workspace skeleton per Appendix A: `packages/core`, `packages/shared`, `packages/uia`, `apps/desktop/main`, TS strict, Vitest, ESLint | `pnpm -r test` and `pnpm -r lint` pass with one placeholder test per package | – |
| P0-Q1 | QA | CI workflow on `windows-latest` from T4: install, lint, unit tests, build, NSIS package, Playwright smoke | Workflow green on main; Electron prefetched; exe located by search | P0-B1 |
| P0-B2 | Backend | `packages/shared`: IPC channel allowlist + zod schemas (v0: `app.ping`, `thread.*` stubs) | Unit: invalid payload rejected, unknown channel rejected | P0-B1 |
| P0-B3 | Backend | Electron main: contextIsolation, sandbox, no nodeIntegration, strict CSP, preload exposes only typed IPC | Unit on preload surface; Playwright: `window.require` undefined | P0-B2 |
| P0-B4 | Backend | SQLite (WAL) + migration runner + all §3 tables (`bot` … `audit_entry`) | Migration up from empty DB creates every table; re-run is a no-op | P0-B1 |
| P0-B5 | Backend | Secret store on `safeStorage`: put/get/delete by label, values never cross IPC | Unit: round-trip; IPC schema has no field that can carry a value | P0-B3 |
| P0-B6 | Backend | OTLP/HTTP receiver skeleton on 127.0.0.1, random port, per-run token | Unit: request without token 401; valid metric lands in `usage_event` | P0-B4 |
| P0-F1 | Frontend | Renderer shell: React + Vite, `dir="rtl"`, BRAND.md fonts bundled locally, theme tokens light/dark | Vitest render; Playwright: root `dir=rtl`, fonts loaded, no horizontal scroll at 360px | P0-B3 |
| P0-F2 | Frontend | i18n: all strings via `ar.json`/`en.json`, lint rule bans inline literals and physical utilities (`ml-`, `mr-`, `left-`, `right-`) | Lint fails on a seeded bad file; passes on the shell | P0-F1 |
| P0-Q2 | QA | Playwright Electron harness + RTL visual snapshot baseline (dark/light, 1280 and 360) | Snapshots committed; suite green in CI | P0-F1, P0-Q1 |

Exit (Reviewer checks): app runs from the installer, RTL verified, CI green.

---

## Phase 1 — One provider end to end (Claude Code)

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P1-B1 | Backend | Engine adapter interface + `FakeEngine` + shared contract test suite (recorded streams) | Contract suite passes against FakeEngine | P0-B1 |
| P1-B2 | Backend | Claude adapter: spawn `claude -p --output-format stream-json --verbose --strict-mcp-config --mcp-config <ours> --tools … --setting-sources …`, stream, cancel via abortSignal | Contract suite on recorded Claude streams; cancel kills child within 1 s | P1-B1 |
| P1-B3 | Backend | `detect()` for Claude: installed, version, signed-in; never reads token files | Unit with fake PATH; audit test greps code for token paths | P1-B2 |
| P1-B4 | Backend | Thread/run model + orchestrator: user message → run → streamed message rows | Integration with FakeEngine: message, run, usage rows written | P1-B1, P0-B4 |
| P1-B5 | Backend | Usage ledger: stream-json `result` usage + OTel cost into `usage_event`/`usage_daily` | AC3: ledger tokens equal recorded `result` usage exactly | P1-B4, P0-B6 |
| P1-B6 | Backend | Localhost MCP tool bridge + PolicyEngine v0 as Claude's permission prompt handler; `tool_run` + `approval` rows | Integration: recorded shell tool call → pending approval; Deny → tool not run | P1-B2 |
| P1-B7 | Backend | Kill switch: global hotkey + IPC; aborts all runs and child processes | AC4: all children gone within 1 s | P1-B2 |
| P1-F1 | Frontend | Chat thread view: streaming text, markdown, code blocks `dir="ltr"`, bidi-safe paths/URLs | Vitest + Playwright with FakeEngine; bidi fixture renders correctly (AC7) | P0-F2, P1-B4 |
| P1-F2 | Frontend | Approval card (Arabic): approve / deny, shows tool, command and risk class | Playwright: Deny blocks, Approve runs (FakeEngine) | P1-B6 |
| P1-F3 | Frontend | Usage screen v1: tokens and cost per run and per day; numbers per BRAND.md (Jersey 10 at 24px+, Plex tabular below) | Vitest on formatting; snapshot dark/light | P1-B5 |
| P1-F4 | Frontend | Engine connect screen: detected Claude state, deep link to vendor login, never a password field | Playwright with stubbed detect states | P1-B3 |
| P1-Q1 | QA | E2E: Arabic prompt → streamed reply → usage row; shell call → approval card → Deny blocks | Green on Windows CI with FakeEngine; manual note with real Claude on Ahmad's PC | P1-F1, P1-F2 |

Exit: real conversation with accurate cost; Deny blocks a Claude shell command.

---

## Phase 2 — Bots, teams, rooms, memory

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P2-B1 | Backend | Bot CRUD (name, planet avatar, role prompt, engine, model, approval_level, budget_daily, tone), limit 8 | Unit: 9th bot rejected; zod validation | P1-B4 |
| P2-B2 | Backend | Rooms + members + @mention routing; untagged → room lead | AC14 integration with 2 FakeEngine bots | P2-B1 |
| P2-B3 | Backend | Memory store (FTS5, scope user/bot, supersede) + retrieval top 5 | Unit: supersede hides old fact; query returns top 5 | P0-B4 |
| P2-B4 | Backend | Context budgeter: token cap, running summary by cheapest model | Unit: over-cap history summarized; prompt under cap | P2-B3 |
| P2-B5 | Backend | Per-bot daily budget: stop at cap with Arabic message | AC16 integration | P1-B5, P2-B1 |
| P2-B6 | Backend | Starter team on first run: General, Researcher, Computer operator | Integration: fresh DB → 3 bots + 1 room | P2-B1 |
| P2-F1 | Frontend | Galaxy home: user as Sun, bots as pixel planets with stepped orbit, thinking pulse, comet hand-off; reduced-motion off | Playwright: reduced-motion → no animation; snapshot | P2-B1 |
| P2-F2 | Frontend | Bot editor + room view with @mention autocomplete (Arabic names) | Playwright: create bot, mention routes (FakeEngine) | P2-B2 |
| P2-F3 | Frontend | Memory panel: view, edit, forget | Playwright CRUD | P2-B3 |
| P2-Q1 | QA | E2E AC9 + AC14 + AC16 | Green on Windows CI | P2-F2 |

Exit: a 3-bot team answers a task with a visible per-bot cost breakdown.

---

## Phase 3 — More providers and routing

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P3-B1 | Backend | Codex adapter via `codex app-server --stdio`, approvals mapped to PolicyEngine | Contract suite on recorded app-server streams | P1-B1, T-B1 |
| P3-B2 | Backend | Gemini API-key adapter | Contract suite; exact tokens + list-price cost | P1-B1 |
| P3-B3 | Backend | Anthropic API adapter with prompt caching | Contract suite; cache-hit tokens recorded | P1-B1 |
| P3-B4 | Backend | OpenAI-compatible adapter (base URL per provider) | Contract suite against recorded OpenAI and DeepSeek streams | P1-B1 |
| P3-B5 | Backend | Ollama adapter | Contract suite; AC13 with recorded stream | P1-B1 |
| P3-B6 | Backend | OpenCode fallback runtime | Contract suite | P1-B1 |
| P3-B7 | Backend | Health checks, fallback chains, light/heavy router per bot | Unit: failing engine falls back; pinned model respected | P3-B1..B5 |
| P3-F1 | Frontend | Model picker with real per-run cost; connect screens for each engine (API key entry via main only) | Playwright; key never appears in renderer state | P3-B7 |
| P3-Q1 | QA | E2E: switch provider mid-thread keeps context; AC8 Arabic error on expired login | Green on Windows CI | P3-F1 |

Exit: switching provider on one thread preserves context.

---

## Phase 4 — Computer control

| ID | Owner | Task | Test that proves it | Needs |
|---|---|---|---|---|
| P4-B1 | Backend | `packages/uia` driver: FlaUI UIA3 (or windows-rs) → Win32 messages → SendInput, chosen per target | Unit with recorded trees; CI Notepad Arabic round-trip | T-B2 |
| P4-B2 | Backend | Risk classes + per-app allow list + untrusted-content forcing "ask" | Unit: risky call after web read forced to ask | P1-B6 |
| P4-B3 | Backend | Audit log append-only, secrets redacted | Unit: seeded secret never in log | P0-B4 |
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
| P5-F2 | Frontend | Arabic first-run onboarding (primary flow steps 1 to 3) | Playwright fresh profile | P2-B6, P1-F4 |
| P5-Q1 | QA | NSIS per-user installer job, productName and install folder set deliberately; clean VM install as non-admin | AC12 + AC1 recorded | P5-B3 |
| P5-R1 | Reviewer | Release gate: AC1 to AC17, secret audit (AC5, AC17), coverage ≥ 80% | Signed release checklist | all |

Exit: installer on a clean Windows VM; unsigned with SmartScreen note until Ahmad approves a code-signing certificate.

---

## Start now (no blockers)
- Backend: P0-B1, then P0-B2 → P0-B6; T-B2 done, T-B1 parked.
- Frontend: P0-F1 once P0-B3 lands (can prototype the shell on a branch meanwhile).
- QA: P0-Q1 as soon as P0-B1 merges; T-Q1 done.
- Reviewer: T-R1 done; gates every PR.
