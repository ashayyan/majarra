# ADR 0001 — Warm engine process per thread, and how a thread recovers

Status: accepted (Architect, 2026-12-11; task P1.5-R1). Implements: P1.5-B1, P1.5-B4, P3-B1.
Context docs: PLAN §3a.1, COMPETITORS §4, research/competitors/speed.md.

## Context

Today `ClaudeAdapter.start()` spawns a new `claude -p` for every user message and the orchestrator sends only the new
text. The CLI runs with `--no-session-persistence`, so every turn starts with no history (verified bug), and every turn
pays spawn + init (281–359 ms measured on Linux, no model call; Windows unmeasured) and a cold prompt cache.

The CLI already reads stream-json on stdin (`--input-format stream-json`), so one process can take many user
messages: each turn ends with a `result` line and the process stays alive waiting for the next message.

## Decision

1. **One warm `claude` process per active thread.** The engine request gains `threadId`. The adapter keeps a
   `Map<threadId, Session>`; a session owns one child process and serves its turns one at a time (a second turn on
   the same thread while one runs is rejected with `BUSY`; queueing/steering is P7-B1).
2. **A turn ends at `result`, not at process exit.** The run's event stream ends there with the terminal event; the
   process stays for the next turn.
3. **Cancel = stream-json `interrupt` control request** on stdin. If no `result` arrives within the
   `CANCEL_DEADLINE_MS` budget (1 s) the process tree is killed (today's path) and the session is dropped. The kill
   switch (P1-B7) kills every session's process tree, unchanged.
4. **Config fingerprint.** A session is created with a fingerprint of everything that shapes the prompt prefix:
   argv (model, effort, tools, MCP config, permission mode) and the injected role/system text. A turn whose
   fingerprint differs closes the old process and starts a new one (with recovery, below). This keeps the prefix
   byte-stable for the prompt cache (P1.5-B4).
5. **Limits.** Idle close after **10 minutes** without a turn (timer reset on every turn; injectable clock for tests).
   At most **4** warm sessions; opening a fifth closes the least recently used idle one. Never close a session with a
   running turn. Values are constants now, settings later.
6. **Recovery after crash, idle close, eviction or fingerprint change: rebuild from our own history.** We keep
   `--no-session-persistence` and do **not** use `--resume`/`--session-id`.
   - The first turn of a new process for a thread that already has messages sends one stream-json user message whose
     content is: a short "conversation so far" block built from our own `message` rows (oldest dropped first to stay
     under a fixed character budget; P2-B4 replaced this with memory facts + running summary + newest turns under a token cap, see ADR 0002), then the new user text.
   - Reasons: the CLI keeps no transcript files on disk (simpler privacy story next to AC5, nothing for another tool
     to read); our DB is already the source of truth for the UI; recovery is rare (crash, idle > 10 min, > 4 threads),
     so losing exact tool-call detail and the warm cache on that one turn is acceptable.
   - Cost: the recovery turn is larger than a normal turn. It is visible in the ledger like any other turn.
7. **Pre-warm (P1.5-B4).** `prewarm(threadId, config)` creates the session without writing anything to its stdin.
   Never warm with a dummy prompt (it would cost tokens and pollute history). *Amended at implementation:* Claude
   Code 2.1.345 in `--input-format stream-json` mode prints `system/init` only after the first user message arrives
   (checked by hand: with nothing on stdin it prints two state lines, `active_goal` and `autocompact_state`, at
   ~340 ms and then waits; init never comes). So prewarm resolves once the CLI has loaded (its first stdout line,
   capped at 5 s), not on init. MCP connect and init still run when the first turn arrives; only spawn and binary
   load move off the critical path. The SDK-style `initialize` control request does get an answer without a prompt,
   but it was not used: its answer carries account details we do not want, and the task rule is "no stdin on
   prewarm".
8. **Codex (P3-B1)** follows the same contract with one shared `codex app-server` process and one app-server thread per
   Majarra thread (`thread/start`, `turn/start`, `turn/interrupt`; recovery via `thread/resume` only if it keeps no
   extra files beyond what the user's own CLI already keeps, otherwise the same rebuild-from-history rule).

## Consequences

- A turn sent to a warm process that exits before printing anything for that turn is retried once on a fresh
  process (with the recovery block). No output means the CLI ran nothing for the turn, so the retry cannot repeat
  work; it closes the race between a process dying between turns and the next message (seen on Windows CI).
- `EngineRunRequest` gets `threadId` and optional `history` (prior turns for recovery); FakeEngine and the contract
  suite gain multi-turn scripts. The contract rule "exactly one terminal event per run" is unchanged (a run = a turn).
- Approvals keep working per turn: permission prompts arrive on the same stdout and are matched by run.
- Tests use the recorded fake CLI in `packages/core/test/fixtures/claude/` extended to stay alive across turns and to
  echo whether earlier turns were received.
- Memory: each warm `claude` process holds its own Node heap (Claude Code lists 4 GB RAM as a system requirement);
  the cap of 4 bounds this. P1.5-Q2 measures real RAM per process on Windows and may lower the cap.
- A warm process can die between turns. Death is detected on the child's `exit`, not `close`: a grandchild that
  inherited stdout keeps `close` from firing. On `exit` the session is dropped at once (the next turn starts a new
  process with recovery), a running turn ends with exactly one terminal event once stdout drains (at most 250 ms),
  and the leftover tree is killed. On POSIX the CLI leads its own process group, so `kill(-pid)` still reaches its
  children after the CLI itself exited. On Windows `taskkill /T` walks the tree from the CLI's pid, which may not find
  children once the CLI is gone; unverified on Windows (open follow-up: a Job Object would cover it).
- `closeAll` (kill switch, quit) also kills sessions that are still closing: a process closed for idle time,
  eviction or a config change is sent stdin EOF and gets a 2 s grace, and it is tracked until it exits.
- Cost: in stream-json, `result.total_cost_usd` (and `duration_api_ms`, `modelUsage`) are running totals for the
  process, while `usage` is per turn. Each session keeps the last total; a turn's ledger cost is its total minus that
  (a new process starts at 0; a total below the baseline is a new baseline, never a negative cost). For the same
  reason `--max-budget-usd` caps a whole warm process, not one turn: per-turn and per-thread caps come from our own
  ledger (P2-B5, P2-B7).
- The recovery block quotes earlier turns as one JSON object per line, with `<` escaped, under a header that says it
  is quoted conversation and not instructions, so history text cannot close the block or pose as a new turn. The
  24,000-character budget covers the whole block, header and separators included.
- Pre-warm (P1.5-B4): a prewarmed process counts toward the cap of 4 (it evicts the least recently used idle session,
  never a busy one; with 4 busy sessions it starts nothing) and closes after 10 idle minutes like any other. Its first
  turn still carries the recovery block, because the process has seen nothing of the thread. That turn reports no
  `spawn`/`init` timing marks (paid off the critical path), so P1.5-B5 records it as warm. A prewarm whose config
  differs from an idle session replaces it; one that differs from a running turn does nothing.
- Cache-stable prefix (P1.5-B4): argv (model, tools, MCP config, budget) and the role text (`--append-system-prompt`)
  are the fingerprint, so they are byte-identical for the life of a process. The orchestrator asks for a thread's role
  text once (`instructionsFor`) and sends that exact string on every turn and prewarm. The recovery block is volatile
  but is written once, as the first user message of a new process, so it never changes a cached prefix: later turns
  append after it. Model, tools and MCP config are adapter options today, so changing them means a new adapter and so
  new processes; the old adapter's sessions end by idle close or `closeAll`.
- OTel (P0-B6): the loopback OTLP receiver issues one bearer token per process, not per run, because the token goes
  into the process's environment at spawn and a warm process serves many runs. The adapter tells the receiver which
  run the process is serving at the start of each turn, and the token is revoked when the process exits. Claude Code
  exports cumulative counters on a timer (we set 2 s), so a datapoint goes to the run the process is serving when it
  arrives, or to its last run once that turn has ended. A turn's last increment can therefore land on the next turn
  of the same thread if that turn starts within one export interval, and an increment not yet exported when a process
  is killed (kill switch, cancel timeout) is lost. Per-run OTel cost is approximate by up to one interval; the exact
  per-turn tokens stay the stream-json `result` rows, and the ledger (P1-B5) compares the two instead of adding them.
  The token is never in argv, so it is not part of the cache fingerprint and a new process gets a new token.
