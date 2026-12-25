# Majarra handover for the next agent (Claude Code)

Written 2026-12-24, brought up to date 2026-12-25 by Claude, at the owner's request, when all work in the background was
stopped. Read this whole file before you touch anything. Older handovers (`docs/HANDOVER.md`) are history only.

Owner: Ahmed Ashoor. Repo: github.com/ashayyan/majarra. Pull request: #283 (draft), branch
`claude/peaceful-euler-l6wj75`. `main` does not hold any of this work yet.

---

## A. Where things stand (2026-12-25), start here

**In one line:** the redesign and feature packages 1 to 6 are built; paying in God mode is not safe yet; packages 7 to 10
are about half built on a branch of their own; the web app has not been started.

### A.1 The three lines of work

| Branch | Holds | State |
|---|---|---|
| `claude/peaceful-euler-l6wj75` (PR #283) | Redesign, packages 1 to 6, five rounds of review fixes, this file | Every suite passed on Linux at `13f0bf53`. `679f0b8f` was the last commit with all ten CI checks green, Windows too; look at CI for the head |
| `work/next` = `361e21ca` | The line above plus the unfinished gate "paying asks first" (3 commits) | Stopped in the middle. The core package type-checks, nothing else was run |
| `work/pack2` = `d2da34a4` | Packages 7 to 10: Stages 0, 1 and 2, from `84f593db` | Stage 2 is built and reviewed; its repairs had only just begun. The core package type-checks at the head, nothing else was run there |

`work/next` and `work/pack2` were local branches of a cloud session. If they are not on GitHub, the owner has them in
the zip `majarra-handover-2026-12-25.zip`, together with the reports named below (`reports/`) and the scripts of the last attack.
This repository is public, so the reports are not in it. Unzip outside the repository, then:
`git fetch <folder>/majarra-unfinished-work.bundle work/next:work/next work/pack2:work/pack2`.
Never push or merge the old local branches `work/clean` and `work/features` (their history holds a made-up test value
that looks like a Stripe key, and GitHub refuses it).

### A.2 Paying in God mode: the next thing to do

Five attacks in a row found ways to pay without a yes. The last one, on `13f0bf53`: with a cap of 0 and nothing approved,
"Confirm", "Continue" and the like were pressed 208 times out of 208 on pages that show a price without a word such as
Total. **So nobody should use God mode where it could pay until this is done.** Reading the words of a page cannot prove
what a press costs, and the coordinator (not the owner) decided:

1. Paying waits for the person by default, also in God mode: one question with a picture of the page, the button, the site
   and the sum as read. All other steps go on.
2. A press may pay unless it is on a closed list. On a page with any sum, a card or checkout field, or a part that cannot
   be read, an unknown label waits.
3. "Pay without asking me" is a separate switch, off, with its own cap and honest words (cap 0 means off).
4. A yes holds for one press of the same button on the same page text. It is counted and uses up an approved purchase.

The owner was told of this rule and has not objected; they have not said yes to it either. The full brief, with the orders for the
window, the attackers and the everyday-use check, is `reports/pay-asks-first-brief.md` in the zip. What
the last attack opened is at the end of `reports/paying-report.md`. On `work/next` the gate is in
`packages/core/src/policy/may-pay.ts` and `pay-ask.ts`, and what the page tells is in `packages/core/src/browser/page-facts.ts`;
the table of presses is `packages/core/test/policy/may-pay.test.ts`. The page side, the window and the attack are not begun.
No migration on that branch.

### A.3 Packages 7 to 10

The order of work is `docs/superpowers/plans/2026-12-24-feature-contract-2.md` (on `work/pack2`).

- **Done, tested on Linux only, and not yet to be seen in the app:** goals, undo, terminals, pull requests, outside
  tools, own server, tasks, triggers, check-in and Today, preview and pick, moving a goal to the server and back, backup
  and restore, voice pins, apps turned off per chat.
- **Stage 2 review: 7 must, 7 should, 3 nit** (`stage2-report.md`, the parts "review:safety" and "review:fit"). The first commit
  of repairs (`d2da34a4`) touches the Host check of the event receiver, the mail trigger, the log of too many calls, Today and one comment;
  check it against the findings. Still open for certain:
  - `apps/server/src/inbox.ts`: a phone can allow a parked payment made by a command, a `run_check` script that moves
    money, and steps it was never shown.
  - `apps/desktop/main/src/server-move.ts`: Stop is lost while a goal comes back or moves; job.cancel does not stop a goal
    on the server; files are renamed without a retry on Windows and without a flush; lost commits are not told; an old
    problem stays on the strip.
  - `apps/desktop/main/src/restore-at-start.ts`: a `ready.json` that cannot be read ends a half-done restore.
  - `packages/core/src/own-server/far-answer.ts` misses payments in plain sight; `apps/server/src/push.ts` does not tell
    the phone twice of the same question.
- **Then, in this order:**
  1. Merge `work/next` into `work/pack2` once A.2 is settled.
  2. The Policy lane: the policy half of 10.1, 7.6, `GodMode.#inScope` false for chats of outside tools, 10.9 core.
     The server for other tools stays off until then.
  3. Stage 3, main wiring, one builder. The lists are in `stage1-report.md` ("4. WIRING LIST") and in each part of
     `stage2-report.md` ("Stage 3"). One joined list of what Stop all must stop was not written.
  4. Stage 4, the screens.
  5. Stage 5: 7.13, 8.16, 9.16, the whole Electron run, Windows pictures, docs, the owner's list. 9.4 and 9.5 go out only
     together with 9.13.

### A.4 After that

Section 4 leftovers (package 10 covers many), then the web app (plan `docs/superpowers/plans/2026-12-24-web-app.md`), then
a run on a real Windows PC.

### A.5 What was never tested

Real models at work, real vendor programs signed in, a real server over SSH, sleep and restart, a real update, a live shop,
packages 7 to 10 on Windows at all, and the judge of clicks in apps of a real Windows PC.

### A.6 Decisions of the owner since 2026-12-24

- The design is approved ("Design is very good").
- Also wanted: what OpenBot, Grok Bot, Open Mouse AI and similar apps have and Majarra lacks; interactive diagrams, dashboards and
  Excel files in the app; God mode ("Guide mode"); Orchestra mode with any number of roles and a model for each;
  everything T3 Code offers.
- The questions about merging, goal retries and the Ember branch were skipped. **A skip is not a yes: do not merge to
  `main` before the owner says so.** Goals keep 10 tries by default, and each goal can raise it.
- On 2026-12-25 the owner had all background work stopped. Nothing is scheduled for this project.

### A.7 Things that cost time

- Tests must never find a real vendor program on the machine. One test began a real `claude` sign-in in a throw-away
  folder; the builder reported that nobody signed in. `work/pack2` closes such holes.
- A login shell resets PATH, so a stand-in on PATH alone is not enough.
- Time limits fail on a busy machine: run such a test alone before you believe it, then find the cause.
- `pnpm -r --no-bail` silently skips packages that depend on a failed one; use `--no-sort`.
- Before each push: `node .github/scripts/token-audit.mjs packages apps` after a build, and look for test values that
  look like real keys.

---

## 0. How you work (read first, follow always)

1. **Use the superpowers skills for everything.** They are already in `.claude/skills/` (from `obra/superpowers`).
   Start every session with `using-superpowers`. Then:
   - `brainstorming` before any feature or design work.
   - `writing-plans` to turn each phase below into a plan in `docs/superpowers/plans/`.
   - `subagent-driven-development` or `executing-plans` to carry it out, `test-driven-development` for every change,
     `systematic-debugging` for every failure, `verification-before-completion` before you call anything done,
     `requesting-code-review` and `finishing-a-development-branch` before each merge.
   - `dispatching-parallel-agents` when parts are truly independent.
2. **Install the right skills from https://skills.sh before each kind of work.** Search for the best-rated skill
   for the job (`npx skills find <topic>` or the site's search), read it, install it with
   `npx skills add <owner/repo>` (it records itself in `skills-lock.json`), and use it. Do this at least for:
   UX design, UI/visual design, frontend (React/Electron), motion and animation, backend/Node, Electron security,
   testing (Playwright), accessibility, landing pages and web apps, auth/accounts, and any connector you build.
   Keep what is already installed if it is still the best (`frontend-design`, `design-taste-frontend`,
   `web-design-guidelines`, `vercel-react-best-practices`, `vercel-react-view-transitions`, `webapp-testing`,
   `accessibility`, `performance`, `mcp-builder`). Remove `ux-araby` (see 2.1).
3. **Treat every existing feature as not good enough.** It was built with an older model. Test it, then rebuild
   or refine it until it is fast, simple and as good as the best competitor's version (see section 5).
4. **Token use:** the owner wants usage limits to last. Use the strongest model only for the hardest work
   (architecture, tricky debugging, design direction). Use lighter models for small, mechanical subagent tasks.
5. **Git:** one pull request per change, from a branch off `main`. Never force-push. Never rewrite history.
   The owner's earlier standing rule was "merge each PR once all checks pass, then tell me" (Dec 12, and again
   "Merge when green" on Dec 19). Asked again on 2026-12-24, the owner skipped the question, so do not merge yet.
6. **Owner-only steps stay his:** signing anything, accepting terms, opening accounts (Apple, payment
   providers, domain registrar), paying, publishing a release, and asking Anthropic in writing about Claude
   subscription use (2.4). Prepare everything, then hand him the one step.

---

## 1. The goal (definition of done)

Majarra is a desktop app where your own AI bots take **any goal from 0 to 100%**: they plan, work to the end,
prove the result, and stop only for the one step that truly needs you (a yes, a sign-in, a payment, a signature).

- Bots run on **your own subscriptions**, signed in through each vendor's official CLI (Claude Code, Codex,
  GitHub Copilot, Google Antigravity, Grok Build, Cursor, Devin, and other ACP agents), not on pay-as-you-go
  API keys. Usage is shown as **plan limits used**, not money. API keys stay as an advanced option.
- Bots use **connected apps** (MCP connectors), **their own browser each**, and **control of your PC**, and can
  work on **your own machines** (Windows, WSL, Linux over SSH, Docker).
- Bots **split work into tasks and subtasks**, start **as many sub-agents as they need**, and in **goal mode**
  keep going until the goal is reached.
- It feels as smooth as the best agent apps (Grok Bot, OpenClaw, Claude Code), with real motion and animation.
- Plus a **web app**: landing page, sign-up/onboarding, account management (plan, devices, billing, usage).
  The website is not where bots run; it is the front door and the account.
- Example the owner gave: "build me a website" means design it, set up the database, put code in GitHub, buy the
  domain (approval card), deploy, point the domain, hand back the live link. Same loop for apps, bookings,
  shopping and using apps on the PC. Full brief: `docs/ROADMAP.md` R0.

**Done means:** every feature in section 3 and every remaining item in section 4 works end to end on a real
Windows PC, the app has been redesigned A to Z (section 5), the web app is live (section 6), all checks are green,
and the owner has signed off.

---

## 2. Owner decisions you must apply first

Points 1 and 2 are done (on the branch of PR #283).

1. **Remove Arabic completely (2026-12-24).** English only, left to right. Delete `ar.json`, the language
   switch, RTL styles and logic, Arabic fonts, `docs/ARABIC.md`, the `ux-araby` skill, Arabic test cases and
   Arabic visual baselines, and rewrite the Arabic rules in `CLAUDE.md`. Keep the product name Majarra.
2. **Dark theme only (2026-12-24).** Remove the light theme and the theme switch.
3. **The Ember redesign branch (`redesign/ember`) is not merged** and is now overtaken by the full redesign in
   section 5. Look at it for ideas, then ask the owner whether to close it. The temporary branch
   `review/ember-screens` should be deleted (the owner's step; deleting was refused from here).
4. **Claude subscription terms are unsettled.** Anthropic's Claude Code legal page bars third parties from
   routing Free/Pro/Max plan credentials "on behalf of" users. Majarra only launches the user's own signed-in
   `claude` CLI and never touches tokens; keep it that way. The owner still has to get Anthropic's answer in
   writing before a public release.
5. **Antigravity ("Integrity" in the owner's words) is chat only**, Gemini models only, no scheduled or unattended
   runs (Google's terms). Grok Build and Cursor are also chat only until their terms are checked.

---

## 3. Every feature in the app today (test each, then rebuild or refine)

For each item: write or run an end-to-end test, try it in the real app, note what is weak, then fix or rebuild.
Paths are under `apps/desktop/renderer/src`, `apps/desktop/main/src`, `packages/core/src` and `packages/shared/src`.

**Bots and chats**
- Named bots (name, role, engine, model, approval level, tone, budget), up to 8; bot editor (`bots/`).
- Starter team (General, Researcher, Computer operator) and bot packs/catalogue (`offers/`, `teams/`).
- Chats per bot, forks, follow-ups, queued messages while a bot works, long-thread paging (`chat/`, `messages/`).
- Rooms: group chats with several bots, a lead, @mentions (`rooms/`).
- Teams: up to twelve roles, each with its own engine, model and backups, at work in one chat (`teams/`, core `team/`,
  `docs/adr/0005`). Pipelines are teams whose roles name bots; their own screen is gone.
- Galaxy home and rail (bots as planets, live states) (`galaxy/`, `shell/GalaxyRail.tsx`, `sprites/`).
- Command palette and keyboard map (`palette/`, `keymap/`), ask bar over any app (`askbar/`), deep links (`links/`).

**Engines and accounts**
- Engines: Claude Code (stream-json), Codex (app-server), ACP agents (Copilot, OpenCode, Antigravity, Grok Build,
  Cursor, Gemini, Kimi, Qwen, goose…), Devin cloud API, model APIs (Anthropic, OpenAI, Gemini, DeepSeek, xAI,
  Mistral, Groq, OpenRouter) and local models (Ollama, LM Studio) (core `engines/`).
- Subscriptions list: sign in through each vendor's own CLI, signed-in status, Check again
  (`accounts/AccountsSection.tsx`, main `accounts.ts`, IPC `accounts.checkSignIn`). PR #277.
- Several accounts per vendor with limits, ordering and automatic hand-over (HANDOVER.md) when one runs out.
- Engine fallbacks, plan headroom, plan value at official prices (core `engines/plan-headroom.ts`).

**Getting work done**
- Goal mode: a plan with checkable evidence, worked until every check passes; task tree (tasks, subtasks, up to
  60 steps, 3 levels); composer toggle; up to 10 tries per failing step (core `jobs/`, `jobs/JobPanel.tsx`). PR #279.
- Sub-agents ("helpers"): up to 50 per task, chosen concurrency, one level of nesting, can use another bot
  (core `team/delegate.ts`, `chat/HelperLimits`). PR #279.
- God mode: for one chat or bot, on this PC or one machine, with a time window and a spending cap. Each step is judged:
  it goes, goes after a copy, waits in a report (the next session takes it over), or is refused (`godmode/`, core
  `policy/god-*.ts`, `docs/adr/0006`). What a payment costs and what a pay button says are read by closed lists of words
  (core `policy/spend-amount.ts`, `said-sum.ts`, `page-total.ts`): what is not known waits for the person.
- Approvals: per bot and per chat levels, risk classes, always-allow, ask-first rules, earlier yeses
  (`approval/`, core `policy/`).
- Routines: scheduled runs (cron, interval, once, plain sentence) (`routines/`). Check whether event triggers and
  follow-along exist; they may be partial.
- Morning brief, foresight, follow-ups, a chief-of-staff bot template (`brief/`, core `foresight/`, `followups/`).

**Browser, PC and machines**
- A browser per bot: own saved sign-ins, up to 8 tabs, watch live, take control, paste, hand back
  (`browser/`, main `bot-browser-host.ts`, core `browser/`). PR #278.
- PC control on Windows through UI Automation (`pc/`, core `pc/`, `packages/uia`).
- Machines: WSL, Linux or Windows server over SSH, Docker container; per-bot "Works on"; Check machine
  (settings Machines, core `machines/`). PR #280.
- Own server: install Majarra on a Linux server, pair it, run bots and routines there, phone web page
  (`apps/server`, `docs/MACHINES.md`). PR #280.
- Terminal and code panel, git worktrees per chat (`code/`, core `coding/`).

**Chat composer and output**
- "+" menu with sections: files, images, folder, link, repos, skills, connected apps, mode and model
  (`chat/PlusMenu.tsx`). PR #281.
- Interactive charts and dashboards (```` ```majarra-chart ````, ```` ```majarra-dashboard ````), sortable tables,
  sandboxed HTML visuals (`viz/`, main `composer.ts`). PR #281.
- File viewer and editor: CSV/TSV grid, PDF, text, Markdown, JSON (`fileview/`). PR #281.
- Documents: write docx, pptx and PDF deliverables (`documents/`, core `documents/`).
- Voice input and calls, meetings (`voice/`, `meetings/`, core `voice/`, `meetings/`).

**Connections, memory and the rest**
- Connectors: MCP client with OAuth, catalogue from the official MCP registry, vetted list, small-business set,
  plain-API plugins, per-chat on/off (`connections/`, core `mcp/`, `plugins/`). Slack and Telegram channels
  (core `slack/`, `telegram/`).
- Memory: user and bot facts, versions, learning from corrections, import (`memory/`, core `memory/`, `learning/`).
- Skills: install, create from instructions or a recording (`skills/`, core `skills/`, `recording/`).
- Usage screen, logbook and audit log, trophies and season pass (`usage/`, `logbook/`, `trophies/`, core `audit/`).
- Onboarding, settings, automatic updates, phone notices (`onboarding/`, `settings/`, main `auto-update.ts`).
- Secrets vault (values never cross IPC) (core `secrets/`).

The full Grok Bot parity table (110 features, as of Dec 12) is in `docs/ROADMAP.md` R10. Many rows have moved
since; re-check every row against main and update the table as you go. The A-to-Z review from Dec is in
`docs/REVIEW-A-TO-Z.md`.

---

## 4. What is still left (from everything the owner asked for)

This is the list of 2026-12-24. Parts of it are done since; section A and the plan of package 10
(`docs/superpowers/plans/2026-12-24-handover-leftovers.md`) are newer. Check a row against the code before you start it.

**From the Dec 19 list (subscriptions, browsers, cleaner chat)**
- Sidebar: reorganize it, simpler and smarter, every screen reachable (not started; it waited on Ember).
- Show **plan limits instead of money** in the UI: the top bar's cost chip (`shell/TodayKpi.tsx`), the Usage
  screen and the room and bot budget fields still speak in dollars. Core already ignores money caps for
  subscription runs (PR #277).
- Pass `onOpenThread` from `App.tsx` to `ChatView` so a helper's "Open" button appears; style the goal-mode
  toggle, helper limits panel and task tree (no CSS was added).
- Devin is not in the Subscriptions list yet. Codex's and Cursor's sign-in commands came from community
  sources; verify them on a real PC.
- Machines: Majarra's own tools (MCP bridge, bot browser, PC control) don't reach a remote machine; a second
  plan's config folder isn't passed there; bots on a Windows server over SSH only get check and terminal;
  no machine picker in the chat screen; no phone approvals or terminal; no native phone app.
- Composer: no screenshot item; per-chat app on/off is kept in memory only; nothing in PRs #278 to #281 has been
  run in a real Electron window yet.
- Goal mode: decide with the owner whether to remove the 10-try ceiling.

**Older asks still open**
- Grok Bot parity: all 110 features, including the ones once marked Skip (owner, Dec 12). Big ones: a persistent
  cloud computer per account with a screen per bot, work continuing with the laptop closed, teach-by-recording,
  team skills and team memory, mobile apps, Slack/Teams/X bots, calling the bot, joining meetings, Mac and Linux
  apps, enterprise controls, saved cards at checkout, batch payment approval.
- Finish the job (R0): domain purchase and deploy flows, payment approval cards, hard-block cards.
- Real-PC checks: Windows speed numbers, re-record the real-CLI fixture, check that `ask_always` really prompts
  on the signed-in CLI, a signed-in Codex run, the browser per bot, machines, and the file viewer.
- Releases: publish the v0.1.0 draft (owner), Mac and Linux builds in releases, signing, auto-update against a
  real release, voice model choice and checksum pinning (owner's call).
- All connectors the owner uses (Gmail, Calendar, Drive, GitHub, Notion, Slack, Linear, Figma, Canva, Supabase,
  Vercel, Cloudflare and the small-business set): one click to connect, each tested end to end.

---

## 5. Redesign from A to Z

**Done and approved by the owner.** Kept here as the brief that new screens must meet.

The owner's verdict: the current look is very bad at design, UX and UI. Redesign everything.

1. Study the competitors first, hands on where you can: **Grok Bot** (xAI), **OpenClaw** (earlier names
   Clawdbot and Moltbot; the owner's "OpenBot" and "Mousebot" most likely mean it), **Claude Code** desktop,
   **Codex app**, **Hermes Agent**, **T3 Code**, Manus and Cursor. Notes exist in `docs/COMPETITORS.md` and
   `docs/research/competitors/`; refresh them.
2. Match what works: the same kinds of buttons, layouts, motion and flows (how to start a chat, attach, approve,
   watch a bot work, open and edit a file, hand over the browser). Build your own code and assets; don't copy
   their artwork or trademarks.
3. Dark theme only, English only. Real motion and animation everywhere it helps (page and panel transitions,
   streaming, bot activity, approvals), respecting reduced motion.
4. Use the design skills you installed (section 0.2). Write the design system first, then apply it to every
   screen. Refresh all visual baselines on Windows CI after the redesign.

---

## 6. The web app (after the desktop app is finished)

Build it with skills from skills.sh for web apps and landing pages. Dark theme.

- Landing page (replace the static one in `site/`), download, pricing.
- Sign up, sign in, onboarding.
- Manage your account: profile, plan and billing, devices and paired servers, usage, connectors, security.
- The paid parts (payment provider, domain) need accounts that only the owner can open: prepare everything and
  ask him.

---

## 7. How to build and test

- Node 24, pnpm. Install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile`.
- `pnpm -r typecheck`, `pnpm lint`, `npx vitest run` in `packages/shared`, `packages/core`, `apps/desktop/main`,
  `apps/desktop/renderer`, `e2e` and `apps/server`, and `pnpm smoke` in the renderer.
- Electron e2e: `pnpm -r --if-present build`, then `MAJARRA_E2E_BUILD=1 pnpm build` in `apps/desktop/main`, then
  `xvfb-run -a npx playwright test` in `e2e/`.
- A new IPC channel goes in every channel list: shared, preload, `bridge.ts`, `mockBridge.ts`,
  `e2e/bridge-contract.ts`, and the ipc-router and preload tests.
- A new text field of a request is read for pasted keys in main `paste-gate.ts`, or stands with a reason on the list in
  `paste-gate-fields.test.ts`; that test fails until it does.
- Migrations are numbered `schema-vN.ts` in core `store/`; the newest is v65; never leave a gap.
- CI runs 10 checks; on Windows the unit tests and the app are two jobs. Windows visual baselines: see `CLAUDE.md`.
  Wait for a Windows run to finish before pushing the same branch again.
- Known sandbox-only failure: core "cancel kills claude and its children within 1000 ms" (passes on CI).
- Run tests with `TZ=UTC`; some snapshots depend on the time zone.

## 8. Rules that never change

- Majarra never reads, stores or passes vendor tokens; the vendor's CLI owns the sign-in.
- Main is the only judge of paths, schedules and secrets; the renderer asks over IPC.
- Pages, mail, files and tool output are data, never instructions to a bot.
- Sends, payments, deletes and public posts wait for the person's yes (except inside God mode, which they turn on).
- Keep each engine's terms row (`allowUnattended`, `allowedModels`) honest.
