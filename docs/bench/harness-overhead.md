# Harness overhead per turn (D27, first measurement)

What it measures: Majarra's own time per turn, with an engine that answers at once
(`packages/core/test/bench/harness-overhead.test.ts`). Everything left is the harness:
writing the message, run and usage rows, merging text deltas into frames for the window,
and reading the thread's history. Real engines (P9-B1) and the comparison with the same
engine run bare and inside T3 Code and Hermes Agent (P11-Q2) build on this.

Run it:

```
pnpm --filter @majarra/core bench                         # 300 turns, as in CI
MAJARRA_BENCH_TURNS=2000 pnpm --filter @majarra/core bench  # a long thread
```

The test also checks, on every CI run: fewer window events than engine deltas, one run row
per turn, history capped at `HISTORY_MESSAGE_LIMIT` (200 messages), and warm-turn p95 under
a generous 50 ms ceiling for shared runners.

## Results, 2026-12-11 (Linux x64 sandbox, Node 24.22.3)

Each turn: a 400-character Arabic prompt, a reply streamed as 40 chunks, one usage event.

| | 300 turns | 2000 turns, before the fix | 2000 turns, after the fix |
|---|---|---|---|
| first turn | 5.55 ms | 5.70 ms | 5.53 ms |
| warm turn p50 | 1.45 ms | 3.71 ms | 1.00 ms |
| warm turn p95 | 1.83 ms | 6.37 ms | 1.18 ms |
| warm turn max | 3.90 ms | 12.33 ms | 3.51 ms |
| window events per turn | 4 (of 42 sent) | 4 | 4 |
| rows per turn (message / run / usage) | 2 / 1 / 1 | 2 / 1 / 1 | 2 / 1 / 1 |
| history sent on the last turn | 200 messages, 80,400 chars | same | same |

**Fix found by this bench:** the history query ordered by `rowid`, which the
`message_thread (thread_id, created_at)` index cannot serve, so SQLite sorted the whole
thread on every turn and a long thread got slower each turn. It now orders by
`created_at, rowid` (the thread view's own order) and reads the newest 200 rows straight
from the index.

**What this says, and what it does not:** the harness adds about a millisecond per turn
on top of the engine, flat as a thread grows. That is far below an engine's own time
(seconds per turn). It says nothing yet about tokens per finished task or how often a job
gets finished; those need real CLIs (P9-B1, P11-Q2).

**Next for efficiency:** the history sent on a long thread is 200 messages (about 100 turns)
when the engine has no warm session that already saw them. The context budgeter (P2-B4)
already trims this for a new process; measuring tokens per finished task with and without it
is the P9-B1 bench.
