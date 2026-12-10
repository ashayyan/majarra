# PLAN.md — Majarra (مجرة) v1 build plan

Owner: Ahmad Hayyan. Authors: Architect (v1 spec) + dusk (research corrections, 2026-12-10).
Companion doc: [`RESEARCH.md`](./RESEARCH.md) — every correction below cites it.
This plan supersedes the uncorrected v1 spec where they conflict; conflicts are listed
in §9 so nothing is lost silently.

---

## 1. What we are building

An Arabic-first desktop agent for Windows that runs the user's **own** AI subscriptions
through their **official** CLIs, wraps them in a bot/team/rooms workspace, meters every
token and dirham, and controls the user's PC safely on request.

One line: *"مجرة — فريق وكلاء عربي على سطح مكتبك، بحسابك أنت."*

Not a dusk/Manus clone: no hosted login, no resold credits, no hidden proxy.

### Differentiators (ordered by moat)
1. **Exact usage ledger** — tokens, cost, cache-hit rate, failures per provider, from
   first-party telemetry (Claude Code OTel). Nobody in this category shows real numbers.
2. **Arabic-first, not translated** — RTL-native layout, Gulf/formal tone per bot,
   logical-property CSS, Arabic typography.
3. **Own-account economics** — user pays providers directly; Majarra sells the workspace,
   not tokens. Structurally cheaper and legally cleaner than credit-resale clones.
4. **Safety by default** — kill switch, per-app allow lists, audited actions.

---

## 2. Target user & scope

- Primary: Gulf/MENA knowledge workers and small teams who already pay for Claude/ChatGPT/
  Gemini and want an Arabic workspace that uses those plans.
- v1: Windows 10/11 desktop, single user per machine, Arabic + English UI.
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
  `%APPDATA%/Majarra`. Models of record: `thread`, `message`, `bot`, `room`, `run`,
  `usage_event`, `approval`, `audit_entry`.
- **Secrets:** Windows Credential Manager via `keytar`-class binding; API keys only.
  Subscription tokens stay inside provider CLIs — we never read them.
- **Telemetry in:** loopback OTLP/HTTP collector (`127.0.0.1`, random port, per-run token)
  feeding `usage_event`. Telemetry out: **none** by default.
- **Automation:** UIA driver (`winapp ui` / UIA COM) + optional CDP channel; screenshot
  vision fallback. All actions pass the approval gate.
- **Scheduler:** in-app cron/interval engine with wake-lock and missed-run catch-up.

---

## 4. Provider integration (corrected)

| Provider | Binary | Auth | Notes |
|---|---|---|---|
| Anthropic | `claude` | user signs in inside CLI | unmodified binary; Commercial Terms; no resale — RESEARCH §1.1 |
| OpenAI | `codex` | user signs in inside CLI | **local-only / FOSS only**; commercial surface must use API keys — §1.2 **[VERIFY]** |
| Google | `agy` (Antigravity CLI) | user signs in inside CLI | Gemini CLI is dead for consumer accounts since 2026-06-18 — §1.3 |
| DeepSeek, MiniMax, others | — | user API key | keychain only |
| OpenCode | `opencode` | user | fallback runtime; inherits §1.1/1.2 |

Correction vs v1 spec: **`gemini` → `agy`**, and Gemini's "free Google account" path is
removed from the plan (moved to Antigravity, weekly quota).

Discovery step at onboarding: detect installed CLIs, show version + signed-in state,
deep-link to each vendor's official login. Majarra never shows a password field.

---

## 5. Arabic/RTL design system (build rules)

- `dir="rtl"` at document root; all spacing/borders via logical properties; no
  `left`/`right` except for genuinely physical things (drop shadows, icons in LTR runs).
- Bundle IBM Plex Sans Arabic + Latin companion (final pick after trial 3); numerals
  Western by default, toggleable.
- No `letter-spacing` on Arabic; no gap-y justification; `<bdi>` for paths/URLs/code.
- Bot persona tone: formal Gulf Arabic default, per-bot override (فصحى / خليجي / مختصر).
- Every UI string goes through `ar.json` from day one — no inline literals.

---

## 6. Phases (Superpowers: one phase = one plan = TDD, verification before completion)

### Phase 0 — Foundations (2–3 days)
Repo scaffold, Electron+React+TS build, CI, SQLite migrations, secret store, RTL shell
with one screen, OTLP collector skeleton. Exit: app runs, RTL verified, CI green.

### Phase 1 — One provider, end to end (1 week)
Claude Code adapter (spawn, stream, cancel), thread model, markdown+code rendering in
RTL, OTel ingest → ledger, usage screen v1. Exit: real conversation + accurate cost.

### Phase 2 — Bots, teams, rooms (1 week)
Bot definitions (name, avatar, tone, model, tools, permissions), rooms with multiple
bots, @mentions, routing (cheapest capable model first), per-bot usage split.
Exit: a 3-bot team answers a user task with a visible cost breakdown.

### Phase 3 — More providers + routing (1 week)
Codex, `agy`, API-key providers; health checks; fallback chains; model picker that shows
real per-run cost. Exit: switching provider on one thread preserves context.

### Phase 4 — Computer control (1.5 weeks)
UIA driver, approval gate, per-app allow list, kill switch, audit log, screenshot
fallback. Exit: "open Excel and fill this table" works with every step approved.

### Phase 5 — Scheduler, dashboard polish, packaging (1 week)
Routines (daily briefs, watch tasks), dashboard (tokens/cost/cache/failures over time),
installer (signed), auto-update, first-run onboarding in Arabic. Exit: signed installer
on a clean Windows VM.

Total: ~6–7 weeks solo, one provider path proven before breadth.

---

## 7. Acceptance criteria (v1)

1. Fresh Windows 11 install → Arabic onboarding → first real Claude reply in < 10 min.
2. Every model call produces a `usage_event` row with provider, model, tokens, cost.
3. Dashboard totals match provider-side usage within ±2% for Claude Code.
4. Kill switch stops any automation within 1 s, always reachable (global hotkey).
5. No subscription token is ever read, stored, or logged by Majarra (auditable).
6. All UI strings externalized; full Arabic + English; no clipped RTL text at 125–200% DPI.
7. Mixed AR/EN/URL/code rendering correct (bidi test suite passes).
8. Provider failure (expired login, quota) surfaces an actionable Arabic message, never a stack trace.
9. Room with 3 bots produces a routed answer with per-bot cost shown.
10. Scheduler runs a daily task unattended and reports via in-app notification.
11. Uninstall leaves no credentials behind (Credential Manager entry removed).

---

## 8. Risk trials (timeboxed, one day each, before Phase 1 commitment)

- **T1 — Provider terms in practice:** fresh machine, install each CLI, sign in with a
  personal account, confirm Majarra can drive it without touching tokens. Kill criterion:
  any provider requires our app to hold subscription credentials.
- **T2 — Windows control:** UIA against Excel + one Electron app + one legacy Win32 app.
  Kill criterion: < 70% success on the three target flows.
- **T3 — Arabic/RTL + fonts:** real screens at 100/150/200% DPI with long Gulf strings.
  Kill criterion: any layout requiring CSS rewrite.
- **T4 — Windows CI/test rig:** build + run tests on GitHub Actions Windows runner.
  Kill criterion: no reliable CI within one day.

---

## 9. Deltas from the v1 spec (explicit)

| # | v1 spec said | Now | Why |
|---|---|---|---|
| 1 | Gemini via Google account | Antigravity CLI `agy` | Google ended consumer Gemini CLI access 2026-06-18 (RESEARCH §1.3) |
| 2 | "OAuth sign-in per provider" | user signs in inside official CLI only | Anthropic forbids third-party credential handling (§1.1) |
| 3 | Usage dashboard = estimated | first-party OTel ledger for Claude; exact for API keys; estimated+labelled for Codex | (§2) |
| 4 | Generic "Windows automation" | UIA primary, CDP optional, vision last resort | Electron partial coverage (§3) |
| 5 | iPhone app in v1 | paired web app in v1.1 | no $100 cert; test on own device first |

---

## 10. Immediate next actions

1. Execute T1–T4 (owner: dusk + QA), record go/no-go in `docs/TRIALS.md`.
2. Scaffold Phase 0 repo layout under `app/` (Electron) and `docs/`.
3. Counsel review of RESEARCH §1.2 (OpenAI commercial boundary) before any pricing page.
4. Keep this plan and RESEARCH.md in sync; any provider change updates both.
