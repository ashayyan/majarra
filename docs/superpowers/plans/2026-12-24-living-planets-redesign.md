# Living planets redesign: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen of the desktop app in the approved living-planets design, with every feature still reachable.

**Architecture:** One foundation lands first (tokens, type, controls, icons, planets, shell). Then five builders restyle and reshape the
screens at the same time, each owning its folders and stylesheets. A last pass checks the whole app by eye, by keyboard and by test.

**Tech Stack:** React, plain CSS with custom properties, WebGL2 through one shared OffscreenCanvas, View Transitions, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-24-living-planets-design.md`. Looks: `docs/design/v3-prototype/index.html`.

## Global constraints

- Dark only, English only. Raw colours live in `styles/tokens.css` and `planets/looks.ts`, nowhere else.
- `--sun` means "needs you" and nothing else. No gold button, no second accent. `--hue` tints only a bot's own chat.
- Every control reachable today stays reachable, with the same accessible name where the words are still right.
- A test that checks behaviour stays. A test that checks the old look (a pixel class, an old token) is rewritten to check the new rule, never dropped without one.
- Text contrast 4.5:1, control edges 3:1, focus 2px `--ink`, targets 24px or more, everything works at 360px.
- No card inside a card, no all-caps labels, no middle dots, no em dashes. Strings only in `i18n/en.json`.
- Main judges schedules, paths and secrets. This plan changes no policy and adds no IPC channel.
- Commits go to `claude/peaceful-euler-l6wj75`. No merge.

## Review focus

1. 80 chats, 12 bots, long names: the sidebar scrolls as one list, nothing overlaps, names cut with an ellipsis and stay whole in the accessible name.
2. No WebGL, or a lost WebGL context: every planet is still visible and still shows its state.
3. An approval arrives while the person is typing: the draft and the cursor stay, and plain Enter does not approve.
4. The window is resized across 1100px and 760px with a work panel open: the panel, its tab and the terminal session survive.
5. Reduced motion, forced colours and 200% zoom: every state still has its word and no control is cut off.

## Token map (the codemod in task 1)

| Old | New |
|---|---|
| `--night`, `--surface`, `--raised` | `--side`, `--bg`, `--raise` |
| `--canopus`, `--sand`, `--muted` | `--ink`, `--ink-2`, `--mute` |
| `--gold`, `--on-gold` | by meaning: primary button `--ink` / `--on-ink`; needs you `--sun`; selected or hover `--hover`; link or active `--ink` |
| `--ember` | `--bad` |
| `--oasis`, `--sky`, `--rose` | by meaning: a bot's colour `--hue`; success is a word and `--ink-2`; charts use `--c-1` to `--c-6` |
| `--f-body`, `--f-display`, `--f-num`, `--f-pixel` | `--font` (`font-stretch: 112%; font-weight: 620` for titles, `tabular-nums` for columns) |
| `--radius-s`, `-m`, `-l` | `--r-row` 9px, `--r-card` 14px, `--r-composer` 18px |

`--s-1` to `--s-7`, `--control-h`, `--focus-width` and the easing tokens keep their names.

## Task 1: Foundation look

**Files:** `styles/tokens.css`, `styles/app.css`, new `styles/ui.css`, `fonts.ts`, `startFonts.ts`, `icons/LineIcon.tsx`, `package.json`; codemod over every stylesheet; tests `tokens.test.ts` (new) and the 13 `*Styles.test.ts` files.

**Produces:**
- Classes in `ui.css`: `.btn` with `.btn-primary`, `.btn-quiet`, `.btn-bad`, `.btn-small`, `.btn-icon`; `.field`; `.switch`; `.row` (list row, `aria-current`, `[data-selected]`); `.menu`; `.sheet`; `.tabs`; `.chip`; `.bar` (a limit); `.note`; `.view`, `.view-head`, `.view-body` (one column, 720px, 960px with `[data-wide]`).
- `<LineIcon name size className />` with `LineIconName` covering every `PixelIcon` name in use, plus `panel`, `plan`, `globe`, `file`, `diff`, `terminal`, `more`, `orbit`.
- `--c-1` to `--c-6`: chart colours checked with the dataviz validator against `--bg` and `--raise`.

- [ ] Test: parse `tokens.css`; every text token is 4.5:1 or better and `--control` 3:1 or better on all four surfaces; no stylesheet or component outside `tokens.css` and `planets/` holds a hex colour.
- [ ] Run it, see it fail. Then tokens, fonts (`@fontsource-variable/mona-sans` with the width axis, `@fontsource-variable/jetbrains-mono`), codemod, `ui.css`.
- [ ] Renderer vitest, typecheck, lint, `vite build`. Commit.

## Task 2: Planets everywhere

**Files:** `planets/*`, `packages/shared/src/bot.ts`, `bridge.ts`, every user of `sprites/`; `sprites/` loses each piece as its last user goes.

**Produces:** `BOT_AVATARS = ['sky','oasis','rose','gold','ember','violet','silver','sulphur']` (no migration: the column has no CHECK);
`botPlanetState(state): PlanetState`; `useHue(avatar | null)` which sets `--hue` on the element it is given.

- [ ] Test: eight avatars accepted by `bot.create`, by a pack and by `bridge.ts`; a pack from an older version still imports. Test: context lost gives the plain planet, context restored gives the canvas back.
- [ ] Implement, replace `sprites/Planet`, screenshot eight planets in five states in the real renderer and look at them. Commit.

## Task 3: Shell

**Files:** new `shell/Sidebar.tsx`, `shell/TitleBar.tsx`, `shell/WorkPanel.tsx`, `shell/workPanelStore.ts`, `styles/shell.css`; `App.tsx`, `ThreadList.tsx`, `shell/useShellLayout.ts`; removes `GalaxyRail.tsx`, `Topbar.tsx`.

**Produces:**
- `useShellLayout(): 'wide' | 'compact' | 'narrow'` with breaks at 1100 and 760.
- `useWorkPanel(chatId): { tab, open, width, show(tab), close(), setWidth(px) }`, `WorkTab = 'plan' | 'browser' | 'files' | 'changes' | 'terminal'`; width 360 to 720, kept in local storage.
- `<WorkPanelSlot tab>`: `ChatView` renders its Plan, Browser, Files, Changes and Terminal through it, so they keep their state and place in React while they show in the side column.
- Sidebar order from the spec. `useTodayUsage` feeds the plan line: the plan most in use, its percent, when it resets. No money.

- [ ] Tests: order and names in the sidebar; Needs you hidden when empty; Stop all shown only while something runs and `Ctrl+Shift+.` always works; a tab without content is absent; a plan opens the panel once per chat; resizing keeps the terminal mounted.
- [ ] Implement, screenshots at 1440, 1000 and 390. Commit.

## Task 4: Home and chat

**Files:** `galaxy/`, `chat/`, `messages/`, `approval/`, `styles/galaxy.css`, `styles/chat.css`, `styles/messages.css`, `styles/approval.css`, `chat/plusMenu.css`.

**Produces:** `<Sky bots onOpen reducedMotion />`; `<Composer>` taken out of `ChatView.tsx` and used by Home, chats, rooms and the ask bar; `<Steps>` (folded line, count, time);
`<GoalBar>`; `<ResultCard>`; the approval docked to the composer. `ChatView.tsx` ends under 1200 lines, split by job: `useChatRun`, `useAttachments`, `Composer`, `ChatLog`.

- [ ] Tests first for: draft kept when an approval arrives; Enter does nothing, Ctrl+Enter allows once, Esc declines; the goal bar opens Plan; the step line expands by keyboard; a sent message shows on the next frame.
- [ ] `App.tsx` passes `onOpenThread` to `ChatView`; the goal toggle, helper limits and task tree get real styles; the screenshot item in the + menu works.
- [ ] Implement, screenshots, `perf.spec.ts` budgets. Commit.

## Task 5: The other screens, five builders at once

Each builder owns its folders and stylesheets and touches nothing else except keys in `en.json`. A change wanted in a shared file is reported, not made.

| Builder | Folders | Stylesheets |
|---|---|---|
| A. Team | `bots`, `rooms`, `teams`, `pipeline`, `routines` | `bots`, `rooms`, `team`, `routines` |
| B. Connected | `connections`, `accounts`, `engines`, `skills`, `memory` | `connections`, `gallery`, `accounts`, `engines`, `skills`, `memory` |
| C. Look back | `usage`, `logbook`, `trophies`, `documents`, `meetings` | `usage`, `logbook`, `trophies` |
| D. Work panel | `runpanel`, `code`, `browser`, `fileview`, `viz`, `jobs` | `runpanel`, `code`, `botBrowser`, `fileView`, `viz`, `jobs` |
| E. Around it | `settings`, `onboarding`, `palette`, `askbar`, `keymap`, `godmode`, `pc`, `voice`, `brief`, `offers`, `states`, `links` | `onboarding`, `palette`, `askbar`, `godmode`, `states`, `app` notices |

Money: plan runs show limits. Only API-key engines show money, in the Usage screen's own section and in caps on API-key bots.

- [ ] Each builder: list every control on the screen today, build the spec's shape, tick each control off, tests, screenshots at 1440 and 390 that the builder looks at.

## Task 6: Finish

- [ ] Delete `sprites/` and unused fonts, tokens, strings and rules; a test fails on an unused key in `en.json`.
- [ ] Two read-only reviews (look and accessibility; lost features against `git show main:`), fixes, then all checks, renderer smoke, Electron e2e, push.
- [ ] Windows CI: new screenshots looked at, then taken as baselines. `docs/DESIGN.md`, `STYLE.md`, `BRAND.md` say what the app now is.
