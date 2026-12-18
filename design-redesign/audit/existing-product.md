# Existing product audit

Baseline: Majarra `main` at `465864f9`, inspected in source before Slice 1. This is not a usability study or a visual QA pass.

## Surface inventory

| Area | Current experience | Renderer entry point (under `apps/desktop/renderer/src/`) |
| --- | --- | --- |
| Home and conversation | Galaxy, brief, new prompt, saved chats, bot chats and room chats | `App.tsx`, `galaxy/GalaxyHome.tsx`, `chat/ChatView.tsx` |
| Work and evidence | In-thread approvals, jobs, run activity, code/browser panels; Logbook is a separate view | `approval/`, `jobs/`, `runpanel/`, `code/`, `browser/`, `logbook/LogbookScreen.tsx` |
| Configuration | Connections and Settings views; bot, room and routine editors; memory panel | `connections/ConnectionsScreen.tsx`, `settings/SettingsScreen.tsx`, `bots/`, `rooms/`, `routines/`, `memory/` |
| Other destinations | Usage, Pipeline, Team, Documents, Meetings, Trophies | `usage/UsageScreen.tsx`, `pipeline/PipelineScreen.tsx`, `teams/TeamScreen.tsx`, `documents/DocumentsScreen.tsx`, `meetings/MeetingsScreen.tsx`, `trophies/TrophiesScreen.tsx` |
| Alternate entry | First-run onboarding, command palette, separate Ask Bar window | `onboarding/Onboarding.tsx`, `palette/`, `askbar/AskBar.tsx`, `main.tsx` |

## Architecture and data

- React/Vite and global feature CSS; `styles/tokens.css` feeds the shell and feature sheets. `theme.ts` and `i18n/` own theme and document direction. `shell/` has wide, compact, and narrow modes plus the rail drawer. `screens.ts` defines lazy screens and panels.
- `packages/shared/src/` defines Zod contracts; the Electron main process owns validation, policy, and persistence. Renderer `bridge.ts`, feature API readers, and `mockBridge.ts` adapt the boundary without importing the shared package.
- `galaxy/useSkyLive.ts` derives idle/thinking/waiting/error from run events and startup pending approvals. `chat/chatState.ts` distinguishes thinking, writing, tool activity and waiting. Jobs, routines, and engine detection have independent status contracts. Do not collapse them into a single backend “agent state.”
- `usage/` can already show period trends, runs, engines and models, bots, threads, cache savings, plan value and budgets. Separate reported, estimated and unknown costs; provider plan units are not dollars.
- Existing references: `docs/DESIGN.md`, `docs/STYLE.md`, `docs/BRAND.md`, `docs/ARABIC.md`, `docs/brand/brand-board.html`, and `docs/design/v2-shell.html`.

## Design critique

- Keep the memorable galaxy and Suhail, but distinguish who is speaking from what product the person is using. The old title-bar composition reused the mascot as the logo.
- The old gold token covered primary actions, figures and several other emphasis roles. Separating interaction, brand accent and semantic status gives each a clearer job.
- The home, rail, run panel and approval cards can all ask for attention. Prefer a calm shell; reserve motion and priority for new work state or a decision the person can act on.
- Usage has enough data; its redesign problem is hierarchy, not collection. Keep comparable series, qualified cost, and detail separate. Validate density and contrast in both themes rather than inferring them from source.
