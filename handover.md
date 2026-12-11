# Majarra handover

First written 2026-12-11 (UTC) when the owner asked to stop; updated the same evening after the unfinished work was merged.

## State on 2026-12-11, evening (UTC)

- **Everything from the first handover is merged to `main`** (#45 at `21d4bd1`, through #46): the Logbook (P4-F1), the
  Arabic rewrite (UX-AR1, `docs/ARABIC.md`, root `CLAUDE.md`), the routine schedule maths in main, the RoutineEditor
  focus-race fix, the ACP adapter (P3-B8) and the Codex adapter (P3-B1). The `docs/handover/wip/` patches are applied
  and kept only as history.
- **CI:** Windows, Ubuntu e2e, packaging, pinned actions, token audit and a new **Ubuntu renderer smoke** job
  (`apps/desktop/renderer/smoke` on Chromium) were all green on `c98ab62`. Visual baselines match the Arabic copy.
- **Not wired yet:** the ACP and Codex adapters exist in `packages/core` but main still only knows the `claude`
  engine. Wiring them (P3-B9, P3-F1) is next.
- **Plan documents:** `docs/PLAN.md` (D21–D28), `docs/ROADMAP.md` (R0 north star, with the owner's second brief of
  2026-12-11: the full product, not only v1), `docs/TASKS.md`, `docs/research/engines-2026-12.md`.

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

1. Wire the ACP adapter into main, Copilot first, with the engine policy (P3-B9), terms rows (P3-B10) and ledger
   cost status (P3-B11); then the engine picker (P3-F1).
2. Wire the Codex adapter (SQLite `CodexState`, engine choice, plan limits); T-B1 still needs a real signed-in PC.
3. The speed and efficiency benchmark (D27): harness overhead per turn in CI first, then tokens per finished task on
   real CLIs (P9-B1, P11-Q2).
4. Phase 6 connections (MCP client), then Phase 11 "finish the job": goal mode, hard-block cards, catalogue,
   payments, domains, deploy.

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
