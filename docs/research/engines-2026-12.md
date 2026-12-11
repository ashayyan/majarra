# Engines, competitors' strengths and "0→100%" job completion: research for the roadmap

Date: 2026-12-11. Author: research agent, for the Architect. Status: input to a roadmap update; nothing here is decided.

**Method and limits.**
- **Primary data:**
  - ACP Registry, cloned at commit `a2712af` on 2026-12-11 (`github.com/agentclientprotocol/registry`). It gives every listed agent's id, version, licence, launch command and platform binaries.
  - ACP spec repo, cloned at `2950098` on 2026-12-11.
  - Codex app-server protocol source (`openai/codex`, `codex-rs/app-server-protocol`).
  - READMEs fetched raw from GitHub for `claude-agent-acp`, Gemini CLI, Copilot CLI, goose, Qwen Code, Crush and Aider.
- **Search snippets only:** WebFetch could not resolve the vendor doc hosts from this sandbox (`antigravity.google`, `docs.github.com`, `docs.devin.ai`, `cdn.agentclientprotocol.com`). Facts from those sites were seen only as search-engine summaries. They are linked, but a human should re-read the live page before we rely on them.
- **Labels:** **(unverified)** means a single secondary source, conflicting sources, or my inference.
- **Prior work:** this builds on [`COMPETITORS.md`](../COMPETITORS.md), [`competitors/t3code.md`](competitors/t3code.md), [`competitors/hermes.md`](competitors/hermes.md) and [`competitors/speed.md`](competitors/speed.md), and does not repeat them.

---

## 0. Headlines

1. **ACP has won the long tail.** The registry lists **51 agents** today, including official ones from GitHub, Google (Gemini CLI and Antigravity), xAI (Grok Build), Cursor, Cognition (Devin), JetBrains (Junie), AWS (Kiro), Mistral (Vibe), Moonshot (Kimi), Alibaba (Qwen), Meta (Muse Code), Block (goose), Cline, Factory, OpenCode and Snowflake. Claude Code and Codex are listed through official adapters.
   - One well-built ACP client in Majarra covers more than 15 of the engines the owner asked for. This confirms D24 and P3-B8.
2. **Claude Code is the biggest terms risk, and it is our core engine.** Anthropic's Claude Code legal page says third parties may not "offer Claude.ai login into their own applications, or … route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users".
   - Majarra never touches credentials. It spawns the user's own `claude` that the user signed into. Whether that counts as "on behalf of their users" is not settled in writing.
   - T3 Code does the same and ships to 500k users. **Recommendation:** ask Anthropic for written confirmation before the open-source release (P5-B5), and keep the API-key path first-class.
3. **"Integrity" is almost certainly Google Antigravity.** Gemini CLI stopped serving free, Google AI Pro and Ultra accounts on **2026-06-18**. Those users now use **Antigravity CLI (`agy`)**, and Gemini CLI is API-key and Cloud only.
   - `agy acp` is official and listed in the registry with Windows x64 and arm64 builds.
   - Google's revised terms (reported 2026-12-02) **allow wrapping the unmodified harness in a third-party UI over ACP**. They ban token reuse, quota pooling and using it as a raw model proxy.
   - Google forum staff replies say third-party ACP clients get **Gemini models only** and **no unattended background automation**. For Majarra that means: allowed in chat, not in Routines, on a consumer plan.
4. **"Divine from OneSurf" is Devin, from Cognition, which owns Windsurf.** Windsurf was renamed **Devin Desktop** on 2026-06-02.
   - **Devin CLI** is a local agent with an official `devin acp` command, in the registry with Windows builds. Auth is `devin auth login` or `WINDSURF_API_KEY`.
   - Cloud Devin also has a REST API (v3 sessions, service-user keys).
5. **GitHub Copilot CLI is the cleanest new engine.** It has official ACP (`copilot --acp --stdio`), native Windows support (WinGet, PowerShell 6+), and an official SDK whose documented model is "requests are made on behalf of each authenticated user, using their Copilot subscription".
6. **Codex should stay native (app-server), not ACP.** The app-server exposes `thread/tokenUsage/updated`, `account/rateLimits/*`, `turn/steer`, `thread/goal/*`, `thread/compact/start` and `thread/fork`. The ACP adapter (`codex-acp`) flattens most of that away.
7. **The ACP spec now carries cost.** A stable `usage_update` session update has `used` (tokens in context), `size` (window) and an optional `cost` (cumulative). Per-turn token usage is still a Draft RFD. **Exact per-message cost over ACP depends on each agent**, so the ledger needs a "reported / estimated / unknown" status per engine, as Hermes does.

---

## Part A: Engines

### A.1 What ACP gives us (from the spec repo)

- **Transport:** JSON-RPC 2.0 over the agent's stdio, launched as a subprocess. Some agents also offer TCP; Copilot uses `--port`.
- **v1 methods:**
  - Setup: `initialize` and `authenticate`.
  - Sessions: `session/new`, `session/load` and `session/resume` (resume after restart, if the agent supports it), plus `session/list`, `session/fork`, `session/close`, `session/delete`, `session/set_mode`, `session/set_config_option` and `session/set_title`.
  - Turns: `session/prompt` (one turn; its response carries `stopReason`) and `session/cancel` (cancellation).
  - Streaming: `session/update` carries message chunks, tool calls, plans, `usage_update` and `notice`.
  - Approvals: the agent calls the client with `session/request_permission`. This is our PolicyEngine hook.
  - Client tools: `fs/*` and `terminal/*` calls the agent can make into the client.
- **ACP v2 is in Preview.** It adds background work, subagents in the baseline, replay and retry rules, idempotency keys and compaction entries. Build on v1 now and keep the adapter versioned.
- **Auth in the registry:** an agent must support "Agent Auth" (the agent runs its own browser OAuth) or "Terminal Auth". This fits our rule that **the engine owns the login and Majarra never sees a token**.
- Sources: https://github.com/agentclientprotocol/agent-client-protocol (`schema/v1/schema.json` `UsageUpdate`; `docs/rfds/end-turn-token-usage.mdx`; `docs/updates.mdx`), https://github.com/agentclientprotocol/registry (README, AUTHENTICATION.md), https://zed.dev/blog/acp-registry

### A.2 Engine table

Legend: **ACP** column: N = native in the vendor's CLI; A = official or community adapter; – = none. "Registry" means listed in the ACP Registry at `a2712af`, with Windows builds if marked "Win".

| # | Engine (vendor) | Headless drive | ACP | Auth | May a third-party app drive it on the user's plan? | Windows | Resume | Approvals hook | Cancel | Tokens/cost in output | Licence |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Claude Code** (Anthropic) | `claude -p --output-format stream-json --input-format stream-json` (our path); Claude Agent SDK (TS/Py) | A: `@agentclientprotocol/claude-agent-acp` (authors Anthropic, Zed, JetBrains), Registry; standalone binaries include Windows | `claude login` (Pro/Max/Team/Ent) or API key, Bedrock, Vertex | **Unclear, high risk.** Legal page: no "route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users"; SDK page: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits". Support article (June 15 update): Agent SDK and `claude -p` "still draw from your subscription limits". API key: clearly allowed | Yes, native | `--resume`, `--session-id` | `--permission-prompt-tool`, hooks, permission modes | stream-json `interrupt` control request | `result` has `usage` + `total_cost_usd` (API-equivalent on a plan) | Proprietary |
| 2 | **Codex** (OpenAI) | **`codex app-server`** JSON-RPC over stdio (`thread/start`, `turn/start`, `turn/steer`, `turn/interrupt`, `thread/resume`, `thread/fork`, `thread/compact/start`, `thread/goal/*`); `codex exec --json` | A: `@agentclientprotocol/codex-acp`, Registry | Sign in with ChatGPT, or API key | **Yes, with rules** (Sign in with ChatGPT terms, effective 2026-11-04): local runtime only, no pooling or reselling, user must not have to pay us. Already in ROADMAP | Yes, native; Windows sandbox (`windowsSandbox/*`) | `thread/resume` | `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval` | `turn/interrupt` | `thread/tokenUsage/updated`; `account/rateLimits/read` and `account/rateLimits/updated` (plan windows; spend in USD or credits) | Apache-2.0 |
| 3 | **Antigravity CLI `agy`** (Google): the "Integrity" ask | `agy -p` print mode (a third party reports output goes to a transcript file, not stdout: **unverified**) | **N**: `agy acp`; Registry `antigravity-acp` v1.5.2, Win x64 and arm64 | Google login (free / AI Pro / Ultra) or Cloud | **Interactive yes; automation no.** Revised terms (InfoWorld 2026-12-02; 9to5Google): wrapping the unmodified harness in a third-party UI via ACP is allowed; no reuse of OAuth tokens outside the runtime, no pooling, no "raw model proxy". Forum staff: third-party ACP clients get **Gemini models only**; "unattended background automation" not allowed **(forum, unverified as current)** | Yes | session/load **(unverified)** | ACP `request_permission` | ACP `session/cancel` | ACP `usage_update` support **unverified** | Proprietary |
| 4 | **Gemini CLI** (Google) | `gemini -p … --output-format stream-json` | **N**: `gemini --acp` (Registry v0.73.0) | **API key / Vertex only** since 2026-06-18 (free and AI Pro/Ultra moved to `agy`) | Yes with an API key (key belongs to the user) | Yes (npm) | `--resume` **(unverified)** | ACP permissions; hooks | ACP cancel | stream-json stats (token counts) **(unverified detail)** | Apache-2.0 |
| 5 | **GitHub Copilot CLI** (GitHub) | `copilot -p`; ACP; Copilot SDK (public preview 2026-04-07) | **N**: `copilot --acp --stdio` or `--port`; public preview since 2026-01-28; Registry | GitHub login (Copilot plan) or BYOK env vars (`COPILOT_PROVIDER_*`) | **Yes.** SDK docs: "Copilot requests are made on behalf of each authenticated user, using their Copilot subscription"; each prompt uses premium requests. Clearest third-party story of any vendor | Yes (WinGet, npm; PowerShell ≥ 6) | ACP session/load **(unverified)** | ACP permissions | ACP cancel | premium-request counting server side; ACP usage **unverified** | Proprietary |
| 6 | **Devin CLI** (Cognition; ex-Windsurf, now "Devin Desktop"): the "Divine/OneSurf" ask | `devin -p/--print` (needs `--respect-workspace-trust false` in scripts) | **N**: `devin acp`; Registry, Win x64 and arm64 | `devin auth login` (token in `%APPDATA%\devin\credentials.toml`) or `WINDSURF_API_KEY`; billed in ACUs from plan usage ($40/seat/mo on Teams) | Docs present ACP as for editors (Windsurf, Zed); no prohibition found; Enterprise admins can disable CLI **(unverified terms)**. Cloud Devin: REST API v3 `POST /v3/organizations/{org}/sessions` with service-user keys (`cog_…`) | Yes | **unverified** | ACP permissions; ACP mode/model discovery per changelog | ACP cancel | ACU-based; ACP usage **unverified** | Proprietary |
| 7 | **Cursor CLI** (`agent`, ex-`cursor-agent`) | `agent -p --output-format stream-json [--stream-partial-output]` | **N**: `agent acp`; Registry (Win builds) | `agent login`, `--api-key`/`CURSOR_API_KEY` | **Gray.** ACP usage "billed the same way as normal Cursor usage" (staff); staff also warn that using a subscription "outside official clients" can get accounts banned (that was about proxies, not the CLI). Team admins can block print mode **(forum, unverified)** | Yes (PowerShell installer) | `--resume` **(unverified)** | ACP permissions; `--force` in print | ACP cancel | stream-json final `result` event; token fields **unverified** | Proprietary |
| 8 | **Grok Build** (xAI / SpaceXAI) | headless scripts; ACP | **N**: `grok agent stdio` (npm `@xai-official/grok`); Registry | SuperGrok / X Premium+ (sources disagree: "SuperGrok Heavy" in some) or API | xAI docs say it can be used "through the Agent Client Protocol (ACP) in other apps"; no explicit third-party clause found **(unverified)** | via npm (Node) | **unverified** | ACP | ACP | **unverified** | Proprietary |
| 9 | **OpenCode** (Anomaly / sst) | `opencode run`; `opencode serve` (HTTP + OpenAPI, SDK `@opencode-ai/sdk`) | **N**: `opencode acp`; Registry, Win | API keys for 75+ providers, OpenCode Zen, Copilot or ChatGPT logins | Yes for API keys. Claude plan OAuth was blocked by Anthropic in 2026 (see openclaw.md) | Yes | Yes (server sessions) | permission config; ACP | ACP / HTTP abort | per-message tokens and cost in session data **(unverified)** | MIT |
| 10 | **Qwen Code** (Alibaba) | `qwen -p --output-format stream-json`; `qwen serve` (HTTP+SSE, ACP, experimental) | **N**: `qwen --acp`; Registry | **Free OAuth tier ended 2026-04-15**; now Coding Plan, DashScope key, OpenRouter etc. | Yes with the user's key | Yes (+ desktop app) | Yes **(unverified)** | ACP | ACP | **unverified** | Apache-2.0 |
| 11 | **Amp** (Amp / ex-Sourcegraph) | `amp -x` execute mode + `--stream-json`, `--stream-json-input`; TS SDK | A: community `amp-acp` (Registry, Win) | Amp account / API key; **execute mode uses paid credits only** (ad-supported free tier is interactive only) | Yes via the user's own key and paid credits **(unverified terms)** | Yes | thread continue **(unverified)** | `--dangerously-allow-all` or permission rules | process kill / SDK | stream-json includes usage **(unverified)** | Proprietary |
| 12 | **Kiro CLI** (AWS) | `kiro-cli chat --no-interactive` (CLI 2.0 headless) | **N**: `kiro-cli acp`; Registry **has no Windows build listed** | Login or `KIRO_API_KEY` (**API keys only on Pro, Pro+, Pro Max, Power**) | Yes via the user's key **(unverified terms)** | **Native Windows 11 since CLI 2.0** (registry entry lags) | **unverified** | ACP; trust settings | ACP | credits; **unverified** | Proprietary |
| 13 | **Factory Droid** | `droid exec -o stream-json` (read-only by default; `--auto low/medium/high`); `stream-jsonrpc` for multi-turn input | **N**: `droid exec --output-format acp-daemon`; Registry | Factory account or BYOK | Yes **(unverified terms)** | npm | Yes (multi-turn rpc) | autonomy levels | ACP | stream-json events; cost **unverified** | Proprietary |
| 14 | **Cline CLI 2.0** | `cline --json` (NDJSON `agent_event`, `run_result`) | **N**: `cline --acp` (auto-approve defaults to **false** in ACP mode) | Cline provider, ClinePass, or own key | Yes | npm | **unverified** | ACP | ACP | **unverified** | Apache-2.0 |
| 15 | **goose** (Block) | `goose run`; desktop; "build an app over ACP" is a documented use | **N**: `goose acp`; Registry, Win | Own provider keys (any) | Yes, designed to be embedded | Yes (desktop + CLI) | Yes | ACP | ACP | per provider **(unverified)** | Apache-2.0 |
| 16 | **Kimi Code CLI** (Moonshot) | `kimi` print mode **(unverified)** | **N**: `kimi acp`; Registry (`kimi-code` npm; legacy `kimi-cli` binary with Win) | Kimi membership OAuth or Moonshot API key | Membership use from third-party apps **unverified** | Yes (PowerShell installer) | **unverified** | ACP | ACP | **unverified** | MIT |
| 17 | **Mistral Vibe** | `vibe --prompt …` (programmatic; `--max-turns`, `--enabled-tools`, reported `--max-price`, `--output json`) | **N**: `vibe-acp`; Registry, Win x64 | Le Chat / Vibe Pro or Team plan, or API key | **unverified** | Yes | **unverified** | ACP | ACP | reported `--max-price` cap **(unverified)** | Apache-2.0 |
| 18 | **Aider** | `aider --message … --yes` | **– none** (only a third-party "AiderDesk" ships ACP) | Own API keys | Yes | Yes (Python) | chat history file | `--yes` or none | kill | prints tokens and cost per message | Apache-2.0 |
| 19 | **Crush** (Charm) | `crush run` (one-shot), `crush server` (HTTP) | ACP only on an unreleased `acp` branch **(unverified)** | Own API keys | Yes | Yes (winget, npm) | sessions | permission prompts | kill | **unverified** | **FSL-1.1-MIT** (source-available; becomes MIT after 2 years) |
| 20 | Others in the Registry worth knowing | Auggie (Augment), Junie (JetBrains), Muse Code (Meta), Qoder, Codebuddy (Tencent), GitLab Duo, Poolside, Cortex Code (Snowflake), MiniMax Code, Kilo, pi | all ACP | vendor logins | case by case | most have Win builds | – | ACP | ACP | – | mixed |

Sources for the table:
- Registry agent.json files: https://github.com/agentclientprotocol/registry
- Claude:
  - https://code.claude.com/docs/en/legal-and-compliance
  - https://code.claude.com/docs/en/agent-sdk/overview
  - https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
  - https://github.com/agentclientprotocol/claude-agent-acp
- Codex:
  - https://github.com/openai/codex (`codex-rs/app-server-protocol`, `codex-rs/app-server/README.md`)
  - https://developers.openai.com/codex/app-server
  - https://openai.com/policies/sign-in-with-chatgpt-terms/
- Antigravity and Gemini:
  - https://antigravity.google/docs/cli/acp
  - https://antigravity.google/docs/cli/headless
  - https://infoworld.com/article/4255695/google-limits-antigravity-bans-to-the-coding-tool-spells-out-banned-agent-setups.html
  - https://9to5google.com/?p=741362
  - https://discuss.ai.google.dev/t/personal-app-using-the-official-agy-acp-binary-with-google-ai-pro-permitted/198889
  - https://discuss.ai.google.dev/t/google-antigravity-acp-integration-in-a-third-party-development-orchestration-application/205822
  - https://github.com/google-gemini/gemini-cli (README transition notice)
  - https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- Copilot:
  - https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server
  - https://github.blog/changelog/2026-01-28-acp-support-in-copilot-cli-is-now-in-public-preview/
  - https://docs.github.com/en/copilot/how-tos/copilot-sdk/set-up-copilot-sdk/github-oauth
  - https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing
  - https://github.com/github/copilot-cli
- Devin:
  - https://cognition.ai/blog/devin-for-terminal
  - https://devin.ai/blog/windsurf-is-now-devin-desktop
  - https://docs.devin.ai/cli/reference/commands
  - https://docs.devin.ai/cli/enterprise/windsurf-auth
  - https://docs.devin.ai/desktop/accounts/usage
  - https://docs.devin.ai/api-reference/authentication
  - https://zed.dev/acp/agent/devin
- Cursor:
  - https://cursor.com/docs/cli/headless
  - https://cursor.com/docs/cli/reference/output-format
  - https://cursor.com/docs/cli/acp
  - https://forum.cursor.com/t/acp-in-jetbrains-ide-model-selection-pricing-clarification-and-enterprise-privacy/160148
  - https://forum.cursor.com/t/using-cursor-frontier-models-like-composer-2-5-in-external-harnesses-e-g-codex/164676
- Grok Build:
  - https://x.ai/news/grok-build-cli
  - https://docs.x.ai/build/overview
  - https://zed.dev/acp/agent/grok-build
- OpenCode: https://opencode.ai/docs/server/
- Qwen Code:
  - https://github.com/QwenLM/qwen-code
  - https://decrypt.co/364501/alibaba-shuts-down-free-tier-qwen-code
- Amp:
  - https://ampcode.com/docs/cli/streaming-json
  - https://ampcode.com/news/amp-x
- Kiro:
  - https://kiro.dev/changelog/cli/2-0/
  - https://kiro.dev/docs/cli/headless/
- Factory Droid: https://docs.factory.ai/cli/droid-exec/overview
- Cline:
  - https://docs.cline.bot/cli/cli-reference.md
  - https://docs.cline.bot/cli/acp-editor-integrations
- goose: https://github.com/block/goose
- Kimi Code: https://github.com/MoonshotAI/kimi-code
- Mistral Vibe:
  - https://docs.mistral.ai/mistral-vibe/terminal/quickstart
  - https://mistral.ai/news/mistral-vibe-2-0
- Aider: https://github.com/Aider-AI/aider
- Crush: https://github.com/charmbracelet/crush (LICENSE.md)

### A.3 What T3 Code, Hermes and OpenClaw support (so "every other one" is concrete)

- **T3 Code:**
  - Claude Code goes through the Claude Agent SDK and Codex through the app-server.
  - OpenCode, Cursor, Grok Build, Google Antigravity, Kiro, Pi, Muse Code, fx and Qoder are first-class.
  - It has a generic ACP adapter plus the ACP Registry. Source: [`t3code.md`](competitors/t3code.md) §1.
- **Hermes Agent 1.0:** its own Python agent loop over 300+ models (Nous Portal or keys). The only official-CLI runtime is the **Codex app-server**. It has no Claude Code runtime, and its Claude plan use is "Max extra usage only". Source: [`hermes.md`](competitors/hermes.md) §0.5–0.6.
- **OpenClaw:**
  - Its `@openclaw/acpx` runtime has built-in aliases `claude`, `codex`, `copilot`, `cursor`, `droid`, `fast-agent` and `gemini` (older docs also list OpenCode).
  - Codex also has a native route, which OpenClaw prefers.
  - Qwen Code ships an "OpenClaw acpx" recipe.
  - Sources: https://docs.openclaw.ai/tools/acp-agents-setup , https://github.com/openclaw/acpx

**So "every engine they support" = Claude Code, Codex, Copilot, Cursor, Gemini/Antigravity, Grok Build, OpenCode, Kiro, Droid, Qwen, Pi, Muse Code, Qoder, plus any ACP agent.** A generic ACP client plus the registry covers all of them except Claude and Codex, which we drive natively.

### A.4 Recommended integration order

| Step | What | Why first | Shares the ACP adapter? |
|---|---|---|---|
| 0 | **Claude Code, native stream-json (have it)** + Phase 1.5 warm process | Our core; richest cost data (`total_cost_usd`) | No (native). Optional later: `claude-agent-acp` as a fallback, same adapter |
| 1 | **Codex, native app-server (P3-B1)** | Second-largest user base; token usage, rate limits, steer, goals, fork are only in the native protocol | No (native) |
| 2 | **Generic ACP client (P3-B8)**, launched first with **GitHub Copilot CLI** | Official ACP, official Windows, clearest "user's own subscription" terms; proves the adapter | **Yes**: the base for every step below |
| 3 | **Gemini CLI (API key)** + **Antigravity `agy acp` (Google plan)** | Covers the "Integrity" ask. Antigravity is flagged **chat-only (no Routines, no unattended runs)** and Gemini-models-only by policy row | Yes |
| 4 | **Grok Build**, **Cursor**, **Devin CLI** | Owner-named (Devin), already in D24 (Grok); all official ACP with Windows builds; Cursor gated behind a "may be blocked by team admin" notice | Yes |
| 5 | **OpenCode** (also covers API-key and Ollama users), **Qwen Code**, **Kimi Code**, **Mistral Vibe**, **goose**, **Cline**, **Factory Droid**, **Kiro** | Long tail; config rows only once the adapter is solid | Yes |
| 6 | Amp (community `amp-acp` or native `--stream-json`), Aider (no ACP, low priority), Crush (wait for ACP; FSL licence fine to drive, not to copy) | Non-ACP or weak ACP | Amp via adapter; Aider and Crush need their own small runners, so defer |

**Adapter design notes**
- **One `AcpEngine`.**
  - Each engine is a **row of data**: command, args, minimum version, auth method, and the policy flags `allowUnattended`, `allowedModels` and `termsCheckedOn`. This is the P3-B8 "terms row".
  - Read capabilities from `initialize` (`loadSession`, modes, config options). Never emulate a missing permission mode (T3's rule).
- **Discovery:** detect CLIs the user already installed on PATH. Offer the ACP Registry index as an *optional* "install for me" with sha256 checks; the registry ships sha256 per binary.
- **No default installs.** This keeps the light-install promise.
- **PolicyEngine** answers every `session/request_permission`. Our default stays "ask", even where a CLI defaults to auto-approve (Vibe programmatic mode, Cline non-ACP mode).
- **Ledger:**
  - Take `usage_update.cost` when present → status "reported".
  - Otherwise use tokens × list price → "estimated".
  - Otherwise "unknown".
  - Engines that report only plan usage (Copilot premium requests, Devin ACUs, Kiro credits) show that unit, not dollars.
  - Hard caps for ACP engines are enforced by token count or turn count, plus `session/cancel`.
- **Kill switch:** `session/cancel`, then kill the process tree after a grace period. Never trust cancel alone.
- **Windows:** prefer native `.exe` builds from the registry. npx-based agents need Node, so **bundle no Node**; instead show "needs Node 20+" on those rows.

---

## Part B: T3 Code and Hermes Agent: strongest points and what Majarra must match or beat

Both deep-dives were written today ([`t3code.md`](competitors/t3code.md), [`hermes.md`](competitors/hermes.md)). This section only ranks the strengths into match/beat items.

### B.1 T3 Code (v0.1.15 stable, nightlies daily, about 96k stars, MIT)
Strongest at: **speed engineering, engine breadth, coding workflow, remote/mobile**.

| # | Strength | Majarra action | Source |
|---|---|---|---|
| T1 | Warm provider sessions, server-owned state, wire-size budgets in CI, virtualised lists, "a dropped frame is a bug" | **Match** (Phase 1.5). **Beat** on idle unload: T3 drops engines after 2 min, so the first turn after a pause is 20–60 s on Codex (#42123) | https://github.com/pingdotgg/t3code/blob/main/docs/internals/16_performance-regressions.md · https://github.com/pingdotgg/t3code/issues/42123 |
| T2 | 12+ engines plus a generic ACP adapter and registry; switch provider mid-thread; delegate between agents; 16k-token portable handoff | **Match** (Part A order). **Beat** with exact cost per engine and no handoff truncation surprise (show what was carried) | https://github.com/pingdotgg/t3code/blob/main/docs/internals/03_providers.md · https://github.com/pingdotgg/t3code/blob/main/docs/user/portable-handoffs.md |
| T3 | Permission modes (Supervised / Auto-edits / Auto / Full), plan mode, queue vs steer | **Match**, with a safe default. T3 defaults to Full access | https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md |
| T4 | Worktrees, diff pane, commit/push/PR, PR review UI, checkpoints on hidden git refs | **Match in Phase 7** | https://github.com/pingdotgg/t3code (README) |
| T5 | Phone and web clients, T3 Connect (Cloudflare tunnel), LAN QR pairing, push notifications, iOS Live Activity | **Match later** (Phase 8 messaging covers some). **Beat** on reliability: pairing and remote are T3's top issue class | https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md |
| T6 | Durable workflows with `ask` steps, schedules and webhooks; an MCP server so outside agents drive T3 | **Match** with Routines (no code needed; T3 workflows are TypeScript-only, Labs) | https://github.com/pingdotgg/t3code/blob/main/docs/user/workflows.md |
| T7 | Usage page: tokens, cache hit rate, API-equivalent estimate, pooled plan limits | **Beat**: exact ledger plus hard caps (T3 only estimates) | https://github.com/pingdotgg/t3code/blob/main/docs/user/usage.md |
| T8 | How it "finishes the job": Codex Goals in threads, subagents, delegation, scheduled tasks | **Match** via engine-native goals (Codex `thread/goal/*`, Claude dynamic workflows through `claude-agent-acp` "Ultracode"). **Beat** with a verify step and Activity View | https://developers.openai.com/codex/use-cases/follow-goals · https://github.com/agentclientprotocol/claude-agent-acp |
| T9 | Weak spots: Windows second-class (88 open Windows issues), no Arabic/RTL, no local models, no memory, coding-only | **Beat**: these are our positioning | [`t3code.md`](competitors/t3code.md) §4 |

### B.2 Hermes Agent (v1.0.1, 2026-12-10, MIT)
Strongest at: **memory and learning, context engineering, messaging reach, multi-agent rooms**.

| # | Strength | Majarra action | Source |
|---|---|---|---|
| H1 | Learning loop: memory + `USER.md`, background review fork, `/learn` from URL/PDF/folder, curator with audit ledger and rollback, `/journey` timeline | **Match** (R4). **Beat**: approval by default, verify-by-replay before a skill is kept, thumbs-down learning (Hermes #143541 still open) | https://hermesagent.com/docs/user-guide/features/memory · https://hermesagent.com/docs/user-guide/features/curator |
| H2 | Lean compaction with an anchor index (ids, SHAs, paths, errors), archived tool output with a recovery pointer, Tool Search, cache-lifecycle controller | **Match** for API-key engines (R5). For CLI engines, let the CLI own compaction | https://hermesagent.com/docs/developer-guide/context-compression-and-caching |
| H3 | Named agents, group chats (2–6 members, @mentions, cheap-model router), Kanban board with worker processes | **Match** (Phase 2 rooms). **Beat** member context bloat with automatic per-member compaction | https://hermesagent.com/docs/user-guide/bot-mode · https://hermesagent.com/docs/user-guide/features/kanban |
| H4 | 30+ messaging adapters (WhatsApp, Telegram, Slack, Teams, WeChat …), cron with delivery anywhere, `/goal` (judge-driven loop), `/loop` | **Match** a focused set (Phase 8: WhatsApp, Telegram, Slack, Teams) | https://hermesagent.com/docs/user-guide/messaging · https://hermesagent.com/docs/user-guide/features/goals |
| H5 | Windows computer use via UIAutomation in the background (`cua-driver`), Bot Screen, Credential Vault (model never sees the login) | **Match** (Phase 4, UIA first). Credential Vault is the pattern for Part C payments | https://hermesagent.com/docs/user-guide/features/computer-use · https://hermesagent.com/docs/user-guide/features/credential-vault |
| H6 | Skills Hub across 8 sources with a security scan and trust levels | **Match** with signed and curated only | https://hermesagent.com/docs/user-guide/features/skills |
| H7 | Weak spots: 16–30 KB fixed prompt, Claude only via Max extra usage, LLM auto-approve by default, Python install with AV exclusions, Arabic locale least complete | **Beat**: lean prompt, Claude plan via official CLI, ask-by-default, native installer, full Arabic | [`hermes.md`](competitors/hermes.md) §7 |

### B.3 The short list to put on the roadmap (match or beat)
1. Warm engines with **no 2-minute cold start** (beats T3).
2. ACP adapter plus registry discovery (matches T3, OpenClaw).
3. Safe permission modes and plan mode (beats T3's default).
4. **Goal mode with verification**: an engine-native goal plus our own "done-check" step (matches T3/Codex Goals and Hermes `/goal`; beats them with a check the user can see).
5. Learning with approval and replay-verify (beats Hermes).
6. Per-member compaction in rooms (beats Hermes).
7. Phone access (later; matches T3 and Hermes).
8. Exact ledger plus hard caps (beats both).

---

## Part C: Getting the job done from 0 to 100%

### C.1 How leading products carry a long job end-to-end

| Product | Plan → run → finish | When it asks the human | Source |
|---|---|---|---|
| **Codex Goals** | `/goal` sets a completion condition ("what should be true, how success should be checked, what constraints must stay intact"). Codex keeps working across turns while the thread is idle, the goal is active and it is **within budget**. States active / paused / budget_limited / complete. Practitioners warn that goals without a checkable finish line loop until the budget ends | When blocked; approvals per sandbox policy | https://developers.openai.com/codex/use-cases/follow-goals · https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex |
| **ChatGPT agent → ChatGPT Work** | ChatGPT agent is retired; long tasks now go to "ChatGPT Work" with a cloud browser. Earlier safeguards that still matter: confirmation before high-impact actions, **watch mode** on sensitive sites, **takeover** for logins, no screenshots while the user types | Logins (user takes over), high-impact actions (confirm) | https://help.openai.com/en/articles/11752874-chatgpt-agent |
| **Claude in Chrome / computer use** | Two classifiers (incoming content plus each action before it runs); risky actions blocked or paused for approval; asks before financial sites; prompt-injection success rate < 0.08% internally (non-zero) | Financial sites, downloads, sensitive input | https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely |
| **Manus** (Meta, deal closed Dec 2025 at about $2B+) | "Virtual colleague" that plans, executes and delivers complete work products with little supervision; cloud VM per task | Takeover for logins and CAPTCHAs **(unverified details)** | https://techcrunch.com/2025/12/29/meta-just-bought-manus-an-ai-startup-everyone-has-been-talking-about |
| **Devin** (cloud) | Cloud sessions via UI or REST API v3; Devin CLI runs locally and can hand off to the cloud ("start local, hand off to the cloud") | Session messages; enterprise permissions | https://cognition.com/blog/devin-for-terminal · https://docs.devin.ai/api-reference/overview |
| **Genspark Super Agent** | Multi-tool agent; "Call for Me" places real phone calls (Twilio, 40+ countries) after the user verifies a phone number; credit-priced per call | Phone verification; per-call cost | https://www.genspark.ai/helpcenter/call-for-me · https://www.twilio.com/en-us/press/releases/genspark-twilio |
| **Replit Agent 3/4** | Agent 3: long autonomous runs with **self-testing in a browser** and automatic fixes. Agent 4 (Mar 2026): parallel agents, design-to-app, one-click deploy. App Testing runs only in Power/Max mode | Design decisions; secrets | https://docs.replit.com/references/agent/app-testing · https://tessl.io/blog/replits-agent-4-coordinates-multiple-ai-agents-to-build-apps-in-parallel/ |
| **Lovable** | Agent mode plans and acts; **browser testing** in a remote browser *after* cheaper checks (logs, tests); reports which page it checked, what it showed and the console errors | Triggered by "verify it works" | https://docs.lovable.dev/features/browser-testing |
| Bolt / v0 | Not re-researched (search returned nothing new for 2026) | – | – |

**Pattern to adopt:**
- Each job has: a **goal with a checkable done condition** → a plan card → an execution loop under a **budget cap** → **cheap checks first** (tests, logs), then an expensive check (browser or screenshot) → an **evidence report** (what was checked, screenshots, errors).
- The job asks the human **only at hard blocks**: login, CAPTCHA, payment, irreversible send, or a missing secret.
- Each hard block is a **typed card** in the Activity View ("needs you: log in to X"), not free text, so it can be answered from a phone.

### C.2 Purchasing: domains

| Registrar | API to buy | Agent-safety features | Source |
|---|---|---|---|
| **Cloudflare Registrar API** (beta since 2026-04-15) | search → check availability and price → `POST …/registrar/registrations` (`domain_name`); 201 done or 202 + workflow URL | At-cost pricing; billed to the account's default payment profile (the model never sees a card); auto-renew **off** by default; privacy on; blog says the agent "should confirm the name and price with the user before calling register"; premium names not supported | https://developers.cloudflare.com/registrar/registrar-api/ · https://blog.cloudflare.com/registrar-api-beta |
| **Vercel Domains Registrar API** | `POST /v1/registrar/domains/{domain}/buy`, bulk buy, order status; contact schema endpoint; `@vercel/sdk`; CLI `vercel domains search/price/buy` | Non-interactive `vercel domains buy` returns a structured error and **requires a human to approve the final transaction** | https://vercel.com/docs/domains/registrar-api · https://vercel.com/changelog/agents-can-now-buy-domains-with-the-vercel-cli |
| **Porkbun API v3** | `POST /api/json/v3/domain/create/{domain}` with `cost` in pennies, `agreeToTerms`; `getRegistrationRequirements/{tld}`; `checkDomain` | **Idempotency-Key** header and **dry-run**; official MCP server; "for AI agents" page; pays from account credit | https://porkbun.com/llms/guides/register-a-domain · https://porkbun.com/ai-agents |
| **Namecheap API** | `namecheap.domains.create` (real-time) | Production access needs 20+ domains, $50+ balance or $50 spent in 2 years; IP allow-listing; sandbox; 50 calls/min | https://www.namecheap.com/support/api/methods/domains/create/ · https://www.namecheap.com/support/knowledgebase/article.aspx/9739/63/api-faq |

**Recommendation:** add a "Domains" connector with **Cloudflare first** (at-cost, card stays in Cloudflare, explicit confirm step), then Porkbun (idempotency + dry-run), then Vercel (pairs with deploy). Every purchase is a PolicyEngine **"spend" action**: show name, price and renewal price → user approves → one idempotent call → receipt in the ledger. The user's registrar API token lives in Windows Credential Manager via main only, as for API keys.

### C.3 Purchasing: payments (safe patterns only)

| Rail | What the agent holds | User control | Status | Source |
|---|---|---|---|---|
| **Agentic Commerce Protocol (OpenAI + Stripe)** + **Shared Payment Token (SPT)** | A token scoped to **one seller, bounded by time and amount**; no card number | Buyer's permission per purchase; seller can resolve an SPT with another processor | Live in ChatGPT Instant Checkout (US, Etsy; Shopify "soon"); Stripe Agentic Commerce Suite, sellers waitlisted, US | https://stripe.com/newsroom/news/stripe-openai-instant-checkout · https://docs.stripe.com/agentic-commerce/sellers/custom |
| **Stripe Link Agent Wallet** + Link CLI | A **one-time-use payment credential** issued *after the customer approves a spend request*; OAuth grant to the agent | Per-spend approval; Stripe says user-set limits and "act without approval" options are coming | Live; used by Meta Muse, Grok Bot and others | https://docs.stripe.com/agentic-commerce/link-agent-wallet · https://techcrunch.com/2026/04/30/stripe-link-digital-wallet-ai-agents-shopping/ |
| **Stripe Issuing for agents** | A virtual card per agent or **single-use card per task**; per-transaction and rolling limits, merchant-category controls, custom auth rules | Business-side controls | Apply / private preview **(sources disagree)** | https://docs.stripe.com/issuing/agents |
| **Visa Intelligent Commerce** | Agent-specific network tokens; Visa MCP server and Acceptance Agent Toolkit (pilot); Intelligent Commerce Connect accepts ACP, MPP and Trusted Agent Protocol | Issuer and user consent per token | Sandbox → certification → prod (about 10 business days); not in all markets | https://developer.visa.com/capabilities/visa-intelligent-commerce/overview |
| **Mastercard Agent Pay** | Tokenized "agentic tokens"; agents must be verified first | Issuer controls | Launched Apr 2025; 2026 developer docs not found **(unverified)** | https://www.digitalcommerce360.com/2025/05/06/visa-mastercard-ai-agentic-commerce/ |
| **AP2 (Google)** | Signed **mandates**: Intent mandate (rules: price limit, timing, item) → Cart mandate (exact items and price, user-approved) → Payment mandate (tells the network an agent acted) | Cryptographic proof of what the user approved; Apache-2.0 | Spec plus reference code; 2026 adoption not confirmed | https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol |

**Majarra payment rules (proposed, for PLAN):**
1. **The model never sees a card number, CVV or bank login.** Payment happens only through (a) the merchant's or registrar's own stored payment method (Cloudflare, Vercel, Porkbun account credit), or (b) a one-time credential (Link Agent Wallet, SPT) handed from main to the tool call, never into the prompt or transcript.
2. **Every purchase is a `spend` approval card**, answered by the user with no auto-approve at any permission level. The card shows merchant, item, total, currency and recurring charges. The approval is bound to that exact amount: the AP2 "cart mandate" idea, a hash of {merchant, items, amount} checked by main before the call.
3. **Spending caps:** per purchase, per day and per month per bot, plus a global monthly cap, in the same ledger as token spend. Caps stop the call in main, not in the model.
4. **Idempotency key on every purchase call**, with a dry-run first where the API offers one (Porkbun) and a receipt stored in the audit log.
5. **CAPTCHAs and 3-D Secure are never solved by the agent.** They become a "needs you" card that hands the browser to the user (the ChatGPT takeover pattern); no screenshots while the user types.
6. Start with **domains only** (Cloudflare and Porkbun stored balance). Add Link Agent Wallet as the first general rail. Watch ACP/SPT and AP2; Visa and Mastercard are issuer/merchant-side and not for a desktop app now.

### C.4 Connector catalogs (sizes as of late 2026; counts vary by method)

| Catalog | Size | Notes | Source |
|---|---|---|---|
| Official MCP Registry | about 39k (2026-10-04) to **about 53k records** (2026-11-01); about 52k latest versions (2026-10-28) | Inflated by automated bulk publishing; it is metadata only, not vetting | https://apitracker.io/mcp-statistics/2026-11-01 · https://dev.to/amareswer/the-mcp-registry-by-the-numbers-38nc |
| Smithery | about 18.5k servers (Oct 2026) **(unverified)** | Hosted and remote MCP | https://agentndx-web.pages.dev/blog/how-many-mcp-servers-exist-census-2026 |
| Composio | about 1,000–2,155 toolkits (own docs disagree), 20k+ tools; homepage "1,500+ apps" | Managed OAuth; ROADMAP already compares its pricing | https://docs.composio.dev/toolkits |
| Zapier MCP | **9,000+ apps, 30,000–40,000+ actions** | One endpoint, per-action selection | https://zapier.com/compare/zapier-vs-composio · https://rywalker.com/research/zapier-mcp |

Recommendation: unchanged from ROADMAP R1. Use direct vendor MCP servers first. The **official MCP Registry is for search, not trust**: show a "verified publisher" badge only for vendor-run servers. Zapier MCP is the long-tail bridge.

### C.5 Design tools
- **Canva:** an official **remote Canva MCP server** (design search, create, autofill, export, comments, brand kits; some tools such as autofill need Canva Enterprise) and the **Canva Connect API**. There is also a separate local "Canva Dev MCP" for building Canva apps. Sources: https://canva.dev/docs/mcp/ , https://canva.dev/docs/connect/mcp-server , https://docs.workato.com/en/mcp/prebuilt-mcps/canva-mcp-server.html
- **Figma:** a remote **Figma MCP server**. Its **`use_figma` write-to-canvas** tool runs Plugin-API JavaScript in a file to create and edit native Figma content. It is free in beta and will become "usage-based paid". Supported clients include Claude Code, Claude Desktop, Cursor and VS Code; some clients (Windsurf, Kiro) don't show the tool yet. Writing outside drafts needs a Full seat **(unverified)**. Sources: https://developers.figma.com/docs/figma-mcp-server/write-to-canvas , https://www.figma.com/blog/workflow-lab-expanding-the-canvas-with-figma-mcp/
- For Majarra: both are remote MCP with OAuth, so they fit the connector model as is. Exports (PNG/PDF) land in the bot's workspace folder. Writes go through PolicyEngine "external write" approval.

### C.6 Deploy
- **Vercel:**
  - Official Vercel MCP: 200+ tools covering projects, deployments, logs, env vars, domains (including `buy_domain`), DNS and Sandbox.
  - REST API, `@vercel/sdk`, and a CLI with agent-friendly structured errors.
  - Domain purchase requires human approval in non-interactive mode.
  - Sources: https://vercel.com/docs/domains/registrar-api , https://vercel.com/changelog/agents-can-now-buy-domains-with-the-vercel-cli
- **Netlify:** its own hosted MCP server for operating the platform, plus `netlify deploy --build --prod`. Source: https://www.netlify.com/knowledge-base/how-to-build-and-deploy-an-mcp-server-on-netlify.md
- **Cloudflare:** Workers/Pages deploy via Wrangler and the REST API; Cloudflare runs remote MCP servers **(official deploy-API docs not reached from this sandbox; unverified)**.
- **Pattern for Majarra:** "deploy" is a routine step with three phases:
  - preview deploy (auto-allowed);
  - **production promote** (approval card);
  - custom domain attach (approval card; it may involve a purchase under C.3).
  - The evidence report links the live URL plus a screenshot.

---

## D. Proposed roadmap deltas (for the Architect to accept or reject)

1. **P3-B8 ACP adapter becomes the main Phase 3 item.** Launch with Copilot, then Antigravity/Gemini, Grok Build, Cursor and Devin, then the long tail as data rows. Add an `allowUnattended` and `allowedModels` policy per engine (Antigravity: chat only, Gemini models only).
2. **New task: terms rows in RESEARCH.md for all engines in A.2**, re-checked each release. The Antigravity and Cursor rows link the forum threads. **Claude row: ask Anthropic in writing** about a desktop app driving the user's own `claude` login before the public release.
3. **Ledger:** add a cost status (reported / estimated / unknown) and non-dollar units (premium requests, ACUs, credits) for engines that report plan usage only.
4. **Goal mode** (new, after Phase 2): a goal with a done-check, budget cap, plan card, evidence report and typed "needs you" cards. Use the engine-native goal where one exists (Codex `thread/goal/*`).
5. **Purchases** (new, after connectors): a Domains connector (Cloudflare → Porkbun → Vercel) and a `spend` policy class with an amount-bound approval, caps and idempotency. Link Agent Wallet is the first general rail. The model never sees payment data.
6. **Design and deploy connectors:** Canva MCP, Figma MCP, Vercel MCP and Netlify MCP as vendor-run remote connectors. Production deploy and domain attach always ask.
