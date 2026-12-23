# Majarra (مجرة)

Windows desktop app (Electron) for running a team of AI bots, Arabic first and right to left.
pnpm workspace: `packages/shared` (zod IPC schemas), `packages/core` (engines, store, routines),
`packages/uia`, `apps/desktop/main` (Electron main), `apps/desktop/renderer` (React), `e2e` (Playwright on Electron).

Plan and status: `docs/PLAN.md`, `docs/ROADMAP.md`, `docs/TASKS.md`, decisions in `docs/adr/`.

**Start with `handover.md` (2026-12-24).** It holds the goal, what is done, what is left, and the owner's latest
decisions: use the superpowers skills, install the best skills from skills.sh for each kind of work, English only
(Arabic and RTL are being removed, so the Arabic rules below are retired once that is done), dark theme only, and a
full redesign.

## Checks before a commit

- Node 24. Install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile`.
- `pnpm -r typecheck` and `pnpm lint`.
- `npx vitest run` in `packages/shared`, `packages/core`, `apps/desktop/main`, `apps/desktop/renderer` and `e2e`.
- Browser smoke of the renderer: `pnpm smoke` in `apps/desktop/renderer` (CI runs it on Ubuntu Chromium).
- A new IPC channel goes in every channel list: shared, preload, `bridge.ts`, `mockBridge.ts`,
  `e2e/bridge-contract.ts`, and the ipc-router and preload tests.
- Main is the only judge of schedules, paths and secrets; the renderer asks over IPC and never mirrors that logic.

## Arabic copy

Every Arabic string a person can see follows `docs/ARABIC.md` (built on `.claude/skills/ux-araby`):

- فصحى مبسطة, no dialect; masculine address; the app speaks as نحن, failures as تعذّر + masdar.
- One term per concept from the terminology table (بوت، كوكب، غرفة، كوكبة، سماؤك، الحد اليومي، مهمة مجدولة…).
- Counts are count-neutral or use the five plural keys; digits are Western (0-9).
- Every UI string goes in both `ar.json` and `en.json`. Tests read the Arabic copy from `ar.json`
  rather than repeating it, so a wording change does not break them.

## Windows visual baselines

When windows-latest fails only on `toHaveScreenshot`, take the new PNGs from the job log
(`SNAPSHOT-BEGIN` / `B64` / `SNAPSHOT-END`, 29-character timestamp prefix), look at them, and copy them into
`e2e/tests/__screenshots__/visual.spec.ts/`. Wait for a Windows run to finish before pushing again,
because a push cancels the running one.
