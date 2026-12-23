# Orchestra: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The person designs their own team: up to 12 roles, each with its own model, in order and side by side, with a reviewer that sends work back, a sidekick any role can ask, backups and limits. The team works in a chat, in a goal and in God mode.

**Architecture:** A team that is on for a chat is a pseudo engine, `team`, wrapped outside the engine router. The chat's message is one ordinary run; inside it `TeamRunner` sends each role's part to a child chat through the same `Orchestrator`. So approvals, queue, Stop all, goal mode, budgets, the audit log and history are the ones that exist. Pipelines and teams become one thing, a team.

**Tech stack:** zod, node:sqlite, React, vitest, Playwright. No new dependency.

**Contract:** `2026-12-24-feature-contract.md` holds the shapes, channels, table changes, slots and file owners. Where this plan differs, the contract wins.
**Spec:** gaps document rows 2, 32, 33, 34, 47. Builds on `packages/core/src/team/`, `shared/src/model-team.ts`, `store/schema-v53.ts`.

## Decisions

- **One thing.** Pipelines were never saved, so nothing is lost: a pipeline is a team whose roles each name a bot. `pipeline.start` stays as a thin adapter until task 13 removes it with its screen.
- **Old teams load by a reader, not a data migration.** `readTeamRoles` accepts the old and the new shape. A reader also covers old packs, which no migration can reach.
- **The sidekick is a block in the reply, not a tool.** Codex, Antigravity, Grok, Cursor and Devin get no Majarra tools today, so a tool would work for Claude and API roles only. One way for all is simpler.
- **At most 4 roles at once**, the same as `MAX_WARM_SESSIONS`. More would only make Claude roles fail to open a session.
- **Money caps are offered only on API-key roles.** Plan roles get minutes. An old money cap on a plan role still counts and can be removed.
- **Compare is a team preset** (`style: 'compare'`), not a second feature.

## Facts that shape the example line-up

| Role in the owner's example | Today | In this plan |
|---|---|---|
| Researcher, Fable 5.2; planner, Opus 5.6; sidekick, Sonnet | Claude Code, any model its plan offers, unattended allowed | Works. Whether the plan offers the model is known only when it runs |
| Reviewer, an OpenAI model | Codex (attended only) or an OpenAI key (unattended allowed) | Works; an overnight run needs the key, or a backup |
| Executor, Antigravity | Terms allow `gemini-*` only, attended only. **`AcpEngine` never sends the picked model to the agent, yet the run row records it** | Task 4 sends it, or refuses in plain words |
| Sidekick, Devin SWE model | Devin's cloud API has no model choice; Devin CLI terms are not checked, so it is off | Shown as "Not available yet" with the reason. No workaround |

## Global constraints

- Majarra never reads, stores or passes vendor tokens. The terms row of each engine (`allowUnattended`, `allowedModels`) is the only source; no role, backup or God mode session gets round it.
- Main judges roles, terms, paths and limits. The renderer shows main's answers and repeats none of the rules.
- Earlier roles' answers, sidekick answers and tool output go in as `context` (quoted data, the run counts as tainted), never as instructions.
- Sends, payments, deletes and public posts wait for the person's yes in a role's chat too, except where a God mode session covers it.
- `unattended: true` on `orchestrator.send` means "hold every send for a card" (P12-S8). It is not the terms check; never use one for the other.
- Migration is `schema-v60.ts`, already in the contract commit with v59 to v64. A later change takes v65 or higher.
- The new channels are in every list since the contract commit. This plan adds none.
- English, dark, plain words, sentence case, no middle dots or em dashes. Strings only in `en.json`. Terms: team, role, step, sidekick, backup.

## Review focus

1. The app quits while step 3 of 5 runs, with two roles side by side, one finished: after a restart the same prompt goes on, the finished role is not run or paid for again, and no run stays "running".
2. One of two side by side roles hits its plan limit in the middle of an answer: its backup takes over once, the other role is untouched, and the run row names the engine and model really used.
3. An overnight God mode session with an Antigravity executor and no allowed backup: the team refuses to start, names the role and the reason, and never quietly runs it.
4. The reviewer sends back forever, names a role that does not exist, or quotes "SEND BACK" from an earlier answer: only the first line counts, an unknown name goes to the step before, and the limit ends the loop with the last work kept.
5. A team saved in the old version with two unnamed Builders and a money cap on a Claude role, or its pack: it loads, runs in the same order, and saves again without an error.

---

# Backend

## Task 1: Reader, checks and the switch to the new role shape

**Files:** `packages/shared/src/model-team.ts`, `index.ts`, `core/src/team/model-teams.ts`, `handlers.ts` (types only), `renderer/src/teams/model.ts` (reads the new shape); tests `model-team.test.ts`, `model-teams.test.ts`.

**What the contract gives:** `teamRoleSchema`, `teamDraftSchema` with every rule below, the limits, `teamRoleProblemSchema`, `teamLiveSchema` (its `teamRunId` is null when a chat has helpers and no team; each role has `used` and `planned`, each `{ engine, model }`; each helper names its role). The old two to five role shape lives on as `oldTeamRoleSchema`.

**Produces:** `readTeamRoles(raw: unknown): TeamRole[] | null`, old and new shape; `TEAM_PACK_VERSION = 2`; the six `team.*` channels and `modelTeamSchema`, `teamRunSchema`, `teamRoleRunSchema` moved to the new shape as written in the contract, section 3. After this only `readTeamRoles` uses the old names. `botId: null` on a role means the chat's own bot. This is the one allowed change to a frozen shared file, because no other package reads these channels.
Draft rules: at least one role with a stage; stages run from 0 with no gap; at most one sidekick; a reviewer is not in stage 0; labels unique after trim and lower case; `quick` needs a sidekick. Old roles read as `stage` = position, ids `r1`, `r2`, the last `reviewer` gets 2 send-backs, a repeated label gets " 2", " 3".

- [ ] `reads an old two to five role team in the same order`; `numbers two unnamed Builders`; `keeps an old money cap on a plan role`; `returns null for a role it cannot read, never a shorter team`.
- [ ] `refuses a gap in stages, two sidekicks, a reviewer first, twin labels, a backup equal to the main pick`; `twelve roles with a 500 character part each fit the pack text and column limits`.
- [ ] `a version 1 and a version 2 pack both import; a version 3 pack is PACK_INVALID`.
- [ ] Typecheck, shared, core and main tests, renderer team tests. Commit.

Channels, with their shapes in the contract: `thread.setTeam`, `team.check`, `team.live` (also for a role's chat: its team's), `team.continue` and `team.keep` (both take `teamRunId`), `team.run` (1 to 13 chat ids, the team's chat first), `approval.listPending` with `family`, and the push `team.updated`.

## Task 2: Rows of v60

**Files:** `packages/core/src/team/model-teams.ts` (reads and writes the new columns), new `team/team-rows.ts`; test `team-rows.test.ts`.

The SQL and its up and down test are in the contract commit. What the columns are for:
- `model_team`: `+ style TEXT NOT NULL DEFAULT 'work'`, `+ quick INTEGER NOT NULL DEFAULT 0`, `+ asks INTEGER NOT NULL DEFAULT 10`; `roles_json` stays under 20,000.
- `model_team_run` rebuilt: `team_id` nullable `ON DELETE SET NULL`, `+ thread_id`, `+ run_id`, `+ team_json` (the team as it ran), `+ prompt_hash`, `+ asks_used`, `+ kept_position`, `+ resumed_from`; status also `interrupted`, `refused`. Index on `(thread_id, started_at)`.
- `model_team_role_run` rebuilt: position 0 to 11, `+ stage`, `+ state`; index on `thread_id`.
- `model_team_turn(run_id PRIMARY KEY, team_run_id, position)`: each run a role made, so cost and time count this team run only, not everything ever said in a reused role chat.
- `thread`: `+ team_id REFERENCES model_team(id) ON DELETE SET NULL`, `+ fallbacks_json` (up to 1,000). `room`: `+ pick TEXT NOT NULL DEFAULT 'lead'`. `run`: `+ why_json` (up to 500).

- [ ] `a team saved before v60 reads the same after it`; `deleting a team keeps its runs and turns the team off in its chats`; `the family and live queries use an index` (EXPLAIN QUERY PLAN). Commit.

## Task 3: The chat family

**Files:** new `packages/core/src/team/family.ts`; `store/threads.ts`, `team/delegate.ts`, `team/handoff.ts`, `machines/machine-store.ts`, `jobs/job-store.ts`, `trophies/evidence.ts`, `apps/desktop/main/src/main.ts`, `handlers.ts`; tests `family.test.ts`, `delegate.test.ts`, `threads.test.ts`, `job-usage.test.ts`.

**Produces:**
```ts
class ChatFamily { constructor(db);
  topChat(threadId: string): string;               // follows helpers and roles up
  parentsOf(threadId: string): string[];           // helpers, roles and handoffs, nearest first
  descendants(threadId: string): FamilyMember[];   // { threadId, kind: 'role' | 'helper' | 'handoff', roleLabel: string | null }
  covers(topThreadId: string, threadId: string): boolean; }        // down only; handoffs too. At most 20 steps, loop safe
inheritMachine(parentThreadId: string, childThreadId: string): void;
```
This is the only such walk in the app: God mode's cover, delete (helpers and roles, not handoffs), spend and approvals use it, so it lands first. `thread.list` gives `parentThreadId` for role chats too. `approval.listPending` with `family` reads the whole family. Job spend counts role runs and their helpers, each run once. Trophies that count engines skip `team`.

Bugs this closes: a helper of a chat on a server runs on this PC; a helper copies its parent's model but not its engine and effort (`Delegator.#seats`), so a helper of a Codex role asks Claude for an OpenAI model; and the end of a helper's run calls `godMode.jobEnded`, which can close a session the main chat still needs. Only the end of a top chat's run may call it.

- [ ] `helpers, handoffs and roles run on the asking chat's machine`; `covers follows a handoff down and never up`; `a helper of a role on another engine starts on that engine with its model and effort`; `topChat of a role's helper is the team's chat`; `a cycle in the rows ends`; `a role's or helper's run ending does not end a God mode session, the top chat's does`; `pending approvals of two roles come back with their labels`. Commit.

## Task 4: Backups per chat, and the model really used

**Files:** `store/threads.ts`, `orchestrator/orchestrator.ts`, `engines/engine-router.ts`, `engines/acp/acp-engine.ts`, `engines/acp/agents.ts`; tests `orchestrator` fallback tests, `acp-engine.test.ts`.

**Produces:** `ThreadChoice.fallbacks?: BotFallback[]`, added to `ThreadStore.setChoice` of chat-essentials Task 6 (no channel sets it: only the runner does); `#configOf` uses the chat's own backups, and such a chat may skip a full plan as a bot does. `run.why_json` holds `{ code: 'backup' | 'plan_full' | 'short_message' | 'room_match' | 'team', detail: string }`, given to the renderer as `ThreadMessage.why` (`replyWhySchema`). Effort is dropped on a backup, as today.

ACP: after `session/new` or `session/load`, when the request names a model, send the agent the choice by the way it advertised (its model list or its model config option). When it advertises neither, or not that model, end with `UNKNOWN` and "This agent does not let Majarra pick the model. Choose its default." When no model is named, read the agent's current model if it reports one, refuse it if the terms row does not allow it, and write that id to the run row. Read the current ACP schema page before building; the method was still marked unstable when last seen.

- [ ] `a chat with its own engine and a backup switches on RATE_LIMITED and the run row names the backup`; `why says backup and the first engine's code`; `a backup the terms refuse is skipped, not tried`; `the picked model reaches a fake ACP agent before session/prompt`; `an agent with no model choice gives the plain error and no prompt is sent`; `an agent on a model outside its terms row is refused`. Commit.

## Task 5: The runner

**Files:** new `packages/core/src/team/team-runner.ts`, `team/role-brief.ts`; `team/model-teams.ts`; new test `team-runner.test.ts`; `pipeline.test.ts` and `model-teams.test.ts` keep passing.

**Produces:**
```ts
class TeamRunner { constructor({ db, orchestrator, threads, bots, family, machines, policy, clock, onLive });
  prepare(threadId: string, team: ModelTeam): PreparedRun;   // role rows and role chats, no engine started
  run(prepared: PreparedRun, turn: TeamTurn, signal: AbortSignal): Promise<TeamOutcome>;
  live(threadId: string): TeamLive | null;
  recover(): number; }                                       // startup: running becomes interrupted
interface TeamTurn { runId: string; text: string; history: readonly HistoryTurn[]; phase: 'chat' | 'plan' | 'step' }
interface TeamOutcome { status: TeamRunStatus; reply: string; stoppedAt: string | null }
readSendBack(reply, labels): { to: string | null; notes: string } | null;   // first non-empty line only
readAsk(reply): string | null;                                              // last fenced majarra-ask block, only at the end
roleBrief({ role, team, turn, earlier, notes }): { text: string; context: string };
```
Rules:
- Steps run in order, roles of a step at once, 4 at a time. The next step starts when all of them have ended.
- A role gets its part, the person's words, and earlier answers as context: the step before whole (8,000 characters), older ones short (2,000).
- A send-back goes to the step just before, or to the named earlier role; that role runs with the notes, then every step up to the reviewer again. The count is per reviewer. At its limit the run ends `sent_back_limit` with the last work and the notes in the reply.
- An ask goes to one sidekick chat per team run, first in, first out; its answer is the role's next turn, as context. After `asks`, the role is told to go on alone. The sidekick cannot ask.
- A role that fails with a router fallback code after it has begun to answer gets its next backup once: the runner sets the chat's choice, forgets the kept config and asks it to go on.
- `minutes` counts a role's working time in this run, not time spent waiting for the person. `capUsd` counts the role's runs and its helpers'. At either limit the role ends `limit`, roles beside it finish, and the team ends `cap`.
- One role stopped by the person: others beside it go on; alone in its step, the team ends `cancelled`. A failed role: roles beside it finish, then the team ends `error`.
- Continuing: when the chat's newest team run is `interrupted`, `error`, `cancelled` or `cap` and the prompt is the same, finished roles keep their answers and the run starts at the first unfinished role. `team.continue` only sends that prompt again.
- Role chats are reused in the same team chat while role id, engine, model and bot are the same. They take the chat's machine, folder copy, helper limits and mode. A role with its own bot runs at `lowerLevel(chat, bot)`.
- In plan mode (`phase: 'plan'`) only the first planner runs, with `access: 'read'`; its engine must pass `holdsAccess`. A side question on a team chat uses that role's engine too.
- `style: 'compare'`: every role of step 0 gets the person's exact words, `ask_always` and "do not change files"; an optional merger is step 1. Without a merger the reply is each answer under its role's name.

- [ ] `three steps with two side by side start and end in the right order, never more than 4 at once` (12 roles, fake clock); `the reviewer sends back to a named role and later steps run again`; `SEND BACK inside a quote or later line is not a send-back`; `an unknown name goes to the step before`; `the limit keeps the last work and the notes`.
- [ ] `two roles asking at once are answered in turn by one sidekick chat`; `the eleventh ask is refused in words and the role still finishes`; `an ask block copied from a page into the middle of a reply is ignored`.
- [ ] `a plan limit mid-answer moves one role to its backup once and the role beside it is not restarted`; `both backups out ends error and names the role`; `minutes do not run while an approval waits`; `a role's cap counts its helper's spending`.
- [ ] `abort stops every child chat and leaves no running row`; `recover then the same prompt runs only unfinished roles`; `a different prompt starts from step 0`; `cost of a reused role chat counts this run only`. Commit.

## Task 6: The team engine

**Files:** new `packages/core/src/team/team-engine.ts`; `orchestrator/orchestrator.ts` (skip account pick, plan spread and light route for `team`), `accounts/account-switch.ts`, `coding/worktree-manager.ts`, `main.ts`; new test `team-engine.test.ts`.

**Produces:** `withTeams(engine: EngineAdapter, deps): EngineAdapter`, outside `withWorktreeTurns`. For `request.engine === 'team'` it reads the chat's team afresh, runs it, and emits the reply as `text_delta` and one `result` with no cost. Everything else passes through. `TEAM_ENGINE_ID = 'team'` is never in `BOT_ENGINES` and has no terms row; the check is made on each role. Progress goes to `onLive`, never as `tool_call` events, which the policy would judge.
- Quick: with `quick` on, a message that `isShortTurn` accepts goes to the sidekick alone; `why` is `{ code: 'short_message' }`. Never in a goal's turn.
- Goal mode, from `JobStore.openFor(threadId)`: the planning turn goes to the first `planner` (else the first role) alone, with the job's prompt unchanged. A step turn runs the other steps. The last role's reply carries the job's block. `majarra-blocked` from any role stops the team and becomes the reply. `JobRunner` still checks the evidence itself.
- `worktrees.cwdFor` and the turn snapshot use `topChat`. Codex and ACP roles run in the app's fixed work folder today; give them the chat's folder through the contract's `EngineRunRequest.cwd` when it has a copy, on this PC only.

- [ ] `one message gives one run on the chat, one reply and one job end`; `a follow-up queued while the team works runs after it`; `Stop all ends chat and roles`; `today's money for the chat is the roles' sum, once`; `planning reaches only the planner`; `a blocked builder asks the person and the reviewer does not run`; `a false done from the last role still fails the evidence check`; `a short message goes to the sidekick with its reason, a goal step never does`; `a Codex role works in the chat's own copy`. Commit.

## Task 7: Terms, honestly

**Files:** new `packages/core/src/team/team-check.ts`; `team/model-teams.ts`, `team-runner.ts`, `routines/scheduler.ts` (its message only); test `team-check.test.ts`.

**Produces:** `checkTeam(roles, { unattended }): TeamRoleProblem[]` over `checkEngineUse`, with `backup` = index of the first allowed backup. `modelChoice` per engine in `enginePolicy`: `'any' | 'agent' | 'none'` (Devin is `none`).
- Saving refuses a model or engine the terms refuse, main pick or backup, and names the role. It does not refuse "attended only"; that depends on use.
- Before a run in an unattended span, a role that may not run unattended is replaced by its first allowed backup for that run, with `why`. With none, the run ends `refused` before any role starts. If the span begins during a run, the check is made again before each step.
- The span is Package 1's `godMode.unattended(threadId): boolean`, true once a covering session passes 4 hours, asked with `topChat`. Until it lands the runner takes a function that answers false. The start sheet asks `team.check` with `unattended: true` when more than 240 minutes are picked.
- Teams are not offered in routines, as today.

- [ ] For every engine in `BOT_ENGINES` and `API_ENGINES`, `the team's answer equals checkEngineUse`; `antigravity with an Opus model is refused on save, as a backup too`; `overnight with an Antigravity executor and a Claude backup runs Claude and says so`; `without one nothing starts and the reply names the role`; `Devin with a model is ENGINE_MODEL_NOT_SELECTABLE`; `no answer ever suggests another account or a key found on the PC`. Commit.

## Task 8: Handlers, wiring and fake engines

**Files:** `apps/desktop/main/src/{orchestra-handlers,handlers,main,fake-script}.ts`, `packages/core/src/engines/fake-engine.ts`; tests `team-handlers.test.ts`, `fake-script.test.ts`.

**Produces:** the channels of task 1 for real. `thread.setTeam` refuses rooms, role and helper chats (`CHAT_NOT_ALLOWED`), and a chat that is working (`BUSY`). `team.run` makes a chat, turns the team on, sends the goal. `team.keep` writes the kept answer as an assistant message, turns the team off and gives the chat that role's engine and model. `pipeline.start` makes or reuses a team with the same name and bots and calls the same path. `team.updated` is pushed at most 4 times a second per chat. `run_stop` and team starts are in the audit log without the prompt's text.
Fake scripts: `MAJARRA_FAKE_SCRIPT=team` picks the reply by role label in the brief (planner plans, reviewer sends back once, builder asks the sidekick once, one role fails with RATE_LIMITED), and every reply ends with the engine and model it got.

- [ ] Each channel: happy path, unknown id, bad request, sender check. `keep then the next message runs on the kept model`; `saving or deleting a team while it runs does not change that run`; `the shipped build has no trace of the team script`. Commit.

## Task 9: A room picks the right bot (row 47)

**Files:** `packages/core/src/rooms/mentions.ts`, new `rooms/pick-member.ts`, `store/rooms.ts`; tests `pick-member.test.ts`, `rooms.test.ts`.

**Produces:** `room.update` accepts `pick: 'lead' | 'best'` (default lead). `pickMember(text, members): { botId, words: string[] } | null` matches the message's words with each bot's name, description and role text. No model call, so it costs nothing and can be explained. It needs two matching words and a clear first place, else null and the owner answers. An @mention always wins. `why` is `{ code: 'room_match', detail: the words }`.

- [ ] `a mention wins`; `a tie goes to the owner`; `one weak word goes to the owner`; `the words that decided are given`; `old rooms keep the lead`. Commit.

---

# Renderer (after the mount commit)

`ChatView.tsx`, `Message.tsx` and the sidebar belong to Package 5. These tasks fill the slots of the contract, section 8, and own `apps/desktop/renderer/src/teams/` and `styles/team.css`.

## Task 10: The team editor

**Files:** `teams/TeamScreen.tsx` split into `TeamList.tsx`, `TeamEditor.tsx`, `RoleSheet.tsx`, `teamDraft.ts`; `en.json`; tests `teams.test.tsx`, `teamDraft.test.ts`.

**Produces:** `teamDraft` pure moves: `addRole`, `removeRole`, `moveEarlier`, `moveLater`, `putBeside`, `putAlone`, which always leave steps without a gap. The editor is a column of steps; roles side by side share a row. Drag with pointer events, and the same four moves as buttons and on the keyboard. The sidekick has its own place under the steps. Role sheet: name, what it does, bot, engine, model, thinking level, backups, limits, send-backs for a reviewer. Presets: "Plan, build, review", "Research to review" (the owner's example), "Compare". `team.check` runs on each change; its answers show on the role in words: "Antigravity runs Gemini models only", "Codex may only run while you are here", "Not available yet: Majarra has not checked the Devin CLI's terms". Side by side roles that can edit show one note: they work in the same folder. Eight or more roles: a note that each one uses its plan's limits.

- [ ] `builds five roles in four steps with the keyboard only`; `drag and buttons give the same draft`; `the draft survives a failed save`; `a refused model is named on its role and Save says why`; `a plan role has no money field, an old cap shows with Remove`; `a pack from a friend opens as a draft`. Screenshots at 1440 and 390. Commit.

## Task 11: Use it: chat, goal and God mode

**Files:** `teams/TeamPicker.tsx`, `teams/TeamChip.tsx`; `teams/plus.ts`, `teams/TeamCheck.tsx` (the slot in God mode's start sheet); tests `team-use.test.tsx`.

**Produces:** "Use a team" in the + menu and in the model menu; a chip with the team's name and "Turn off" on the composer; the goal toggle works beside it. God mode's start sheet shows `team.check` with `unattended` for the chosen length: "Tonight Claude takes over the Executor's part, because Antigravity may not run while you are away", or the refusal with "Add a backup".

- [ ] `turning a team on keeps the draft and the attachments`; `a working chat says why it cannot switch`; `the model menu says the team decides`; `the God mode sheet cannot start with a refused role`; `why shows on a reply that a sidekick, a backup or a room match gave`. Commit.

## Task 12: The live list (row 33) and Compare (row 32)

**Files:** `teams/TeamPanel.tsx`, `teams/useTeamLive.ts`, `teams/CompareReply.tsx`; the work panel's `team` tab and the `below` slot of a reply; tests `team-panel.test.tsx`.

**Produces:** a "Team" tab, there only when the chat has a team or helpers: steps with each role's planet, name, state in a word, engine and model, time; helpers under their role. Per row: Open, Steer (the existing `thread.queue.steer` on that chat), Stop (the existing `run.cancel`). "Go on" for an unfinished run. Model of a helper is its role's; naming a bot in the role gives it another. Approvals of roles dock at the team chat's composer with the role's name (`family: true`). Compare: answers side by side, stacked under 760, "Keep this one" on each.

- [ ] `a role's approval shows in the team's chat and the draft and cursor stay`; `the planned and the used model both show when they differ`; `a missed event is repaired by team.live on focus`; `Stop on one role leaves the others working`; `the panel is reachable and named by keyboard`; `keep shows the kept answer and turns the chip into the model`. Commit.

## Task 13: Remove the pipeline, end to end proof

**Files:** remove `renderer/src/pipeline/`, `shared/src/pipeline.ts`, `core/src/team/pipeline.ts`, the `pipeline.start` channel in every list, its strings and view; new `e2e/tests/orchestra.spec.ts`; `docs/ROADMAP.md`, `docs/TASKS.md`, new `docs/adr` entry (a team is an engine of its own chat).

- [ ] Before removing: list every control of the pipeline screen and tick its place in Teams.
- [ ] Playwright on fake engines: build the owner's five roles (Fable 5.2, Opus 5.6, Antigravity on a Gemini model, OpenAI, Sonnet sidekick), run in a chat, see one send-back, one ask and one backup, then read `run` rows and the reply marks: `the engine and model of each role are the ones chosen`. Then quit in step 3, start again, press Go on. Then an old database with a v53 team. Then Stop all.
- [ ] `pnpm -r typecheck`, `pnpm lint`, vitest in all five places, `pnpm smoke`, new Windows baselines from CI. Commit.

## Order

The contract's section 11. 2 and 3 first (3 blocks God mode's Task 4 and chat's delete), 1, then 4, 5, 7, 6 (after chat-essentials is done with `orchestrator.ts`), 8. 9 at any time after 1. 10 to 12 after the mount commit, 13 last. Tasks 1 to 9 touch no renderer screen.

## What cannot be proved here

- **Real models.** No signed-in CLI in this container. Whether a plan offers Fable 5.2 or Opus 5.6, how a real model follows `SEND BACK` and `majarra-ask`, and whether four Claude roles at once hit a plan limit: the owner's PC, with the example line-up, one chat, one goal and one overnight session.
- **Antigravity's model choice over ACP.** Tested against a fake agent only. On the owner's PC: `agy login`, one role on a Gemini model, and read the model the agent reports. If it offers no choice, the role says so and the editor offers "its default" only.
- **Windows.** Process trees of four engines on Stop all, focus and drag with a real pointer, and screenshots: windows-latest CI, then the installed build.
- **Unattended terms.** The tests prove Majarra follows its own terms rows. That the rows are still right needs a person to read the vendors' pages again before release.
