# ADR 0002 — Context budget: running summary, exact index, memory in the first message

Status: accepted (Backend, 2026-12-11; task P2-B4). Builds on: ADR 0001 (warm process, recovery block, cache-stable
prefix), P1.5-B6 (background queue), P2-B3 (memory store). Context docs: PLAN §3a.1, COMPETITORS positioning,
research/competitors/hermes.md (§2 context engineering), research/competitors/speed.md (recommendation #10).

## Context

ADR 0001 keeps one warm `claude` process per thread. A process that has seen nothing of the thread (first turn,
crash, idle close, eviction, config change) gets one "conversation so far" block as its first user message, built from
our own `message` rows. Until now that block was plain truncation: the newest turns that fit 24,000 characters,
oldest dropped. Long threads lost their beginning (the goal, the ids, the error that started it), and the memory
facts from P2-B3 were not in any prompt.

The product promise is the smallest context bill. The fixed part of every turn is the cached prefix (ADR 0001); the
volatile part is the recovery block, paid in full (cold cache) on each new process.

## Decision

1. **Cap in estimated tokens.** `estimateTokens` (no tokenizer dependency): ASCII letters, digits and whitespace at
   3.5 characters per token, ASCII punctuation at 1.5, Arabic letters and marks at 1.5, anything else 1 per UTF-16
   unit. It errs high on purpose (real tokenizers: about 4 characters per token for English prose). The recovery
   block (everything before the new message) stays under `DEFAULT_CONTEXT_CAP_TOKENS` = **16,000**, configurable per
   `ContextBudgeter`. The new message itself is never cut and not counted.
2. **Running summary per thread, in the DB.** Table `thread_summary` (migration 9, self-contained so it can be
   renumbered at merge): `summary` (model prose), `index_json` (the exact index), `covered_through_message_id`,
   `covered_messages`, `token_estimate`, keyed by `(thread_id, scope_key)`. `scope_key` '' is the whole thread; a bot
   id is reserved for one room member's own summary (P2-B2). Deleting the covered message or the thread drops the
   summary (FK cascade), so a stale summary is never used.
3. **Recovery block = memory facts + summary + index + newest turns verbatim, under the cap.** Order inside the first
   message: `<known_facts>` (top 5 facts for the new message, `renderMemoryBlock`, ≤ 1,200 characters), then
   `<conversation_so_far>` with one JSON line for the summary, one for the index, then the turns after
   `covered_through_message_id`, newest kept first, then the new text. Every quoted line is JSON with `<` escaped,
   under a header that says it is quoted data, not instructions (as in ADR 0001). If no summary exists yet, the block
   is today's truncation (oldest dropped first) within the same cap: nothing ever waits for a summary.
4. **The block is built only when a new process starts.** The orchestrator hands the engine a `recoveryPrompt`
   builder (one call site); the Claude adapter calls it only for a session's first turn. A warm turn sends the new
   text alone, so memory facts and the summary appear once, in the process's fixed first message, and never change
   the cached prefix (ADR 0001, P1.5-B4). Any failure in the builder falls back to the plain recovery prompt.
5. **The summary is a background job (P1.5-B6), never on the critical path.** After a run's `result: completed` (never
   after a cancelled or failed run) the queue asks the budgeter for a plan. A plan exists when the turns the summary
   does not cover pass `SUMMARY_TRIGGER_RATIO` (0.5) of the cap; it folds everything but the newest
   `RECENT_KEEP_RATIO` (0.25) of the cap, and never the last exchange. The job runs on the cheapest engine (Claude:
   a one-shot `claude --model haiku`, no tools, empty MCP, `--max-budget-usd 0.01`), in its own session, never the
   thread's warm process. "While the cache is warm" means right after `result`; for the Claude CLI it is a separate
   cheap call, not a compaction of the warm process (the CLI auto-compacts its own live context). Usage is recorded
   as `purpose=background` under the queue's daily cap; over the cap the job is skipped and logged. The summary
   model sees at most 24,000 characters of history (≈7k tokens; each message's middle cut past 3,000 characters),
   plus the previous summary to fold in.
6. **The exact index does not depend on the model.** Before any model runs, regexes over the folded messages extract
   ids (UUIDs, commit hashes, tagged ids such as `run_01H…`, `P2-B4`, `claude-opus-5-5`, `CONSTANT_CODES`, errno
   codes, `#123` refs, URLs), paths (absolute, `~/`, `./`, relative with 3+ segments or a known extension, Windows,
   bare file names with a known extension) and error lines (whole lines with error words in English or Arabic,
   trimmed, cut past 400 characters). We merge them with the previous index ourselves. The model's reply only adds
   the prose summary and a DECISIONS list. The prompt tells the model the ids are indexed separately, so it does not
   spend tokens on them.
7. **Shares of the cap.** Summary prose ≤ 1/8 of the cap, index ≤ 1/8 (oldest entries of the largest list dropped
   first past that), turns after the summary ≤ 1/2 before the next summary is due. Steady state for the default cap:
   about 0.3k memory + 2k summary + 2k index + up to 8k turns, under 16k.
8. **Writes are optimistic.** A summary is stored only if the stored one is still the one the plan extended (same
   covered message and `updated_at`), so two jobs cannot overwrite each other with older coverage.

## Rooms (P2-B2)

Per-member compaction is built. `RoomMemberCompaction.memberMessages(threadId, botId, afterMessageId)` is
implemented by `RoomConversation`: one member's view of the room is every user and assistant message, where an
assistant message written by another member carries that member's name as `speaker` (the member's own replies and the
person's messages carry none). Quoted lines then read `{"role","speaker","text"}`, with one header line saying what
`speaker` means. The budgeter keeps one running summary per member under `scope_key` = that bot's id: a member's
completed run asks the queue for that member's plan (`runCompleted({threadId, runId, botId})`, job key
`summary:<thread>:<bot>`), the plan folds that member's view, and a new process of that member starts from its own
summary, index and the turns after it, with bot-scoped memory facts. The thread-wide summary (`''`) is not used in
room threads. Each member also has its own warm process (engine session key `thread:bot`, ADR 0001), so a warm turn
of a member sends only what it missed since its own last reply (a `<room_messages>` block, quoted like the recovery
block, newest kept first under 24,000 characters) and then the new text; a new process of that member gets the
budgeted block instead (the orchestrator's builder ignores the catch-up, so nothing is quoted twice).

## Consequences

- A long thread's new process starts with its goal, its exact ids and errors, and the latest exchange, at a bounded
  size, instead of only the newest 24,000 characters.
- Recovery may be up to 16k tokens (about 56k Latin characters) where it was capped at 24k characters; with a summary
  in place it settles near 8-12k. The cap is the knob.
- A thread's first summary is due once its history passes about 8k tokens; each later one about every 4k tokens of
  new history. Each costs one small-model call (≈$0.003-0.008 with Haiku), under the shared background cap of
  $0.05 a day (about 6-10 summaries a day with titles). Over the cap, recovery falls back to truncation.
- Unsummarized history read for a plan is bounded to the newest 400 messages; a thread older than that when this
  ships has its oldest messages neither quoted nor summarized.
- Memory retrieval runs only when a process starts, with the new message as the query; a fact that matters for a
  later turn of the same process is not added mid-process (cache stability wins). P8-B1's `memory` tool covers it.
- The token estimate is a heuristic. It errs high for English and Arabic prose; unusual scripts count 1 token per
  UTF-16 unit. No tokenizer ships with the app.
