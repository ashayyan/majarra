# Majarra

Windows desktop app (Electron) for running a team of AI bots, in English, dark theme only.
pnpm workspace: `packages/shared` (zod IPC schemas), `packages/core` (engines, store, routines),
`packages/uia`, `apps/desktop/main` (Electron main), `apps/desktop/renderer` (React), `e2e` (Playwright on Electron).

Plan and status: `docs/PLAN.md`, `docs/ROADMAP.md`, `docs/TASKS.md`, decisions in `docs/adr/`.

**Start with `handover.md` (2026-12-24).** It holds the goal, what is done, what is left, and the owner's latest
decisions: use the superpowers skills, install the best skills from skills.sh for each kind of work, English only,
dark theme only, and a full redesign. The redesign and feature plans are in `docs/superpowers/`.

## Checks before a commit

- Node 24. Install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile`.
- `pnpm -r typecheck` and `pnpm lint`.
- `npx vitest run` in `packages/shared`, `packages/core`, `apps/desktop/main`, `apps/desktop/renderer` and `e2e`.
- Browser smoke of the renderer: `pnpm smoke` in `apps/desktop/renderer` (CI runs it on Ubuntu Chromium).
- A new IPC channel goes in every channel list: shared, preload, `bridge.ts`, `mockBridge.ts`,
  `e2e/bridge-contract.ts`, and the ipc-router and preload tests.
- Main is the only judge of schedules, paths and secrets; the renderer asks over IPC and never mirrors that logic.

## Copy

- English only, left to right. Dark theme only.
- Plain words, sentence case, one term per concept (bot, planet, room, routine, daily cap).
- Every UI string lives in `apps/desktop/renderer/src/i18n/en.json`. Tests read the copy from there rather
  than repeating it, so a wording change does not break them.
- The Arabic patterns in the safety checks and figure reading stay: they read other people's pages and apps.

## Windows visual baselines

When windows-latest fails only on `toHaveScreenshot`, take the new PNGs from the job log
(`SNAPSHOT-BEGIN` / `B64` / `SNAPSHOT-END`, 29-character timestamp prefix), look at them, and copy them into
`e2e/tests/__screenshots__/visual.spec.ts/`. Wait for a Windows run to finish before pushing again,
because a push cancels the running one.
