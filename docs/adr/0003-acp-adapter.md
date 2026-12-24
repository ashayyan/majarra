# ADR 0003 — One generic ACP engine adapter

Status: accepted (Backend, 2026-12-11; task P3-B8). Context: D24, D26, PLAN §4, ADR 0001,
docs/research/engines-2026-12.md (A.1–A.4).

## Context

Most agent CLIs now speak the Agent Client Protocol (ACP, agentclientprotocol.com, by Zed): JSON-RPC 2.0, one JSON
message per line on the agent's stdio. One client can drive all of them: GitHub Copilot CLI, Gemini CLI, Google
Antigravity, Grok Build, Cursor, Devin, opencode, Qwen Code, Kimi, goose, and the Claude Code ACP adapter. Claude Code
and Codex stay on their native protocols (stream-json, ADR 0001; `codex app-server`, P3-B1), which carry richer cost
data.

Message shapes were taken from the official schema, `@agentclientprotocol/sdk` 2.14.0 (Apache-2.0)
`schema/v1/schema.json`, and the RFDs `session-usage.mdx` and `end-turn-token-usage.mdx` in the spec repo, not guessed.
The SDK itself is **not** a dependency: the client side we need is small (one request/response correlator, a line
reader and four client methods), and owning it lets us bound line length, never log line text, and keep writes
backpressure-safe. Revisit if we move to ACP v2.

## Decision

Code: `packages/core/src/engines/acp/` — `acp-engine.ts` (`AcpEngine`), `json-rpc.ts` (transport), `acp-mapper.ts`
(pure mapping), `agents.ts` (registry), `spawn-spec.ts` (launch). Process-tree helpers moved to
`engines/process-tree.ts`, shared with the Claude adapter.

1. **One warm process per engine, one ACP session per thread.** `AcpEngine` implements `EngineAdapter`. It spawns the
   agent once (first turn, `prewarm`, or `detect`) and keeps it. `initialize` sends protocol version 1 and client
   capabilities: `fs.readTextFile`/`writeTextFile` only when fs handlers are configured, `terminal: false` (we offer
   no terminal), no terminal auth. A thread gets `session/new` (cwd, MCP servers, `systemPrompt` in append mode when
   the agent advertises `sessionCapabilities.systemPrompt`; otherwise the role text leads the first message). Each run
   is one `session/prompt`; a second run on a busy thread is `BUSY`, as in ADR 0001.
2. **Config fingerprint** = a hash of the role text. A different role text starts a new session (the model is not
   part of it: ACP v1 has no stable model selection; P3-B9 adds it through config options).
3. **Resume.** A thread's `{sessionId, fingerprint}` goes into an `AcpSessionStore` (in memory by default; main can
   persist it). After a restart, crash or kill, the next turn calls `session/load` when the agent advertises
   `loadSession`. The replayed history is not re-emitted (no run is attached while loading), and the prompt carries
   no recovery block. Otherwise, or if load fails, `session/new` and the first prompt is rebuilt from our own history
   (`recoveryPrompt` / `buildRecoveryPrompt`, ADR 0001 §6, ADR 0002).
4. **Stream mapping.** `agent_message_chunk` text → `text_delta` (split at 64k). `tool_call` / `tool_call_update` →
   one `tool_call` per id (name from the ACP tool kind, so our PolicyEngine classifies it: `execute` → `shell`, `edit`
   → `edit`, `read` → `read`, `fetch` → `web_fetch`…; input = `rawInput`, else the locations' paths); `completed` /
   `failed` → `onToolResult`. Thoughts, plans, mode and command updates carry no reply text and are dropped.
5. **Approvals.** `session/request_permission` → `approval_request` (after the tool's `tool_call`, emitted from the
   request itself if the agent never announced it). The orchestrator's PolicyEngine judges it with the bot's approval
   level, exactly as for Claude. Approve picks the `allow_once` option only: an `allow_always` grant would let later
   calls bypass Majarra's level, so if the agent offers no `allow_once` we reject and log it. Deny picks
   `reject_once`. A request with no run to show it in is answered `cancelled`. `askEveryTool` cannot be enforced
   over ACP: the agent decides what it routes to us.
6. **Client fs** (opt-in `fs` option). `fs/read_text_file` and `fs/write_text_file` become a `tool_call`
   (`read_file` / `write_file`) plus `approval_request` (low / high), then the handler runs; a denied or relative path
   gets a JSON-RPC error and the file is never touched. Off by default: under `ask_risky` every agent read would ask.
7. **Cancel.** `session/cancel`; a pending permission is answered `cancelled`. If the prompt does not end within 400 ms
   the agent's process tree is killed (`process-tree.ts`), inside the 1 s cancel deadline. The process is shared, so
   a kill ends every turn on it; the next turn starts a fresh process and loads or rebuilds its session.
8. **Crashes and bad output.** A process exit fails every running turn with `ENGINE_CRASHED` (retryable); the next
   turn restarts the agent. A command that cannot start, or an agent on another protocol version, fails with
   `ENGINE_CRASHED` not retryable (`detect()` reports `not_installed` / `unsupported_version`). Malformed lines
   (not JSON, not JSON-RPC, unknown response ids) are ignored and logged by kind; lines over 8M characters are
   dropped. Log entries never carry line text. Writes wait for `drain`.
9. **Usage and cost — never invented.** Tokens come from `PromptResponse.usage` when present (unstable in the schema;
   per-turn by default since the field says "for this turn", `promptUsage: 'cumulative'` turns totals into deltas).
   Cost comes only from `usage_update.cost` in USD (cumulative per session, so a turn's cost is the change during
   that turn) and only when the agent reported it during the turn: never $0 by default, never converted from another
   currency. With neither, no usage event: cost is unknown (the cost status `reported`/`estimated`/`unknown` is
   P3-B11). A cost-only report carries 0 tokens because the event schema needs a number.
10. **Windows launch.** npm installs agents as `.cmd` shims, which only cmd.exe can run. `spawnSpecFor` runs a shim as
    `cmd.exe /d /s /c "<quoted parts>"` with verbatim arguments and refuses any part with `" % ! ^ & | < >` or control
    characters; everything else is spawned directly, never with `shell: true`.
11. **Registry** (`agents.ts`): id, display name, vendor, docs and terms links, launch candidates per OS (installed CLI
    first, then the ACP registry's pinned npx package where one exists), how sign-in works, `termsChecked` (false for
    all), `termsCheckedOn`, `allowUnattended` (false for all) and `allowedModels` (Antigravity: `gemini-*`). Commands
    come from the ACP registry's `agent.json` files (read 2026-12-11) and the vendors' ACP docs (research A.2);
    unconfirmed details are marked in comments. Codex is not listed (native app-server). `AcpAgentRegistry.enable`
    throws for an agent whose terms are not checked (D24), nothing is enabled by default, and `launchFor` hands out a
    command only for an enabled agent. Enforcement of `allowUnattended` / `allowedModels` is P3-B9.

## AC5: sign-in stays inside the agent

Majarra never reads, stores, logs or passes vendor tokens, keys or passwords for an ACP agent. It never reads an
agent's config or credential files and puts no credentials in the agent's environment, which is a short list (`engines/engine-env.ts`). The only auth action is
`AcpEngine.authenticate(methodId)`, allowed only for a method the agent advertised itself at `initialize` (agent-type
methods; we do not advertise terminal auth): the agent then runs the vendor's own sign-in (browser OAuth). A session
that needs sign-in fails with `AUTH_REQUIRED`. stderr is drained and discarded. The P1-Q3 token audit passes.

## Not done here

- Main wiring and UI: bots can only pick `claude`/`codex` (shared bot schema), so wiring an ACP engine needs a schema
  change and a settings row per agent; that lands with P3-B9 / P3-F1, behind enabled-by-terms agents.
- Per-agent enablement: every agent waits for its terms row in RESEARCH.md (D24).
- Session persistence across app restarts (a store backed by SQLite), `session/resume`, `session/close`, modes and
  config options (model picking, P3-B9), ACP v2.
- Checked against a scripted agent only (`test/fixtures/acp/fake-acp-agent.mjs`), never against a real agent CLI
  (none installed, no network to vendors). First real run: Copilot CLI (research A.4 step 2).
