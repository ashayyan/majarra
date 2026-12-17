# Speed pass, 2026-12-17

Owner's ask: "make sure the app is fast, not a laggy app" and "test every part of this app".

All numbers are from the Linux sandbox (xvfb, software rendering, no GPU), Electron 45, E2E build with
the FakeEngine. They are noisy (other jobs share the machine), so before and after were run
alternately, four times each, on the same machine: before = `origin/main` at 9f153be with only the
new perf spec and its `stream` script copied in; after = this branch. Windows CI numbers will differ;
the CI job summary prints them on every run (P7-Q1).

## 1. Test pass on main (9f153be)

| check | result |
| --- | --- |
| `pnpm -r typecheck` | pass |
| `pnpm -r lint` | pass |
| `packages/shared` tests | 439 pass |
| `packages/core` tests | 2718 pass, 1 fail: "cancel kills claude and its children within 1000 ms" (sandbox-only, known) |
| `apps/desktop/main` tests | 800 pass, 1 skipped |
| `apps/desktop/renderer` tests | 1890 pass |
| `e2e` unit tests | 233 pass |
| Electron e2e (xvfb), shipped build | `fake-engine.spec` shipped case passes |
| Electron e2e (xvfb), E2E build | 44 pass, 14 skipped (installed app, Windows visuals), 4 fail only here (below) |
| Renderer smoke (Chromium) | not run: no Playwright Chromium in this sandbox (download blocked) |

The 4 `approval.spec.ts` failures are this sandbox only: it has a `claude` CLI on `PATH`, so the app
shows the "Claude Code installed but not signed in" card, which at 1280×800 squeezes the chat log so
the approval card's buttons are covered. With `claude` off `PATH` (as on CI, where main's run is green)
all 5 pass. No real failure on main, so there is no separate test-fix PR.

Usability note for the tidy-up list: that setup card leaves almost no room for the chat at 800 px
height; a waiting approval card can end up unreachable.

## 2. Measurements

### Renderer bundle (vite build)

| | before | after |
| --- | ---: | ---: |
| JS the main window loads at start | 1,612 kB (428 kB gzip), one chunk | 811 kB (238 kB gzip): entry 530 kB + App 281 kB |
| JS the ask bar window loads | 1,612 kB | 539 kB: entry + AskBar 9 kB |
| Largest lazy chunks | — | TerminalPanel (xterm) 450 kB, Settings 91 kB, Connections 44 kB, BotEditor 34 kB, Usage 34 kB, Memory 33 kB |

What was in the one chunk (pre-minify): react-dom 524 kB, xterm + webgl addon 551 kB (only the
terminal panel uses it), both language tables 382 kB, connections 143 kB, chat 129 kB, usage 86 kB,
settings 72 kB, routines 69 kB, bots 65 kB. Both language tables stay in the entry (switching
language stays instant; parsing them is a few ms).

### Cold start to the shell's first paint (`e2e/tests/perf.spec.ts`)

Second launch of a profile with 10,010 messages. Before is measured to first contentful paint (no
mark existed); after to the new `majarra-shell-painted` mark, which comes slightly later, so the
after numbers are conservative.

| run | before | after |
| --- | ---: | ---: |
| 1 | 813 ms | 729 ms |
| 2 | 865 ms | 741 ms |
| 3 | 748 ms | 798 ms |
| 4 | 1,001 ms | 761 ms |
| median | ~839 ms | ~751 ms |

First run on an empty profile (no code cache yet, all migrations): before 820–889 ms, after
721–884 ms.

Where the time goes now (main's new `startup-timing` log line, ms from process start): `ready`
~280–370 (a bare Electron app is ready at ~100; requiring the 3 MB `main.cjs` bundle costs ~150),
`store` +~20, `services` +~25, `window` +~15, page `loaded` +~140. In the renderer: entry script done
~130 ms after navigation, then ~200 ms for the first React render and paint on a cold start (about
75 ms when warm).

### Thread switch, streaming, typing, screens (same spec)

| measure | before (4 runs) | after (4 runs) |
| --- | --- | --- |
| thread switch p95 (1,000- and 10-message chats) | 32–46 ms | 32–50 ms |
| frame time p95, three chats streaming | 16.7–16.8 ms | 16.7–16.8 ms |
| worst frame, three chats streaming | 17–33 ms | 17–33 ms |
| typing latency p95 while streaming | 17–22 ms | 18–21 ms |
| open Settings / Connected apps, worst of 6 | 46–52 ms | 50–63 ms |

These were already fast: the chat log is virtualized and paged (P1.5-F2), stream text is batched
per frame, rows are memoised. Thread switch loads 100 messages, not 1,000. Opening a screen is now
about the same: its chunk is fetched in the background shortly after start.

### Store reads on 10,000 messages (`packages/core/test/store/store-perf.test.ts`, median of 9)

| read | before | after |
| --- | ---: | ---: |
| chat list | 0.11 ms | 0.11 ms |
| newest page of 100 | 0.61 ms | 0.62 ms |
| older page of 100 | 0.47 ms | 0.41 ms |
| a run's reply text (jobs, helpers, pipelines, Slack, learning) | 0.58 ms | 0.02 ms |
| a room member's reply text | 0.62 ms | 0.02 ms |

The reply-by-run reads scanned every message (no index on `message.run_id`); they grow with history
and run once per run or room message. An audit ran every SQL statement the core and main tests
prepare through `EXPLAIN QUERY PLAN` on the migrated schema; the reply-by-run reads were the only
app reads on a large table (message, run, tool_run, usage_event, audit_event, run_event) that
scanned the table. The rest were tests' own checks, or reads that stop early (`ORDER BY id DESC LIMIT`).

## 3. Changes

- Renderer code splitting (`renderer/src/lazyScreen.tsx`): Usage, Logbook, Connected apps, Settings,
  Pipeline, Documents, Meetings, Memory, the bot, room and routine editors, the welcome, and the
  terminal panel load in their own chunks. Unlike `React.lazy`, a screen whose chunk is in renders in
  the same pass with the same tree, so behaviour and tests are unchanged (the test setup preloads
  them). The main window fetches every screen chunk except the terminal in parallel with the App
  chunk and renders only once they are in (`screens.ts`, `loadStartScreens`), so a click or a key
  right after start never finds a screen missing (CI smoke caught this: a quick click on New routine
  lost the typed name while the editor's chunk was still on its way). The ask bar window loads none
  of them. The terminal (xterm, 450 kB) is fetched in an idle moment after the first paint; opened
  sooner, it appears a moment later. This puts ~350 kB of screen code back before the first paint,
  so the cold-start numbers below are slightly optimistic; the CI perf job measures the current build.
- Each window loads only its own UI: `main.tsx` imports `App` or `AskBar` by window, in parallel with
  the bridge and language.
- V8 code cache for the `app://` scheme (`codeCache: true` with `standard`), so every start after the
  first reuses the renderer's compiled scripts.
- Migration 49: `message_run` partial index on `message(run_id)`.
- Startup marks in main (`startup-marks.ts`), logged once as `startup-timing`; a
  `majarra-shell-painted` performance mark in the renderer.
- P7-Q1 UI performance budget in CI (below), a `stream` FakeEngine script (225+ pieces over ~4.5 s
  with headings, lists and code), and a store perf test with query-plan checks.

## 4. P7-Q1 budget (CI)

`e2e/tests/perf.spec.ts` runs inside the existing e2e step on Windows and Ubuntu (E2E build) and posts
a table to the job summary. Limits (`e2e/perf-budget.ts`) are several times what this sandbox
measures, for CI noise: cold start < 8 s, thread switch p95 < 600 ms, frame p95 < 100 ms and worst
frame < 1 s while three chats stream, typing p95 < 200 ms, Settings / Connected apps < 1 s.

Guard check: `MAJARRA_E2E_PERF_JANK_MS=120` (CI: run the workflow by hand with `perf_jank_ms`) makes
the spec keep every renderer frame busy 120 ms; locally that failed frame p95 (133 ms) and typing p95
(380 ms), so the job fails.

## 5. Left for later

- Main's own start: ~150 ms is evaluating the 3 MB `main.cjs`. Node's compile cache
  (`module.enableCompileCache`) cut it to ~100–120 ms in a trial, but needs a small loader entry and
  checking against the asar and fuses setup; not done here.
- Cold first React render (~200 ms): shrink what the shell renders before first paint (e.g. defer
  the run panel and galaxy home until after it).
- The rail's chat list is not virtualized (P7-F3); fine at 32 chats, not measured at hundreds.
- No Windows or real-engine numbers from this sandbox; read them from the CI summary.
