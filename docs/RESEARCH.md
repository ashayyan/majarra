# RESEARCH.md — Majarra (مجرة) technical & legal research

Status: v1, 2026-12-10. Every claim below is tied to a primary or dated source.
Where a source is weak or conflicting, it is marked **[VERIFY]** — do not build on it
until confirmed.

Scope: (1) can we legally drive the user's own provider subscriptions, (2) how we
get accurate usage/cost data for the dashboard, (3) Windows desktop automation,
(4) Arabic/RTL implementation constraints.

---

## 1. Provider sign-in: what is allowed

### 1.1 Anthropic / Claude Code — allowed, with conditions

Source: <https://code.claude.com/docs/en/legal-and-compliance> (checked 2026-12-10)

- Forbidden: a third-party product that offers "Claude.ai login" or routes requests
  through Free/Pro/Max/Ultra credentials on the user's behalf.
- Allowed: **an end user signing in to the unmodified Claude Code binary with their own
  subscription**, including on a hosted product, provided:
  - the platform accepts Anthropic's Commercial Terms,
  - each user authenticates with their own credentials, billed directly by Anthropic,
  - no resale or intermediation of the subscription.

Implication for Majarra:
- We must **invoke the official `claude` binary** (or official SDK) on the user's machine.
  We never capture, proxy, or replay Claude OAuth tokens into our own HTTP calls.
- UI copy must say "connect your installed Claude Code", never "Sign in with Claude".
- We must not bundle, fork, or re-skin Claude Code, and must not charge for access to it.
- Majarra's own paid features must be separable from "access to Claude".

### 1.2 OpenAI / Codex — narrow allowance

Source: <https://developers.openai.com/codex/auth> (checked 2026-12-10)

- ChatGPT sign-in is supported in "participating apps".
- Codex sign-in for **local / open-source apps is "never permitted for commercial or
  hosted services"**.

Implication: local-only, free/open-source Majarra desktop can offer Codex sign-in; any
hosted or paid Majarra offering must default to API keys. This is a product-surface
constraint, not just a settings toggle. **[VERIFY with counsel before launch.]**

Decision (2026-12-11, P3-B1 wiring): the desktop app drives the person's own installed Codex CLI
(`codex app-server`), which they sign in to themselves with `codex login`; Majarra never sees a
token (AC5). Bots may use it in chat. Routines may not (`allowUnattended: false`) until counsel
confirms scheduled runs fit the allowance. Any hosted runtime (P10) uses API keys only.

### 1.3 Google Gemini — the path changed in June 2026

Sources:
- <https://geminicli.com/docs/get-started/authentication>
- <https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli>
- <https://geminicli.com/docs/resources/quota-and-pricing>

- Since **2026-06-18**, Gemini CLI no longer serves free personal Google accounts,
  Google AI Pro, or AI Ultra, nor Code Assist for individuals. Those users were moved
  to **Antigravity CLI (`agy`)**.
- Gemini CLI still works with: paid Gemini API key, Vertex AI, Gemini Code Assist
  Standard/Enterprise license, Code Assist for GitHub.

Implication: our "Gemini via Google account" integration must target **Antigravity CLI**,
not `gemini`. `agy` has a free plan with a weekly credit quota, plus `/usage` and
`/credits` commands, and an SDK with its own Authentication and Observability docs
(<https://antigravity.google/docs/sdk/authentication>,
<https://antigravity.google/docs/sdk/observability>). Antigravity also reads workspace
skills from `.agents/skills/` — the same convention Majarra uses, so skill folders are
portable between us and Antigravity.

### 1.4 OpenCode — supported multi-provider shell

Source: <https://opencode.ai/docs/providers> (checked 2026-12-10)

- Supports "Sign in with ChatGPT" and Claude Agent via `claude auth login`
  (Claude Code 2.1.248+).

Implication: OpenCode is a legitimate fallback runtime for providers we do not
integrate natively, but the *same* Anthropic/OpenAI terms above still apply to what it
does on our behalf. It does not launder the constraints.

Terms row (D24, P3-B6, 2026-12-12). Sources: OpenCode's ACP page
(<https://opencode.ai/docs/acp>, read 2026-12-12) and its MIT licence
(<https://github.com/anomalyco/opencode/blob/dev/LICENSE>).

- ACP mode is documented by OpenCode itself: `opencode acp` "runs OpenCode as an Agent
  Client Protocol agent", over stdio with newline-delimited JSON-RPC, ACP protocol version
  1, no network port. Its own docs show editors (Zed) launching it this way, so a
  third-party client driving it is the intended use.
- Sign-in stays inside OpenCode: it "uses the provider credentials it already has"
  (`opencode auth login`), and its one ACP auth method collects no credentials.
- Usage: per-prompt tokens on the prompt response, and the session's running USD cost on
  `usage_update` (the usage spec is marked Preview/draft there).

Decision (2026-12-12): the `opencode` ACP agent is `termsChecked: true` and is the
`opencode` bot engine, offered only when `opencode` is found on PATH. Majarra never
installs it, never reads its auth or config files and never signs in for it.
`allowUnattended` stays **false**: OpenCode may be running on the person's ChatGPT or
Claude plan sign-in (1.1, 1.2), which Majarra cannot see, so routines refuse an OpenCode
bot or backup on a schedule. Re-check this row each release (P3-B10).

### 1.4b GitHub Copilot CLI — allowed for a signed-in person (terms row, D24/P3-B10)

Source: GitHub Docs, "Authenticating with the Copilot SDK"
(<https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate>, read
2026-12-11), and the GitHub changelog of 2026-10-27 on server-to-server authentication
(<https://github.blog/changelog/2026-10-27-github-copilot-supports-server-to-server-authentication>).

- Signed-in user method: "Users authenticate via GitHub OAuth device flow, and the SDK
  uses their stored credentials." Its listed use cases include "Desktop applications where
  users interact directly" and "Interactive apps where users sign in with GitHub".
- No restriction on third-party desktop apps driving the CLI is stated. Automation is
  described only with tokens set in environment variables, which Majarra never handles (AC5).

Decision (2026-12-11): the `github-copilot-cli` ACP agent is `termsChecked: true` and is
the `copilot` bot engine. The person installs the `copilot` CLI and signs in inside it;
Majarra starts the installed CLI with `--acp` and never downloads it or reads its tokens.
`allowUnattended` stays **false**: routines refuse a Copilot bot on a schedule (Run now
still works) until unattended use by a signed-in person is confirmed in writing. Re-check
this row each release (P3-B10).

### 1.4c Devin (Cognition) — allowed through its API with the person's own token (terms row, P3-B10)

Sources, read 2026-12-17: Devin API v3 reference
(<https://docs.devin.ai/api-reference/v3/sessions/post-organizations-sessions>, get session,
list session messages, send message, terminate session, `GET /v3/self`), "Personal access
tokens" (<https://docs.devin.ai/api-reference/personal-access-tokens>), the ACP endpoint page
(<https://docs.devin.ai/api-reference/acp>), the Devin CLI commands page
(<https://docs.devin.ai/cli/reference/commands>) and Cognition's Platform Terms of Service
(<https://cognition.com/legal/platform-terms-of-service>, last updated 2026-11-16).

- Personal access tokens (`cog_…`) are made by the person in Devin (Settings > Devin API >
  PATs) "for programmatic API access as yourself"; listed uses include "Personal scripts and
  tooling" and "Local development". "Anything you can do in the web app, you can do with your
  PAT, and nothing more." Cognition asks that PATs be kept in a secret manager, never in
  source code; Majarra keeps it only in the vault.
- API v1 (`apk_` keys) is deprecated; v3 is the current API. Sessions are created, messaged,
  read and terminated under `/v3/organizations/{org_id}/sessions`; `GET /v3/self` gives the
  token's organization. A session reports `acus_consumed` (Devin's billing unit) and a status.
- The terms have no clause against using the service through a customer's own integration;
  integrations are the customer's responsibility (2.8), and fees are charged to the customer's
  plan (5.2). Nothing is stated about third-party desktop apps.
- Other surfaces: a WebSocket ACP endpoint (`wss://api.devin.ai/acp/live`, "unstable and may
  change at any time"), and the Devin CLI's `devin acp` (stdio ACP, runs locally, the CLI's own
  sign-in). The REST API is the stable, documented way to run cloud Devin sessions.

Decision (2026-12-17): `devin` is a bot engine (`engines/devin/devin-engine.ts`) on the REST
API v3 with the person's own PAT, pasted from the clipboard into the vault. Devin runs on
Cognition's servers and bills the person's Devin plan in ACUs, which the app reports per turn and
never turns into dollars. Devin gets none of Majarra's tools; its messages are outside text.
`allowUnattended` stays **false**: a routine would start sessions billed in ACUs with nobody
there. The Devin CLI over ACP (`devin acp`) stays unchecked in `acp/agents.ts` until a terms row
covers the CLI's own sign-in. Re-check this row each release (P3-B10).

### 1.4d Google Antigravity, Grok Build and Cursor — the person's own plans over ACP, chat only (terms row, 2026-12-19)

Owner, 2026-12-19: "sign in to use your own subscription, not an API pay-as-you-go". Sources read
2026-12-19 (vendor pages directly where the fetch worked, else search results; re-read before release):

- **Google Antigravity** (`agy`): Google's ACP page (<https://antigravity.google/docs/cli/acp>)
  documents `agy acp` for "JetBrains IDEs, Android Studio, Zed, and other ACP clients"; `agy acp`
  reuses the cached Google sign-in. The install page
  (<https://antigravity.google/docs/cli/installation>) documents `agy login` (browser sign-in)
  and `agy login --status` (exits 0 when signed in, 1 when not). Research A.2 (InfoWorld
  2026-12-02; Google forum staff, unverified as current): wrapping the unmodified harness over ACP
  is allowed; third-party ACP clients get **Gemini models only**; no unattended background
  automation; no reuse of OAuth tokens outside the runtime.
- **Grok Build** (`grok`): xAI's overview (<https://docs.x.ai/build/overview>, now served from
  docs.grok.com) says it can be used "through the Agent Client Protocol (ACP) in other apps" and
  signs in with an xAI account or an API key; the CLI reference documents `grok login`
  (`--device-auth` for remote machines) and `grok agent stdio` (ACP). No status command and no
  clause on third-party unattended use were found.
- **Cursor** (`cursor-agent`): Cursor documents `agent acp` for ACP editors
  (<https://cursor.com/docs/cli/acp>); staff say ACP use is "billed the same way as normal Cursor
  usage"; team admins can block the CLI. Cursor's forum
  (<https://forum.cursor.com/t/cli-agent-binary-name-collision-with-grok-cli-login-goes-to-wrong-oauth-provider/166249>)
  recommends `cursor-agent login` because Grok Build also installs an `agent` command. The
  authentication reference page redirected away during this check, so `cursor-agent status`
  exit codes are unverified.

Decision (2026-12-19): the `antigravity`, `grok-build` and `cursor` ACP agents are
`termsChecked: true` and are the `antigravity`, `grok` and `cursor` bot engines, each with its
account kind (`google_plan`, `grok_plan`, `cursor_plan`). Majarra starts only the installed CLI,
signs in only through the CLI's own login (or the agent's own advertised ACP auth method), and
checks sign-in by asking the CLI (`agy login --status`, else ACP `session/new`), never by reading
its files. `allowUnattended` stays **false** for all three (Antigravity by Google's own rule; Grok
Build and Cursor until unattended use is confirmed in writing), and Antigravity keeps
`allowedModels: ['gemini-*']`. Re-check this row each release (P3-B10).

### 1.5 Integration matrix (v1 decision)

| Provider | What we drive | Auth owner | Legal risk |
|---|---|---|---|
| Anthropic | official `claude` CLI | user, in CLI | Low if rules in 1.1 followed |
| OpenAI | official Codex `codex` CLI | user, in CLI | Medium; local-only + FOSS only |
| Google | official `agy` (Antigravity CLI) | user, in CLI | Low–Medium; consumer quota moved here |
| DeepSeek / MiniMax / others | API key (user's own) | user key in OS keychain | Low |
| OpenCode | `opencode` CLI over ACP (`opencode acp`), only when installed | user, in CLI | inherits 1.1/1.2; chat only, no routines (1.4) |
| GitHub | official `copilot` CLI over ACP (`--acp`) | user, in CLI | Low for chat (1.4b); no routines yet |
| Google (plan) | official `agy` over ACP (`agy acp`) | user, in CLI (`agy login`) | Chat only, Gemini models only (1.4d) |
| xAI (plan) | official `grok` over ACP (`grok agent stdio`) | user, in CLI (`grok login`) | Chat only (1.4d) |
| Cursor (plan) | official `cursor-agent` over ACP (`cursor-agent acp`) | user, in CLI (`cursor-agent login`) | Gray; chat only; team admins may block (1.4d) |

Rule that keeps us safe: **Majarra orchestrates official binaries; it never becomes the
credential holder for subscription auth.** Keys (API-key providers) live in the OS
keychain, never in our logs or telemetry.

### 1.6 Brave Search API: web research on the person's own key (decision, 2026-12-24)

Read: Brave's own client, `@brave/brave-search-mcp-server` 2.2.0 on npm (its request and parameter
code). Not read: `api-dashboard.search.brave.com` (terms, prices and storage), which the build
machine could not open.

- One request: `GET https://api.search.brave.com/res/v1/web/search`, key in `X-Subscription-Token`.
  `q` takes at most 400 characters and 50 words, `freshness` takes `pd`, `pw`, `pm` or `py`.
- Decision: one provider, on a key the person makes and pays for. Majarra keeps the key in the vault
  and sends it to that address only. No scraping of search pages when there is no key.
- Decision: **search results are never stored.** Only pages the bot then opened are noted (address,
  title, time), which is not Brave's data. So the open question about storage does not touch us.
- **[VERIFY]** before release: Brave's terms and price page, for the words beside the key field. Other
  sites name 5 dollars for 1,000 requests and disagree on the free part.

### 1.7 Installing the vendors' tools (decision, 2026-12-24)

- Decision: Majarra may start **the vendor's own installer** after the person has read the exact line
  and pressed Install. It runs in a terminal window they can see.
- Unchanged: Majarra never downloads a CLI itself, never signs in for the person, and never reads
  their tokens. Installing a tool changes no terms row and turns no engine on.
- Lines are fixed in `packages/core/src/engines/install-commands.ts`. A window sends the tool and the
  line it showed; main starts it only when both match the table.

| Tool | Line | Read on 2026-12-24 at |
|---|---|---|
| Claude Code | `irm https://claude.ai/install.ps1 \| iex` | <https://code.claude.com/docs/en/setup> |
| Codex | `npm install -g @openai/codex` | README of <https://github.com/openai/codex> |
| Copilot | `winget install GitHub.Copilot` | README of <https://github.com/github/copilot-cli> |
| Antigravity | `irm https://antigravity.google/cli/install.ps1 \| iex` | README of <https://github.com/google-antigravity/antigravity-cli> |
| Grok Build | `irm https://x.ai/cli/install.ps1 \| iex` | README of <https://github.com/xai-org/grok-build> |
| Cursor | page link only | cursor.com could not be opened from the build machine **[VERIFY]** |
| OpenCode, Devin | page link only | not offered |

None of these lines was run on Windows yet.

---

## 2. Usage & cost data for the stats dashboard

This is the differentiator versus dusk/Manus-style clones: numbers they cannot show.

### 2.1 Claude Code — first-party OpenTelemetry

Source: <https://code.claude.com/docs/en/monitoring-usage> (checked 2026-12-10)

- Enable with `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_METRICS_EXPORTER=otlp`,
  `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<port>` (we run a local collector).
- Metrics include token counters (`input_tokens`, `output_tokens`,
  `cache_read_tokens`, `cache_creation_tokens` on `claude_code.llm_request` spans) and
  cost counters, per model, per session.
- Spans carry `model`, `duration_ms`, `request_id`, `stop_reason`, success/error class —
  enough for a real per-turn ledger.
- Content is redacted by default; we must **not** enable `OTEL_LOG_USER_PROMPTS` /
  `OTEL_LOG_RAW_API_BODIES` in production (privacy + volume).

Plan: ship a tiny in-app OTLP/HTTP receiver on loopback, ingest into SQLite, render
charts (tokens, cost, cache-hit %, latency, failures by provider/model). No traffic
interception, no MITM.

### 2.2 Antigravity — quotas by command/SDK

- `agy` exposes `/usage` and `/credits` (CLI) and an SDK observability surface
  (<https://antigravity.google/docs/sdk/observability>). Parse these rather than guess.

### 2.3 Codex — **[VERIFY]**

OpenAI publishes usage on the account dashboard and Codex reports session usage in-app;
we have **not** confirmed a stable local telemetry stream for the Codex CLI. Until we
do: read `~/.codex/` session logs if present, otherwise mark Codex cost as "estimated"
in the UI. Do not present estimates as exact.

### 2.4 API-key providers

Per-request metering is ours (we hold the key), so exact token counts and list-price
cost are computable locally. Anthropic/OpenAI/Google usage admin APIs can reconcile
monthly totals if the user supplies an admin key — optional, off by default.

---

## 3. Windows desktop automation

Source: <https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/ui-automation>
(checked 2026-12-10)

- Microsoft ships `winapp ui`, a CLI over **Windows UI Automation (UIA)**.
- Coverage: WPF, WinForms, Win32, WinUI3 good; **Electron marked partial** (Chromium
  accessibility tree must be enabled in the target app).
- Strategy:
  1. UIA as the universal driver (`winapp ui` or UIA COM directly).
  2. For our own windows and any Chromium target that exposes it, use CDP/Playwright
     as an optional high-fidelity channel.
  3. For apps with no accessibility tree, screenshot + vision fallback, last resort,
     always behind an explicit approval and clearly slower/costlier.
- Hard requirements: visible kill switch (global hotkey), per-app allow/deny lists,
  session-scoped approvals, and an audit log of every action with target window/title.
- No Docker/WSL VM in v1: run as a normal signed desktop app; sandboxing is policy +
  process containment, not virtualization. **[VERIFY]** for enterprise ask later.

---

## 4. Arabic / RTL implementation

Sources:
- W3C Arabic Script Gap Analysis: <https://www.w3.org/TR/alreq-gap/> (2026-09-08)
- W3C CSS Logical Properties L1: <https://w3.org/TR/css-logical-1>

Key facts that change how we write CSS:
- Arabic is RTL; numbers are LTR even in RTL text — bidirectional isolation is mandatory.
- Use **logical properties** (`margin-inline-start`, `padding-inline-end`,
  `border-inline-start`, `text-align: start`) everywhere; physical left/right is a bug.
- `:dir()` is now interoperable across Gecko/Blink/WebKit (gap #256 marked FIXED), so
  `:dir(rtl)` is safe for RTL-specific tweaks; `:root[dir=rtl]` remains a fine fallback.
- Logical **shorthands** (`margin-inline`, `border-radius` logical variants, `float`)
  are still uneven — avoid shorthands for direction-sensitive spacing.
- Justification must not add gaps inside Arabic words (cursive script); do not use
  `letter-spacing` on Arabic text, and avoid `text-align: justify` unless the engine
  does tatweel/kashida properly.
- Fonts: ship a bundled Arabic-capable family (candidates: IBM Plex Sans Arabic,
  Noto Kufi Arabic, Tajawal) with a Latin companion so mixed AR/EN lines keep metrics.
- Numerals: Arabic-Indic vs Western digits is a user setting; default Western in Gulf
  B2B contexts, and never mix within one numeric run.
- Mixed-direction strings (file paths, URLs, code) need `<bdi>` / `dir="auto"` wrappers.

Design tokens must therefore be written direction-neutral from day one; retrofitting
RTL into an LTR app is the #1 avoidable cost in this project.

---

## 5. Open questions / verification backlog

1. Codex CLI local telemetry: does a stable usage stream exist? (blocks exact Codex cost)
2. OpenAI "commercial or hosted" boundary for a free desktop app with paid add-ons —
   counsel review before monetization.
3. Antigravity CLI quota semantics (weekly credits) and whether programmatic invocation
   is permitted for third-party orchestration — read `agy` terms, not just docs.
4. `winapp ui` licensing/redistribution and whether UIA COM directly is simpler than
   shelling out to the CLI.
5. Electron accessibility: exact flags needed per target app; test against 3 real apps.
