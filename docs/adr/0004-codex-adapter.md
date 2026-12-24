# ADR 0004 — Codex through one shared `codex app-server`

Status: accepted (Backend, 2026-12-11; task P3-B1). Context: PLAN D2/D5, ADR 0001, ADR 0003, docs/trials/T1.md,
docs/research/engines-2026-12.md (row 2, item 6).

## Context

Codex stays on its native protocol, not ACP: only `codex app-server` exposes approvals (`codex exec` auto-rejects
them), per-thread token totals, rate-limit windows and `turn/steer`. It speaks JSON-RPC 2.0 framing without the
`"jsonrpc"` field, one object per line on stdio, and is built to host many threads in one process. Message shapes
come from the generated TypeScript bindings in `openai/codex` `codex-rs/app-server-protocol` (Apache-2.0), trimmed
into `protocol.ts`; the test fixture writes its messages field by field from the same bindings. No wire recording
exists yet (T-B1 is parked: no signed-in machine).

## Decision

Code: `packages/core/src/engines/codex/` — `codex-engine.ts` (`CodexEngine`), `codex-state.ts` (`CodexState`,
`MemoryCodexState`), `codex-mapper.ts` (pure mapping), `rpc.ts` (transport), `protocol.ts` (types).

1. **One warm process for every thread.** Started by the first turn, `prewarm` or `detect`; spawned directly (never
   `shell: true`), detached on POSIX so a kill takes the whole tree (`engines/process-tree.ts`). Handshake:
   `initialize` (`clientInfo.name` `majarra`, `experimentalApi: false`), `initialized`, `account/read`. `prewarm` also
   reads `account/rateLimits/read` and starts no thread. A Windows `.cmd` shim is refused (as for Claude): point the
   engine at the native `codex` executable.
2. **Transport.** `rpc.ts` reuses the ACP line reader and error classes (`acp/json-rpc.ts`: bounded lines, partial
   UTF-8 kept) and differs only in the envelope. Malformed lines and unknown response ids are ignored and logged by
   kind; log entries never carry line text. Writes wait for `drain`.
3. **Threads.** One Codex thread per Majarra thread: `thread/start` with the engine's cwd, `approvalPolicy:
   on-request`, `sandbox: workspace-write`, the role text as `developerInstructions`, `ephemeral: false`. The config
   fingerprint is a hash of the role text only: a different value starts a new thread (rebuilt from our history).
   Model and approval policy are per turn instead (`turn/start`), sent on every turn because Codex keeps turn
   overrides for later turns; with no model asked for, the thread's own model from the start/resume answer is sent.
4. **Resume.** The Codex thread id (and the fingerprint) go into `CodexState`. After a restart, crash or kill the next
   turn calls `thread/resume` (`excludeTurns: true`); Codex has the history, so the prompt carries no recovery block.
   If resume fails with a JSON-RPC error the stored id is dropped and a fresh thread gets our own history
   (`recoveryPrompt` / `buildRecoveryPrompt`).
5. **Stream mapping.** `item/agentMessage/delta` → `text_delta` (two messages in one turn are separated by a blank
   line; a message that arrives only whole is used once). `commandExecution` → `shell` {command, cwd};
   `fileChange` → `edit_file` {changes: paths}; `mcpToolCall` → `mcp__server__tool`; `webSearch` → `web_search`, so
   the PolicyEngine classifies them. `item/completed` status → `onToolResult` (declined counts as error). Reasoning
   and command output are dropped. Notifications are routed by thread id (one turn per Codex thread at a time).
6. **Approvals.** `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` and
   `item/permissions/requestApproval` → the tool's `tool_call` (if not yet announced) + `approval_request` (risk
   high), judged by the PolicyEngine with the bot's level. Approve = `accept`, never `acceptForSession`; deny =
   `decline`; a cancelled turn answers `cancel`. A permissions request is granted exactly as asked and for the turn
   only (`scope: turn`); deny grants `{}`. Concurrent asks are shown one at a time. Any other server request
   (elicitation, dynamic tools, auth-token refresh) gets "method not found".
7. **Steer and cancel.** A `user_text` sent mid-turn becomes `turn/steer` with `expectedTurnId`. Cancel =
   `turn/interrupt`; the run ends when the turn completes. If it has not within 400 ms the process tree is killed
   inside the 1 s deadline; other turns on it end with `ENGINE_CRASHED` (retryable) and the next turn starts a new
   process and resumes.
8. **Failures.** A process exit fails every running turn with `ENGINE_CRASHED` (message `CODEX_CRASHED…`, retryable).
   A command that cannot start, a `.cmd` shim, or an exit during the handshake ends the run with one `ENGINE_CRASHED`;
   `detect()` then says `not_installed`. A failed turn maps `codexErrorInfo`: `unauthorized` → `AUTH_REQUIRED`,
   `usageLimitExceeded` → `RATE_LIMITED`, connection tags → `NETWORK`, else `UNKNOWN`.
9. **Usage, never invented.** `thread/tokenUsage/updated` carries the thread's running total. A turn's usage is its
   latest total minus the total before its first model call (that call's total minus its `last`), counted only for
   notifications with the turn's own id (a resumed thread replays its old total under an old id). Codex counts cached
   input inside `inputTokens`; we report `inputTokens` without cached and cache-write input (`cacheReadTokens`,
   `cacheWriteTokens` apart), so totals add once. No `costUsd`: Codex reports no money (plan units are P3-B11).
10. **Plan.** `CodexState.plan()` keeps the account type, plan type and the primary/secondary rate-limit windows
    (from `account/read`, `account/rateLimits/read` and the sparse `account/rateLimits/updated`, merged).

## AC5: sign-in stays inside the CLI

Majarra never reads, stores, logs or passes Codex tokens or credential files, and puts no credentials in the
app-server's environment. The app-server gets a short list of the user's own environment (`engines/engine-env.ts`):
what any program needs to work and the names the vendor documents for its own tool, as for Claude and the ACP agents. Sign-in state comes only from
`account/read`; of its answer we keep the account type and plan type, never the e-mail, user id or workspace name.
A signed-out CLI (no account and `requiresOpenaiAuth`) fails the turn with `AUTH_REQUIRED` and `CODEX_NOT_SIGNED_IN`
(the user runs `codex login`); a turn on a signed-out process re-reads the account once first, and `detect()` re-reads
it, so a sign-in made in a terminal is picked up. stderr is drained and discarded. The P1-Q3 token audit passes.

## Not done here

- Wiring in main and the UI (bot engine `codex`, plan and limit display) and a SQLite-backed `CodexState`.
- T-B1: a signed-in run on a real PC to check the wire shapes, usage numbers (whether `cacheWriteInputTokens` sits
  inside `inputTokens`), the `codex app-server` arguments and one approval round-trip. Checked only against the
  scripted app-server (`test/fixtures/codex/fake-codex-app-server.mjs`).
- Windows sandbox (`windowsSandbox/*`), `thread/fork`, `thread/compact/start`, goals, idle close of the shared process.
