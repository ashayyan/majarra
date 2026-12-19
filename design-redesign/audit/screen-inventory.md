# Screen and data map

Baseline: `465864f9`. Paths are relative to `apps/desktop/renderer/src`.
This is the review map, not a claim that every existing capability was
implemented anew.

| Surface | Owners | What to preserve when changing its presentation |
| --- | --- | --- |
| Window, navigation, launcher | `main.tsx`, `App.tsx`, `shell/`, `askbar/`, `palette/`, `keymap/` | Desktop rail, compact drawer, search, shortcuts, stop-all, window controls, lazy screens |
| First run | `onboarding/`, `accounts/`, `engines/`, `states/` | Guide, language, readiness, setup and retry; no invented provider state |
| Sky and roster | `galaxy/`, `sprites/`, `brief/`, `teams/` | Linked rooms, existing character colors, equipped items, memory, menus, keyboard and list alternatives |
| Conversations | `chat/`, `messages/`, `ThreadList.tsx`, `voice/`, `links/` | Drafts, queue, streaming, attachments, thread identity, voice and source links |
| Bot, room and preferences | `bots/`, `rooms/`, `memory/`, `skills/`, `settings/`, `trophies/` | Edit, save, validation, discard, ownership, limits, permissions, appearance and previous rewards |
| Work and supervision | `jobs/`, `routines/`, `pipeline/`, `runpanel/`, `approval/`, `godmode/`, `logbook/` | Current run identity, schedule authority, approval context, recovery, redacted history and emergency stop |
| Output and tools | `documents/`, `meetings/`, `browser/`, `pc/`, `code/` | Source context, files, terminal, current diff, destructive-action confirmations |
| Providers and GitHub | `connections/`, `code/CodePanel.tsx` | Real sign-in/revocation, scoped repository details, branch, approval for each push or PR |
| Usage | `usage/`, `shell/TodayKpi.tsx`, `galaxy/useBotSpend.ts` | Today's limit, days and runs, period, bots, threads, plans, unknown and estimated values |

## Evidence boundaries

- `galaxy/live.ts` consumes real run events. Its four display states are idle,
  thinking, waiting and error. The same-thread member handoff is inferred
  within a 20-second window. It is not proof of a completed task. Never invent
  a separate emotion, reading or writing status from an idle timer.
- `shell/useTodayUsage.ts` receives `usage.today` and `usage.updated`.
  `capUsd: null` means no daily limit, not a zero allowance. Cost estimates
  and unpriced runs are separate from a measured zero. Plan units are not USD.
- `usage/api.ts` requests 14 daily rows and recent runs from up to 30 threads.
  A failed thread read may omit rows. A daily aggregate therefore need not
  equal the sum of visible runs. Do not recompute that total from a filtered
  table. Period data supports 7, 30 and 90 days. Main supplies the days.
- `githubClient.get` reports authorization, not repository events. A chat's
  `worktree.get` supplies its local repository, branch, commits, uncommitted
  count and turns. `worktree.diff` can select a run. Local changes are not
  contribution history or CI status. `worktree.ask` only proposes a push or
  PR; the user must still decide on the specific request through main.
- `packages/shared/src/bot.ts` caps active bots at eight. A 20-body study
  would not justify changing the production limit or creating duplicate bots.
