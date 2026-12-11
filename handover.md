# Majarra handover

Written 2026-12-11 (UTC) when the owner asked to stop. All background work is stopped.

## Where everything is

- **Branch:** `claude/festive-cori-s4fe1t`.
- **Draft PR:** [#45](https://github.com/ashayyan/majarra/pull/45). Nothing is merged to `main`; the owner reviews and merges.
- **Head before this handover:** `e180fe4`. This handover commit sits on top of it.
- **Plan documents:**
  - `docs/PLAN.md`: decisions D21–D28.
  - `docs/ROADMAP.md`: R0, the "finish the job" north star, then R1–R8.
  - `docs/TASKS.md`: every task with its status.
  - `docs/research/engines-2026-12.md`: engines, terms, T3 Code / Hermes, payments.
- **Unfinished work:** `docs/handover/wip/*.patch`, described below. It is not applied.

## CI status (read this first)

- The **last fully green Windows run** was `6379600`, the routine scheduler.
- **`e180fe4`, latest:** Windows fails on one renderer unit test:
  - The test is `test/RoutineEditor.test.tsx` › "refuses a broken draft … a bad cap opens Advanced".
  - After an invalid daily cap, focus should move to the cap field but stays on "Create routine".
  - It passes locally (6 of 6), so it is a timing race in `RoutineEditor.tsx`. The likely spots are the 400 ms parse debounce versus `save()` awaiting `read()`, and the no-deps `focusNext` effect.
  - The agent on it found only that the submit button uses `aria-disabled`, not `disabled`, so the busy state can't block a click. There is no fix yet.
- **Next after that fix:** the e2e step can run on Windows again. The `visual.spec.ts` baselines then need one refresh, because the galaxy home and the routines rail section changed the shell. The procedure is below.
- **Fixed already in `85ab823`:**
  - Five Windows-only e2e failures (budget/team specs). The runner's 1024×768 screen gave a 1023 px window, so the rail fell back to its compact layout. The fix is `useWideLayout()` in `e2e/team.ts`.
  - The visual spec now uses reduced motion, so the galaxy holds still for screenshots.
- **Known flaky renderer smoke test:** `smoke/shell.spec.ts:73`, the theme-toggle focus ring. It fails about 2 runs in 20 on the base as well. Its cause has not been found yet; the half-done fix patch below was meant to cover it.

## Merged this session (newest first)

| Commit | What |
|---|---|
| e180fe4 | Engine research doc and accepted roadmap changes (P3-B9..B11, D28, payment and domain picks) |
| 9cced96 | P5-F4 routines UI: comets in the rail, one-sentence schedule editor with next 3 runs, Advanced, notices, palette |
| 691c86e | Real chat-log scroll bug (a pending scroll could be undone mid-render); per-bot spend now counts room runs |
| e80937a | North star "finish the job" (D25–D27), Phase 11 tasks; **ux-araby** skill in `.claude/skills/ux-araby` |
| 85ab823 | e2e: rail specs pinned to the wide layout; visual spec uses reduced motion |
| 421a26f | P2-F1 galaxy home: you as the Sun, bots as planets, rooms as constellations, planet menu, "Hold the sky" |
| 71870f9 | P5-F2 first-run welcome (4 steps, ar/en, resumable); native startup dialogs follow the UI language |
| 6379600 | P5-B1 routine scheduler: cron, interval, one-time, DST, catch-up, wake lock, routine caps, ar/en sentence parsing |
| 683e92b | P2-Q1 Electron e2e for AC9/AC14/AC16; room daily cap field; usage runs carry their own bot |
| 731de40 and earlier | Rooms UI, approval levels, redaction + audit log, room caps, bot editor, budgets, memory panel, usage screen, virtualized log and more. See `git log` |

## Unfinished work (patches in `docs/handover/wip/`)

Each patch is a full diff against the base commit named below. To pick one up, check out that base on a new branch, run `git apply docs/handover/wip/<file>.patch`, and continue.

| Patch | Base | State |
|---|---|---|
| `P4-F1-logbook.patch` | 85ab823 | **Nearly done.** The Logbook screen (audit viewer + live action feed, filters, export through main) had a commit, and the renderer Vitest passed. The full smoke suite and screenshot review were not run. Re-check, then rebase onto head. |
| `UX-AR1-arabic-audit.patch` | 9cced96 | **Partly done.** About 40 files of Arabic rewritten to plain Standard Arabic (فصحى مبسطة) following ux-araby: no dialect, no تم+مصدر, no قم بـ. It was still on core count strings, starter-team names and startup strings. The patch includes `docs/ARABIC.md`; the root `CLAUDE.md` was not written yet. Test assertions with Arabic text need updating. |
| `P3-B8-acp-adapter.patch` | e180fe4 | **Partly done.** Generic ACP (Agent Client Protocol) engine adapter in `packages/core/src/engines/acp/` with an agent registry; it was adding exports. Tests and the ADR still need finishing. Every agent stays disabled until its terms row exists (`termsChecked`). |
| `P3-B1-codex-adapter.patch` | e180fe4 | **Early.** Codex `app-server` adapter: protocol reading and fixtures. Not wired; needs its tests and the T-B1 signed-in re-run on a real PC. |
| `fix-theme-toggle-flake-and-schedule-in-main.patch` | e180fe4 | **Partly done.** (1) Root cause of the `shell.spec.ts:73` flake. (2) Move routine next-run math into main (`routine.parseSchedule` returns `nextRuns`), so the renderer no longer mirrors the cron and zoned-time logic. (3) The Windows RoutineEditor focus race above, still under investigation. The schedule-in-main part touches shared, core, main and the channel lists. Delete the debug file `apps/desktop/renderer/test/zzprobe.test.tsx` before using the patch. |

## Hard blocks only the owner can clear

1. **D28, Claude Code terms.**
   - Anthropic's legal page bars third parties from routing Free, Pro, Max or Ultra plan credentials "on behalf of" users.
   - Majarra runs only the user's own signed-in `claude`, but nothing in writing says that is allowed.
   - Ask Anthropic in writing before the public open-source release. Until then, the Claude API key is the documented-safe path.
2. **Real-PC checks:**
   - Windows speed numbers (P1.5-Q2).
   - Re-record the real-CLI fixture.
   - Confirm `ask_always` (sent as `--settings {"permissions":{"ask":[...]}}`) really prompts on the signed-in CLI.
   - Codex signed-in re-run (T-B1).
3. **Engine limits from the research:**
   - Google Antigravity (`agy`, the "Integrity" the owner mentioned) allows chat but not unattended runs, and only Gemini models. Routines must not target it.
   - Devin is the "Divine from OneSurf"; Windsurf is now Devin Desktop. It has `devin acp`.
4. **Payments and domains (Phase 11):** these need accounts the owner opens:
   - a Cloudflare Registrar account first;
   - Stripe, for the Link Agent Wallet;
   - later, a Saudi payment provider for the cloud tier.

## Judgement calls to review

- **Arabic:**
  - Register is now فصحى مبسطة per ux-araby, replacing the earlier Gulf-leaning copy.
  - "العام" is the Arabic name for General.
  - "المهام المجدولة" is the term for routines. The audit was to settle one term and record it in `docs/ARABIC.md`.
- **Defaults:**
  - The Computer operator bot defaults to `ask_always`.
  - `just_do_it` still asks before shell commands.
- **Budgets and caps:**
  - A bot hitting its budget in a room stops only that bot; a room cap stops the whole message.
  - Two live runs in one room or bot each count only their own in-flight cost (known gap).
- **Routines:**
  - They run only while the PC is on and Majarra is open.
  - "Stop all bots" cancels running routines but does not disable them.
  - An overlapping firing is skipped, not queued.
- **Usage screen:** the run table covers the 30 most recent threads.
- **Privacy and redaction gaps:**
  - Streamed reply text is not redacted.
  - Vault values under 6 characters are not masked.
  - The audit log has no purge path.
- **Galaxy home:** it replaced the empty-chat starter prompts.

## Suggested next steps, in order

1. Fix the RoutineEditor focus race and get Windows CI green. Then refresh the visual baselines.
2. Land the Logbook patch, then finish the Arabic audit and land it.
3. Finish the ACP adapter, then Copilot first. Engine policy (P3-B9), terms rows (P3-B10) and ledger cost status (P3-B11) follow.
4. Finish the Codex adapter.
5. Phase 6 connections (MCP client), then Phase 11 "finish the job": goal mode, hard-block cards, catalogue, payments, domains, deploy.
6. The public benchmark (D27, P9-B1/P11-Q2) against bare engines, T3 Code and Hermes.

## Working notes

- **Node 24:** this sandbox used a scratch copy. Any Node 24 works.
  - Install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile`.
- **Checks:**
  - `pnpm -r typecheck`
  - `pnpm lint`
  - `npx vitest run` in `packages/shared`, `packages/core`, `apps/desktop/main`, `apps/desktop/renderer` and `e2e`.
  - The core test "cancel kills claude and its children within 1000 ms" fails only in the Linux sandbox; it passes on CI.
- **Electron e2e, as CI runs it:**
  1. `pnpm -r --if-present build`
  2. `MAJARRA_E2E_BUILD=1 pnpm build` in `apps/desktop/main`
  3. `xvfb-run -a npx playwright test` in `e2e/`
  - Add `-s "-screen 0 1024x768x24"` to xvfb to mimic the Windows runner.
- **Refreshing Windows visual baselines:** when windows-latest fails only on `toHaveScreenshot`:
  1. Fetch the job log (`gh api repos/ashayyan/majarra/actions/jobs/<id>/logs`).
  2. Decode the `SNAPSHOT-BEGIN` / `B64` / `SNAPSHOT-END` blocks. Strip the 29-character timestamp prefix and base64-join per file.
  3. Look at the PNGs.
  4. Copy them into `e2e/tests/__screenshots__/visual.spec.ts/` and commit.
- **Pushing:** wait for a Windows run to finish before pushing again, because each push cancels the previous run.
- **Arabic copy:** use `.claude/skills/ux-araby` for every Arabic string. Every UI string goes in both `ar.json` and `en.json`.
