# Majarra speed and context-efficiency research

Date: 2026-12-11. Author: perf research pass (Claude). Scope: latency (TTFT, per-turn overhead), context efficiency,
model routing, Electron UI speed, and how peer apps do it. Recommendations are ranked at the end of each section and
merged into one top list in §0.

Tags: **(measured)** = measured in this pass; **(doc)** = vendor documentation; **(claim)** = a project's own claim;
**(unverified)** = not confirmed, needs a trial.

Network note: several hosts were blocked from this research session (developers.openai.com, openai.com,
electronjs.org, docs.openclaw.ai, hermes-agent.nousresearch.com, dev.to, claudeissues.com). Facts from those sites come
from search-result snippets only and are marked (unverified) where they matter.

---

## 0. Top recommendations (ranked)

| # | What | Expected gain | Effort | Risk | Where |
|---|---|---|---|---|---|
| 1 | **Token streaming: add `--include-partial-messages`** and map `stream_event` → `content_block_delta/text_delta`. Today text only arrives when a whole assistant message is finished | Perceived TTFT drops from "whole first message" (often 2–10 s) to the model's real first token (~0.5–1.5 s) | S | Low (dedupe final `assistant` text vs. streamed deltas) | `claude-args.ts`, `stream-mapper.ts` |
| 2 | **One long-lived Claude process per thread** (stream-json input is already on): write each new user message to stdin of the same process, treat each `result` as end of *turn*, not end of process; idle-evict after ~10–15 min | Removes spawn+init per message (~0.3 s Linux measured, likely 1–3 s on Windows with AV, unverified), keeps MCP connection, keeps the conversation and its warm prompt cache. **Also fixes a correctness gap: today every message is a brand-new conversation with no history** (`--no-session-persistence` + only `request.prompt` sent) | M | Medium: lifecycle, crash recovery, cancel must use `interrupt` instead of kill | `claude-adapter.ts` (→ `ClaudeSession` + pool), `engines/types.ts`, `orchestrator.ts` |
| 3 | **Pre-warm** a process when a thread is opened or the composer gets focus/first keystroke (same idea as Agent SDK `startup()` / `prewarm()`), plus one warm spare per (bot, model, toolset, cwd) | First message of a thread pays no spawn/init/MCP-connect | S–M | Low; cap spares (RAM) | new `engines/claude/session-pool.ts`, renderer composer hook → IPC `thread.prewarm` |
| 4 | **Measure first (P9-Q1)**: record `t_spawn`, `t_init`, `t_first_token`, `t_first_text_painted`, `t_result`, and `cache_read/(cache_read+cache_write+input)` per run | Makes every other item provable; catches cache misses | S | None | `orchestrator.ts` (run row columns), `stream-mapper.ts` (system/init + stream_event timestamps), renderer paint mark |
| 5 | **Coalesce deltas** (16–33 ms window) before DB write, IPC and React render; render on `requestAnimationFrame` | 10–50x fewer IPC messages/DB writes/renders while streaming; smoother RTL text | S | Low | `orchestrator.ts` (`#appendAssistant`), `apps/desktop/main/src/run-events.ts`, `renderer/src/chat/chatState.ts` |
| 6 | **Byte-stable prefix discipline**: role prompt via `--append-system-prompt` fixed per bot; never change model/effort/tools/MCP set mid-thread; volatile context (time, memory hits) goes into the user message, last | Keeps prompt-cache hits → lower TTFT on long threads and more plan headroom | S | Low | `claude-args.ts`, future prompt builder in `orchestrator` |
| 7 | **Codex: one shared `codex app-server` process** started after first paint; `thread/start` once per Majarra thread, `turn/start` per message, `turn/steer` for mid-turn input, `turn/interrupt` for cancel, `thread/resume` after restart | Same as #2 for Codex; app-server is built to host many threads in one process | M | Medium: app-server marked experimental by OpenAI (unverified wording) | future `engines/codex/*` |
| 8 | **Small fast model off the critical path**: titles, rolling summaries, memory extraction, routing/triage on Haiku-class (API key or a warm `claude --model haiku --tools ""` process) or Ollama; run after the reply, never before it | Big model only sees what it needs; summaries cheap; no added latency to the user | M | Medium: subscription Haiku calls still count toward plan; routing errors | P3-B7 router, `orchestrator.ts` |
| 9 | **Keep our MCP tools deferred** (tool search is on by default) except 1–3 hot tools marked always-load; short tool descriptions; tool-output store returning head+tail+handle (P9-B4) | Tool schemas stay out of context; large outputs stop bloating every later turn | S–M | Low; never trim error lines/exit codes (R5 rule) | `packages/core/src/mcp/mcp-bridge.ts` |
| 10 | **Compaction at natural breaks, not mid-task**: send `/compact` on idle (cache still warm) when context passes a threshold; API engines use server-side compaction `compact_20260112` + `clear_tool_uses_20250919` with `clear_at_least` | Avoids the slow surprise compaction mid-turn; cheap when cache warm | S | Low | orchestrator idle timer; API adapters |
| 11 | **Electron startup**: show window on first paint from a cached snapshot of the last thread list; defer `claude --version` detect, DB migrations beyond the minimum, engine pre-spawn, font loading of non-Arabic faces; lazy-load settings/approval/markdown-heavy modules; bundle main to one file | Cold start target < 1 s to interactive on mid-range Windows (unverified target) | M | Low | `apps/desktop/main/src/main.ts`, renderer `main.tsx`, `fonts.ts`, vite config |
| 12 | **Renderer for long threads**: virtualize the message list with bounded history windows (T3 Code pattern), re-parse only the last (unstable) markdown block while streaming, no continuously repainting animations | Thread switch stays constant-time as threads grow; less CPU while streaming | M | Low–medium (RTL + bidi measurement in virtual lists) | `renderer/src/chat/ChatView.tsx`, `messages/Message.tsx`, `messages/markdown.ts` |

Runners-up: API-engine keep-alive HTTP pools and cache breakpoints (§2.5), Ollama `keep_alive` + preload (§2.6),
parallel bot fan-out with prefix stagger (§3.3), caching `detect()` results (§1.6), fast mode as a paid opt-in (§3.2).

---

## 1. Latency: driving Claude Code and Codex

### 1.1 What Majarra does today (read from the code)

- `claude-args.ts`: `claude -p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config
  --mcp-config <json> --setting-sources "" --no-session-persistence --tools <list> --permission-mode default
  --permission-prompt-tool stdio [--model] [--max-budget-usd]`.
- `claude-adapter.ts`: **one spawn per run**; writes one user message, closes stdin after `result`, kills after 2 s.
- `orchestrator.ts`: passes only the new message text (`prompt`) to the engine. With `--no-session-persistence` and a
  fresh process per run, **the model sees no earlier turns**. Any fix for history (replaying it) would make each turn
  slower and cache-cold; a persistent process fixes both.
- `stream-mapper.ts`: ignores `stream_event`; text is emitted only from complete `assistant` messages. No
  `--include-partial-messages` flag. So the UI shows nothing until the model has finished its first whole message
  (or tool call), which is the single biggest perceived-latency cost.
- Each text delta: zod-validated in adapter, again in orchestrator, again in `run-events.ts`; one SQLite
  `UPDATE message SET text = text || ?` (synchronous, main process, WAL + `synchronous=NORMAL`); one IPC send per window;
  renderer re-parses the full message markdown each render (`Message.tsx` calls `parseMarkdown(text)`; blocks are
  memoized by index, which helps).

### 1.2 Cold start numbers

- **Measured here** (Linux cloud VM, Claude Code 2.1.345, Majarra's exact flags, `--tools ""`, empty MCP config): spawn →
  `system/init` = **281–359 ms** over 4 runs; with the default tool set (36 tools) 291–297 ms; with one unreachable HTTP
  MCP server 271–342 ms. Script: `docs/research/competitors/bench/init.mjs`. This excludes the model call.
  Windows with Defender real-time scanning, a cold disk and a slower CPU is typically several times slower
  **(unverified; measure on the Windows CI box in P9-Q1)**.
- Third-party library (claude-wire) reports "~1–2 s cold start" per `claude -p` call with recommended options **(claim)**.
- A reported regression added ~0.6–0.8 s to headless first-stream latency between two 2.x versions (claudeissues.com
  #87652, via search snippet) **(unverified)** — shows init cost moves between CLI versions; pin and re-measure.
- Real `claude -p` also waits for MCP servers before the first turn: "When you pass `--mcp-config` with `-p`, Claude Code
  waits for still-pending servers before running the first turn, up to the `MCP_TIMEOUT` startup timeout, 30 seconds by
  default" **(doc)**. Our bridge is a localhost HTTP server, so this is small if the bridge is already listening, but it
  is paid on every spawn today.
- `--bare` would skip discovery, but **bare mode does not use the subscription login** ("Claude Code doesn't use your
  claude.ai login...") **(doc)** — so it is not usable for subscription mode. `--setting-sources ""` +
  `--strict-mcp-config` (already used) is the right subscription-safe equivalent. `--bare` is fine for an API-key
  Claude engine if we ever run Claude Code with a key.

### 1.3 Persistent process (recommendation #2)

Docs: streaming input "keeps an Agent SDK session open so your application can send it more than one message while it
runs", supports interrupt, images, and switching model/permission mode mid-session **(doc)**. The CLI equivalent is
exactly what Majarra already spawns (`--input-format stream-json`), it just never sends a second message.

Design sketch:
- `ClaudeSession` owns one child per (thread, bot). `start(run)` writes a user line and yields events until the next
  `result` line; the process stays up. Track the turn by setting a `uuid` on each user message and reading
  `user_message_uuids` on `result` **(doc, SDK)**; `--replay-user-messages` gives an ack line.
- Cancel: send the `interrupt` control request (SDK `interrupt()`; the stream-json control protocol) so the turn ends
  with `error_during_execution` and the session survives. Keep `killTree` only as the fallback after
  `CANCEL_DEADLINE_MS`. Check `capabilities` on `system/init` (e.g. `interrupt_receipt_v1`) to feature-detect **(doc)**.
- Idle eviction: close stdin after N minutes idle (10–15 min suggested; subscription main-conversation cache TTL is
  1 h **(doc)**, so evicting later than 5 min still has cache value). LRU cap on live processes (RAM per process is a few
  hundred MB **(unverified)**).
- After eviction or crash: two options for the Architect:
  a) keep `--no-session-persistence`; seed the new process with Majarra's own rolling summary + last N messages
     (cache cold, privacy-simplest, matches PLAN §3a "running summary"); or
  b) drop `--no-session-persistence`, pass `--session-id <uuid derived from thread id>` and later `--resume <uuid>`.
     The CLI reads its own transcript; Majarra still never reads `~/.claude` (AC5 holds). Resume re-sends the whole
     history but reads the unchanged prefix from cache if within TTL **(doc)**.
- Multiple results per process: a task notification or background work can start another turn after a `result`
  ("Find each result message by type, because a message such as a task notification can follow a result and start
  another turn") **(doc)** — the session must route such turns, not assume one result per process.
- Per-turn `--max-budget-usd` stops being per-run; `--max-turns` with stream-json applies per queued message **(doc)**.
  Enforce Majarra budgets in the orchestrator from `usage` events instead.

### 1.4 Pre-warming (recommendation #3)

The TS Agent SDK has `startup()`: "Pre-warms the CLI subprocess by spawning it and completing the initialize
handshake before a prompt is available ... so the first `query()` call resolves without paying subprocess spawn and
initialization cost inline", and `prewarm()` when the cwd is not yet known **(doc)**. Majarra can do the same at the CLI
level: spawn with the thread's flags and send the `initialize` control request (or just hold the process with stdin
open) when the user opens a thread or starts typing. Startup-wait knobs: `MCP_CONNECTION_NONBLOCKING=0` /
`MCP_CONNECT_TIMEOUT_MS`, and `alwaysLoad: true` on a server **(doc)** — use them so the bridge is connected before init
during pre-warm rather than on the first turn.

Do **not** warm by sending a dummy prompt to the model (costs plan usage, pollutes history).

### 1.5 Codex (recommendation #7)

- `codex app-server` speaks JSON-RPC (no `jsonrpc` field on the wire) over stdio; `initialize` → `initialized`;
  `thread/start` creates a thread and subscribes to its events; `thread/resume` reopens by id; `turn/start {threadId,
  input}` streams `item/agentMessage/delta` and ends with `turn/completed`; overload error `-32001` → retry with backoff
  and jitter **(doc via search snippets; developers.openai.com was blocked)**.
- `turn/steer` "appends user input to the currently in-flight turn without creating a new turn"; `thread/fork` copies
  history to a new thread; compaction via `thread/compact/start` (third-party OpenClaw doc) **(unverified)**.
- The current app-server README (raw GitHub, fetched) shows experimental features useful later: `thread/sample` with
  streamed `textDelta`, paginated `thread/turns/list` with `itemsView: "summary"` (cheap history views), deferred images
  (`imageRef`, fetch on demand), and pooled WebSockets to the Responses API.
- OpenAI moved most Codex Responses traffic to **WebSocket mode** for agent loops, citing "significant latency
  improvements" (openai.com, Apr 22 2026; numbers not visible in snippet) **(unverified figures)**. This is inside
  Codex; Majarra gets it for free by using app-server, not `codex exec` per message.
- Plan: one app-server process for all Codex threads (it is designed as a long-lived multi-thread host — T3 Code and
  Hermes both use it this way), spawned after first paint, restarted with backoff, `thread/resume` on restart.

### 1.6 Smaller latency items

- Cache `detect()` results (version, signed-in) for the app session; re-run only on explicit refresh or on an
  `AUTH_REQUIRED` error. T3 Code rule: "Background status and model probes must never open a session that starts MCP
  servers, runs hooks, or launches a login flow" **(doc, T3)**.
- Start the MCP bridge once at app start and keep it; one per-run token is fine, but do not restart the HTTP server.
- Pin the Claude Code version range Majarra tested, and re-measure init on upgrade (first conversation after an upgrade
  is cache-cold anyway **(doc)**).
- Windows: avoid `.cmd` shims (already enforced); spawn the native `claude.exe`. Consider asking users to exclude the
  Claude install dir from AV scanning only as a documented tip, never automatically.

---

## 2. Context efficiency

### 2.1 Subscription mode: what we control

R5 is right that we cannot rewrite the CLI's prompt. What we control: flags, MCP tool surface, what we inject, and when
we compact.

**Cache-friendly layout (recommendation #6).** Claude Code orders requests system prompt (core instructions + tool
definitions) → project context (CLAUDE.md, memory) → conversation, and the cache is an exact prefix match **(doc)**.
Things that invalidate it: switching model, changing effort on older models, toggling fast mode, adding/removing MCP
servers or tools when tool search is off, denying a whole tool, compaction, image eviction, CLI upgrades **(doc)**.
Things that keep it: permission mode changes, skills/commands, output style, rewind, subagents **(doc)**.
Rules for Majarra:
- Fix model + effort + tool set + MCP config per thread at session start. If the router wants another model, start a
  new subagent/side process instead of switching the main thread (or accept one cold turn and show it).
- Bot role prompt in `--append-system-prompt` (stable per bot version). Pinned memory/time/date/UI state go into the
  user message after the user text. Never put timestamps in the system prompt.
- `--exclude-dynamic-system-prompt-sections` only matters for sharing cache across machines/users; low value for a
  desktop app, skip.
- Subscription gets a **1-hour TTL** on the main conversation by default (within plan usage), 5 min for subagents and
  helpers **(doc)**. So a user coming back within the hour gets a warm cache *only if the process/session survived or
  was resumed with a byte-identical prefix* — another argument for #2.
- Read `cache_read_input_tokens` vs `cache_creation_input_tokens` from usage (already stored in `usage_event`) and alarm
  when creation stays high (P9-Q1).

**Tool surface (recommendation #9).** Tool search is on by default: "All MCP tools deferred and loaded on demand"; only
names + server instructions load at start **(doc)**. Keep it on (do not set `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`,
which forces it off). Mark only the 1–3 tools a bot uses on nearly every turn as always-load; keep tool descriptions
short; keep the bridge's server `instructions` short since they always load. With deferred tools, a server
connecting late does not break the cache **(doc)**.
- `--tools` already restricts built-ins. Note on Linux/macOS the default set omits Glob/Grep; on Windows they are in the
  default set **(doc)** — list them explicitly so behaviour is the same on CI and user machines.

**Tool output (P9-B4, recommendation #9).** OpenClaw prunes old tool results in-memory with a "cache-ttl" mode that only
prunes after the provider cache expired (default 5 min), soft-trims to head+tail, then hard-clears to
`[Old tool result content cleared]` **(unverified, search snippet of docs.openclaw.ai)**. For CLI engines we cannot
prune history the CLI owns, so the lever is at the source: our MCP tools return a bounded result (e.g. ≤ 4–8 KB:
first and last lines, every error line, exit code) plus a handle (`output_id`) and a `read_output(id, range|grep)` tool.
For UIA trees: return a filtered subtree around the target, never the whole desktop tree. rtk (Apache-2.0) does the same
for shell output via hooks **(claim: 60–90% less)**, but hooks need settings sources; keep it opt-in as R5 says.

**Compaction (recommendation #10).** `claude -p` auto-compacts with an `auto` window tuned per model (around 400K on a
1M model) **(doc)**. Compaction invalidates the conversation cache, and its summary request is cheap only while the
cache is warm **(doc)**. So: when a thread passes a threshold (say 50–60% of window), send `/compact` right after a
turn finishes (natural break, cache warm), not during a task. `/compact` works in `-p` sessions and emits a
`compact_boundary` system message **(doc)**. Show "summarising..." in the UI.

**Subagents.** Side work (repo search, web research, long file reads) in a subagent keeps its tokens out of the main
context; the parent sees only the result **(doc)**. Pass Majarra-defined agents with `--agents <json>` (works with
`--setting-sources ""`). Trade-off: a subagent's first request does not read the parent's cache and has a 5-min TTL by
default **(doc)**; worth it only for side tasks that would add many thousand tokens. `--forward-subagent-text` lets the UI
show subagent progress **(doc)**.

**Memory retrieval caps.** PLAN §3a top-5 FTS5 is right; add a hard character cap (e.g. 1.5–2 KB total), dedupe against
what is already in the thread, and inject only on turns where the score passes a threshold (not every turn). Put it after
the user text so it never disturbs the prefix.

**Repo maps / diffs.** repomix `--compress` as an on-demand tool (R5 #7) is right. For coding bots, send `git diff`
and file paths, let the model Read what it needs; never paste whole files into the prompt.

### 2.2 API-key engines (Anthropic, Gemini, OpenAI-compatible)

- Anthropic: explicit cache breakpoints at end of tools+system and on the last message (rolling); up to 4 breakpoints
  **(doc)**; 1-hour TTL for bots used in bursts with long gaps (higher write price) **(doc)**.
- Server-side compaction `compact_20260112` is now the recommended long-conversation strategy; tool-result clearing
  `clear_tool_uses_20250919` (defaults: trigger 100K input tokens, keep 3 tool uses) — set `clear_at_least` so each
  clear is worth the cache rewrite; `clear_thinking_20251015` for thinking blocks; header
  `context-management-2025-06-27` **(doc)**.
- OpenAI-compatible: stable prefix + `prompt_cache_key` per thread where supported **(unverified per provider)**.
- Gemini: implicit caching on stable prefixes; explicit cached content for big pinned context **(unverified, not
  re-checked this pass)**.
- Use one keep-alive HTTP agent per provider (undici `Agent` with keep-alive) so TLS handshakes are not paid per turn.
  Pre-open the connection when a thread opens (HEAD/OPTIONS or a tiny models list call) **(unverified gain, typically
  100–300 ms of TLS+DNS on first call)**.

### 2.3 Ollama

- Keep the model resident: `keep_alive` (default 5 min) — set per bot (e.g. `30m`) and preload on thread open with an
  empty generate request **(unverified, from Ollama API docs knowledge; not fetched this pass)**. Model load is the
  dominant Ollama latency (seconds).
- Set `num_ctx` explicitly per bot; oversized contexts slow prefill on CPU/small GPUs.

---

## 3. Model routing and parallelism

### 3.1 Router (recommendation #8)

- Subscription: routing per request is not possible inside the CLI (R5). What is possible: pick the model per bot/thread
  at session start, and run **side jobs** (title, summary, memory extraction, "does this need tools?" triage) on a
  separate small-model path. Options in cost order: Ollama local small model (free, offline, Arabic quality varies),
  API-key Haiku, or a warm `claude -p --model haiku --tools ""` process on the user's plan (uses plan headroom).
- Never put the router in front of the main reply on the critical path unless it is local and < 100 ms; instead start the
  main model immediately and run triage in parallel (speculative): if triage says "simple", the reply is already
  streaming; if it says "needs heavy model/tools", the bot can hand off with a visible note.
- Effort: per bot default effort (`--effort low|medium`) for chatty bots; on Opus 5.5 / Sonnet 5.5 / Haiku 5.5 changing
  effort no longer breaks the cache with a subscription **(doc)**, so effort is a cheap per-turn knob there (via
  `/effort` in `-p` or SDK `applyFlagSettings`) **(doc)**.
- `--fallback-model` chain for overload so a 529 does not become a failed run **(doc)**.

### 3.2 Fast mode

Up to 2.5x faster output on Opus 5.5 / Fable 5.2 at higher per-token price; on subscriptions it bills only from usage
credits; toggling breaks the cache; in `-p` enable with `--settings '{"fastMode": true}'` at session start **(doc)**.
Offer as an explicit paid opt-in per bot ("سريع جداً"), set at session start only.

### 3.3 Parallel bots and tool calls

- One live run per thread is the current rule; rooms with several bots should start all bots' turns concurrently, each in
  its own warm session. Bound total live processes (pool + LRU).
- Same-prefix fan-outs: Claude Code holds sibling agents until the first one's response starts (≤ 5 s,
  `CLAUDE_CODE_WORKFLOW_PREFIX_STAGGER_MS`) so they read its cache **(doc)**. Majarra can copy the idea for N identical
  bots on the same task: start one, release the rest when its first token arrives.
- Parallel tool calls: Claude issues parallel tool_use blocks natively; make sure our approval gate can show and decide
  several pending approvals at once (batch card), otherwise the UI serializes what the model parallelized. Our MCP bridge
  must handle concurrent requests (it is a plain HTTP server — fine).

---

## 4. UI-perceived speed in Electron

### 4.1 Streaming path (recommendations #1, #5)

- Coalesce text deltas in the main process into 16–33 ms frames: one DB write per frame (or keep text in memory and
  flush every ~250 ms + on result), one IPC message per frame, validated once.
- Renderer: apply batched deltas inside `requestAnimationFrame`; use `startTransition`/`useDeferredValue` so typing in
  the composer stays responsive while a reply streams.
- Markdown: keep block memoization (already present) and only re-parse the unstable last block; Streamdown and the AI SDK
  recipe use block memoization, LangChain recommends rAF batching **(doc)**; StreamMD/Incremark speedups are
  self-reported **(claim)**. A LogRocket test found little reason to replace a decent renderer for typical lengths —
  measure before swapping.
- Optimistic UI: user message appears instantly (already stored synchronously); show a typing indicator driven by real
  signals (`spawned` → `init` → `first token`), as T3 Code's "startup phases come from real signals, never a timer" rule
  **(doc, T3)**.

### 4.2 Long threads (recommendation #12)

T3 Code's wire rules: bounded windows for cold opens and history pages; no raw tool bodies on thread snapshots (fetch on
demand); live command output bypasses the event store and streams only while a row is expanded; incremental sync with
deltas; async, serialized log writes ("synchronous appends stall the server event loop on slow disks (especially
Windows)"); background work coalesced per thread **(doc, T3 internals 16_performance-regressions.md)**. Apply the same:
virtualize messages, page history from SQLite, keep tool outputs collapsed and loaded on expand.

### 4.3 Startup (recommendation #11)

- Electron itself gained a build-time V8 code cache for its embedded bundles (renderer cold start ~35% faster in a
  micro-benchmark, 9.8 → 6.4 ms) and a Node startup snapshot for the browser process, plus preload bytecode caching, in
  2026 PRs #51697/#51703/#51602 (backported to 43.x) **(doc via search snippets; confirm in Electron 45.7 release notes)**.
  Majarra is on Electron 45.7.0, so it likely has these for free **(unverified)**.
- App-level wins are still ours: lazy `require`/dynamic `import()` of heavy modules (community reports ~300 ms) and
  userland V8 snapshots (~700 ms) **(claim, older articles)**; bundle main + preload with esbuild/rolldown; create the
  window with `show: false` + `ready-to-show`, paint a skeleton from a small cached JSON of the thread list; run DB
  migrations, engine detect, MCP bridge start and Codex/Claude pre-spawn after first paint.
- Fonts: four font packages ship (`ibm-plex-sans-arabic`, `readex-pro`, `pixelify-sans`, `jersey-10`). Preload only the
  body Arabic face in woff2 subsets; lazy-load display faces.
- No continuously repainting CSS animations (T3 rule: they "peg the GPU on high-refresh displays") **(doc, T3)**.

### 4.4 Budgets in CI

P7-Q1 already plans a frame/latency budget. Add, like T3 Code: a cold-start profile script, a wire-size budget for the
`run.event` channel, and A/B runs that alternate builds on one machine to cancel noise **(doc, T3)**.

---

## 5. How peers handle this (brief)

- **T3 Code** (MIT): Node WebSocket server wrapping provider CLIs; Codex through the long-lived app-server; Claude through
  the Claude Agent SDK (i.e. a persistent streaming-input process). Performance is an explicit product principle with CI
  gates on wire size, server CPU/RSS/first-request latency against a fake API and the real `claude` CLI, client switch
  latency, and cold start. Passive health checks; startup phases from real signals; command output out of the event
  store. Sources: raw AGENTS.md and docs/internals (fetched).
- **Claude Code / Claude desktop**: persistent session per conversation; prompt-cache-first design (deferred tools,
  plan mode and skills appended as messages, compaction sharing the prefix), 1-hour cache on subscriptions, fork shares
  parent cache, workflow fan-out stagger (docs fetched). Claude desktop app internals not researched beyond these docs
  **(unverified)**.
- **Codex app (desktop)**: built on the same app-server (threads, turns, items, steer, compaction, fork); Codex core uses
  pooled WebSockets to the Responses API for lower agent-loop latency (OpenAI blog, Apr 2026; numbers not seen)
  **(unverified figures)**.
- **OpenClaw**: in-memory tool-result pruning gated on cache TTL, soft trim then hard clear; delegates to Anthropic
  server-side clearing on direct Anthropic routes; compaction persisted separately; for Codex it lets app-server own
  compaction (`thread/compact/start`) **(unverified, search snippets)**.
- **Hermes Agent** (Nous): compression triggers at 50% of the main model's context (gateway safety net at 85%),
  auxiliary cheap summarizer model configurable, prompt split into stable / context / volatile tiers for cache reuse;
  for Codex app-server sessions the Codex agent owns context, so Hermes' summarizer cannot shrink it **(unverified,
  search snippets)**. Same lesson for Majarra: for CLI engines, let the CLI own compaction; spend our effort on what we
  inject.

---

## 6. Suggested P9 trial plan (to validate the ranking)

1. Baseline (P9-Q1) on Windows CI + one mid-range laptop: per-message spawn vs persistent session; metrics from #4;
   20 short Arabic prompts, 5 tool-using tasks, 1 long coding thread.
2. A/B #1 (partial messages): perceived TTFT (first painted Arabic glyph).
3. A/B #2+#3: second and later turns' TTFT and cache-read ratio; RAM per live process; eviction policy.
4. Tool-output store (#9): token count and task success (R5 rule: no lost errors/exit codes/approvals).
5. Startup (#11): cold and warm launch to interactive, with the Electron 45 built-in caches on.

---

## Sources

Claude Code / Agent SDK (fetched):
- https://code.claude.com/docs/en/headless (bare mode, MCP wait, streaming flags, resume, background tasks)
- https://code.claude.com/docs/en/cli-reference (`--include-partial-messages`, `--exclude-dynamic-system-prompt-sections`, `--session-id`, `--resume`, `--fork-session`, `--no-session-persistence`, `--replay-user-messages`, `--agents`, `--effort`, `--fallback-model`, `--max-turns`)
- https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode
- https://code.claude.com/docs/en/agent-sdk/typescript#startup (startup(), prewarm(), WarmQuery)
- https://code.claude.com/docs/en/agent-sdk/hosting#long-running-sessions
- https://code.claude.com/docs/en/agent-sdk/mcp#make-startup-wait-for-servers
- https://code.claude.com/docs/en/agent-sdk/streaming-output
- https://code.claude.com/docs/en/agent-sdk/configuration#change-configuration-mid-session
- https://code.claude.com/docs/en/prompt-caching
- https://code.claude.com/docs/en/mcp#configure-tool-search , https://code.claude.com/docs/en/agent-sdk/tool-search
- https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts#improve-prompt-caching-across-users-and-machines
- https://code.claude.com/docs/en/workflows#prompt-caching-in-a-fan-out
- https://code.claude.com/docs/en/fast-mode
- https://code.claude.com/docs/en/settings-reference#promptcachettl
- https://platform.claude.com/docs/en/build-with-claude/context-editing
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching

Codex (raw README fetched; official docs via search snippets only):
- https://raw.githubusercontent.com/openai/codex/main/codex-rs/app-server/README.md
- https://developers.openai.com/codex/app-server (blocked here; snippets)
- https://openai.com/index/speeding-up-agentic-workflows-with-websockets (blocked here; snippets)
- https://openai.com/index/unlocking-the-codex-harness

Peers:
- https://raw.githubusercontent.com/pingdotgg/t3code/main/AGENTS.md
- https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/internals/16_performance-regressions.md
- https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/internals/03_providers.md
- https://docs.openclaw.ai/concepts/session-pruning (blocked here; snippets)
- https://docs.openclaw.ai/plugins/codex-harness-runtime/compaction (snippet)
- https://hermes-agent.nousresearch.com/docs/developer-guide/context-compression-and-caching (blocked here; snippets)

Latency reports and UI:
- https://pivanov.github.io/claude-wire/guides/classifier.html (1–2 s cold start claim)
- https://claudeissues.com/issue/87652-bug-headless-first-stream-latency-regresses-between-2-1-197-and-2-1-200-on-linux (snippet)
- https://claudeissues.com/issue/3044-claude-code-sdk-mode-p-has-a-very-long-warm-up-time-on-slower-devices (title only)
- https://releases.electronjs.org/pr/51697 , https://releases.electronjs.org/pr/51703 , https://releases.electronjs.org/pr/51602 , https://releases.electronjs.org/pr/52873 (snippets)
- https://www.electronjs.org/docs/latest/tutorial/performance (blocked here)
- https://dev.to/craftzdog/how-to-make-your-electron-app-launch-1-000ms-faster-3e0l (snippet)
- https://streamdown.ai/docs/memoization , https://ai-sdk.dev/resources/recipes/next/markdown-chatbot-with-memoization , https://docs.langchain.com/oss/javascript/langchain/frontend/markdown-messages , https://blog.logrocket.com/?p=215472 , https://tanstack.com/markdown/v1/docs/guides/performance

Local measurement: `docs/research/competitors/bench/init.mjs` (spawn → `system/init`, no model call).
