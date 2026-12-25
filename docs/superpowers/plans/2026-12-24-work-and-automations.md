# Work and automations: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The person drops a task on a bot and it starts, opens one Today list for everything that finished, failed or waits for them, lets work go on when a plan has room again, and sets up triggers, hooks, API plugins and network rules in the app instead of in files.

**Architecture:** A task is a goal with a place on a list: it starts through the `JobRunner` that exists, and its state is read from `goal_job`. Plan-limit waits and mail checks become extra sources of the one clock, `RoutineScheduler`. Triggers, hooks and setup proposals are rows judged in core and served by three new handler files in main.

**Tech stack:** zod, node:sqlite, node:http, React, vitest, Playwright. No new dependency.

**Spec:** `docs/research/feature-gaps-2026-12-24.md`, rows 17, 18, 19, 20, 48, 49, 55, 56 and "Package 7"; `docs/TASKS.md` GU-4, GU-8, GU-11.
**Contract:** `2026-12-24-feature-contract-2.md` (this is package 7). It holds every channel, shape, table, error code and file owner; where this plan and the contract differ, the contract wins.
**Needs first:** all stages of `2026-12-24-feature-contract.md`, with `CHAT_READY`, `GOD_READY`, `RESEARCH_READY` and `TEAMS_READY` on.

## What the code already has

| Row | There today | Left to build |
|---|---|---|
| 17 | Goals with steps, proof, budget, answers (`core/jobs/`) | Task rows, the screen, drag |
| 18 | "Needs you" and "Coming up" on Home (`galaxy/HomeLists.tsx`), the brief | Results, failures, one list judged in main. The Home list asks only the 20 newest chats |
| 19 | `JobRunner.#waitForRoom` for goal mode and God mode (`job-runner.ts:780`) | It is not stored or shown, forgets itself on restart, `main.ts:1478` never passes `limitReset`, ordinary chats and ordinary jobs stop |
| 20 | Signature checks and event routines (`routines/event-receiver.ts`, `wait-inbox.ts`), local only | Settings, a secret per trigger, filters, log, several triggers per routine, mail |
| 48 | `rolePrompt` holds a bot's instructions; offers and follow-ups are fixed rules with no model | A check-in with what to look out for |
| 49 | Proposals for memory and skills (`core/learning/`) | Yes in chat, setup proposals |
| 55 | Both loaders (`main/api-plugins.ts`, `network-rules.ts`), read once at start | Screens, applying at once |
| 56 | Bot packs, skill import, saved prompts | Hooks, a bundle |

## Calls made

- **A task is a goal, not a new kind of work.** Budgets, approvals, proof, teams, Stop all and history then work with no second copy. A goal started in a chat shows on the list too.
- **The screen is called Tasks, never a board.** "Boards" already names something else.
- **Four columns:** To do, Working, Needs you, Done. A failed task is in Needs you with the word "Failed", because only the person can choose what happens next. No "Failed" column that nobody opens.
- **At most 3 tasks of one bot work at once.** Ten drops would otherwise use up a plan in minutes. The others stay in Working as "Waiting for its turn" and start as places free up.
- **After a limit, only engines whose terms allow unattended runs go on by themselves.** Codex, Copilot, Antigravity, Grok Build, Cursor and Devin show "Go on" when there is room again. This also changes goal mode today, which goes on by itself on Codex.
- **"Continue at 14:00" is a button the person presses.** Nothing is sent after a limit in an ordinary chat unless they did.
- **Going on never costs more than the person agreed to.** At the time it uses the same account and engine as before. A backup that is an API key, or a paid account, is never taken by a go-on: the state becomes `ready` with the reason and the person presses.
- **Tasks that wait for a place start by themselves only after a drop in this run of the app.** After a restart a waiting task of an attended-only engine waits for the person's press; the others start.
- **Pasted secrets.** Slack, Linear, Sentry, PagerDuty and Teams make their own signing secret. Today Majarra expects its own token there, so those signatures can never match unless the service lets the person choose. Each trigger keeps its own secret, made by Majarra or pasted.
- **The receiver stays on 127.0.0.1.** The screen says so. A public address is the person's own tunnel or server, or package 9. Majarra opens no port to the network.
- **A trigger does not lower the bot's level, and does not raise it.** Its run is tainted and unattended, so a Full access bot asks before a command, a send and every other high-risk step.
- **Hooks run after something happened and never block or feed a run.** A hook before a tool would be a second policy beside the policy engine.
- **Yes in chat has its own channel and names the card it answers,** so a card that changes while the person types is not approved.
- **Setup proposals can only tighten safety.** No proposal for approval level, budget, engine terms, apps or folders.
- **A check-in is a routine with a mark.** No other loop. Offers and follow-ups stay free fixed rules; giving them a model would be a hidden cost.
- **API plugin and network files stay the source.** A company may place them. The screens edit the same files.

## Global constraints

- One clock: only `RoutineScheduler` decides that a stored time has come. A task that adds `setInterval` or a long `setTimeout` for a due time is wrong. The timers that exist (follow-ups, offers, brief) stay as they are.
- Main judges paths, times, secrets, filters and signatures. A secret or full path never reaches the window; Copy is done in main.
- Event text, mail subjects and API answers go to a bot only as `context` (quoted data; the run counts as tainted). Filters are plain comparisons, never a model.
- Majarra never reads or passes vendor tokens. `ENGINE_POLICY` rows do not change.
- Sends, payments, deletes, public posts, merges and pushes wait for a yes. Everything this package starts with nobody pressing sends with `unattended: true`, which holds each send for a card.
- Never edit migrations v1 to v65 (v65 is `goal-tries`). This package's tables are v66 (`work`), which lands in the contract commit.
- English, dark, plain words, sentence case, no middle dots or em dashes. Strings only in `en.json`, flat, key prefixes `task`, `today`, `limit`, `trigger`, `setup`, `checkIn`, `hook`, `bundle`, `apiPlugin`, `network`. Terms: task, trigger, hook, check-in, routine, daily cap.
- Finished files are renamed with `moveInto` or `moveIntoNow`, which retry on a Windows lock.

## Review focus

1. The PC sleeps from 13:00 to 09:00 while two chats and a goal wait for 14:00, then wakes, and the plan is full again: each goes on once at most, or moves to the new time, and nothing is sent twice. (Task 3)
2. A hook runs `npm run format` in a folder where a bot, steered by a web page, has just changed `package.json`: the hook does not run, and the log says why. (Task 7)
3. A service sends the same signed delivery twice, or 400 different ones in a minute, or sends while the routine works: one run for the twin, a stop at the hourly limit, and the waiting ones run after it instead of being lost. (Task 4)
4. The person types "yes" as a chat answer while a card appears, or two cards wait, or the card is a payment: it stays a message and no card is answered. (Task 6)
5. An API file placed in Settings names a key label that belongs to another app: that key never goes to the new server. (Task 8)

# Contract commit

## Task 1: Shapes, channels, table (Stage 0, one commit for all four packages)

Built from the contract: `packages/shared/src/{read-payload,work,trigger,automation}.ts`, the 45 channels of this package after `settings.setReadAloud`, the push `work.changed`, `schema-v66.ts`, and the stubs `main/src/{work,trigger,automation}-handlers.ts` that answer `NOT_IMPLEMENTED`. No builder of this package edits a shared file, a migration or a channel list afterwards.

What this package may rely on (names are the contract's): `TaskView`, `TodayView`, `TodayItem`, `LimitView`, `TriggerView`, `Delivery`, `InboundView`, `SetupChange`, `SetupProposal`, `CheckIn`, `ApiPluginView`, `NetworkView`, `HookView`, `HookRun`, `BundleItem`, `WORK_ERROR_CODES`; and on old shapes `jobView.waitsUntil`, `jobView.held`, `routine.origin`, `routine.fired.quiet`, `approval.alwaysOffer` + `sayable`, `AUDIT_KINDS` + `setup_change`.
- [ ] `v66 on a database with event routines, goals and an audit log keeps every row and id, down and up again`; `an event routine has one trigger row after it, with secret old and is_schedule 1`; `every new channel is in every list and answers NOT_IMPLEMENTED`.

# Core

## Task 2: Tasks (row 17)

**Files:** new `packages/core/src/tasks/{task-store,task-runner}.ts`; `index.ts`; tests `tasks/task-store.test.ts`, `task-runner.test.ts`.
**Produces:**
```ts
class TaskStore { constructor(db, { now, newId }); list(): TaskView[]; create(input): TaskView; update(id, patch): TaskView; place(id, before): void; remove(id): boolean; restore(id): boolean;
  adopt(job: Job): void }            // a goal started in a top chat gets a row; helpers, roles and routines do not
class TaskRunner { constructor({ tasks, jobs: JobRunner, threads, bots, limits, onChange });
  move(id, to, { botId, before }): TaskView; jobChanged(job: Job): void; startNext(botId: string): number }
```
What a move means: To do or failed or Done, dropped on Working or a bot, starts (`JobRunner.start({ threadId, goal, persist: true })` with goal = title, blank line, notes). The same bot goes on in the same chat; another bot gets a new chat, and the old one stays in the chat list. Working dropped on To do cancels the goal. A question dropped on Working is `TASK_HAS_QUESTION`. Anything not at work dropped on Done sets `done_by_hand_at`; at work is `TASK_WORKING`. Working with no bot is `TASK_NEEDS_BOT`. A fourth start sets `turn_at` (state `turn`); `jobChanged` calls `startNext`, oldest first. At app start only bots that `mayGoOnAlone` (Task 3) start by themselves; for the others the card says "Start" and the person presses (`task.move` to `working`).
A job with `held` set (package 9) starts no turn here: `moving` and `on_server` give state `on_server` in Working, `restored` gives state `held` in Needs you. Both keep their place of the 3. Removing a working task is refused; a removed task keeps its chat. Deleting its chat puts the task back in To do.
- [ ] `a drop on a bot makes a chat for it and one goal`; `the fourth waits for its turn and starts when one ends, also after a restart`; `another bot gets a new chat, the same bot goes on in the old one`; `a goal from a chat shows once, a helper's never`; `every goal status lands in one column`; `two moves of one task in a row start it once`; `an archived bot's task is in To do with no bot`; `Stop all leaves no task at work and starts none from the queue`; `after a restart a waiting Codex task starts only when the person presses`; `a task whose job is on the server is in Working and starts nothing here`. Commit.

## Task 3: One clock, and going on after a limit (row 19)

**Files (Jobs lane, first):** `routines/scheduler.ts`, `jobs/job-runner.ts`, `jobs/job-store.ts`; new `packages/core/src/followups/limit-waits.ts`; tests `scheduler.test.ts`, `limit-waits.test.ts`, `job-runner.test.ts`.
**Produces:**
```ts
interface DueSource { nextDueAt(): number | null; due(now: number): void }          // scheduler.ts; option `also?: readonly DueSource[]`
RoutineScheduler.nextDueAt(): number | null                                          // over routines and sources; main's due-wake asks this
class LimitWaits implements DueSource { constructor({ db, headroom: (engine, threadId) => { until: number | null } | null, send, mayGoOnAlone, now, onChange });
  offer(threadId): LimitView | null; set(threadId, on): LimitView | null; personSent(threadId): void; clear(threadId): void; clearAll(): void;
  view(threadId): LimitView | null;
  forJob(threadId, engine, signal: AbortSignal): Promise<'go' | 'stopped'> }          // resolves from due(), never from its own timer
// send(threadId, how: 'person' | 'alone'): 'alone' is unattended and may not change account or engine
```
Rules:
- A throwing source never stops the routines or the next arm. Sources are asked after routines. Package 8's `PullWatch` and this plan's `MailTrigger` are sources too. A site or mail wait inside a job stays in `JobRunner`, and package 9's server runs its own `LimitWaits` on its own scheduler.
- Time to wait: the engine's reset time (the account in use first, then `PlanHeadroom`), else one hour. At `until` it asks `headroom` again: still full moves the row to the new time, at most 8 days after `created_at`, then `ready` with a problem. A weekly limit is a real date, so the 24 hour cap in `#waitForRoom` goes away.
- `mayGoOnAlone(threadId, engine)`: `checkEngineUse(engine, { unattended: true }) === null`, asked for every engine of a chat's team. No: the state becomes `ready` and the person presses "Go on" (`limit.set { on: true }`), which sends at once as their own message, not unattended. A chat inside a God mode session that is on goes on by itself without `unattended`, under that session's own limits.
- A chat goes on by one message, sent as `alone`, with `LIMIT_GO_ON_TEXT = 'The plan has room again. Go on from where you stopped.'` Queued messages follow by the queue's own rule. The row is deleted before the send. A busy chat, a deleted chat or a chat the person wrote in since: no send. A daily cap, a budget, or a plan that is still full with only a paid key or another account left: `ready` with that code, and nothing is sent.
- No offer when a backup or another account took the turn, or an account switch waits for a yes.
- `JobRunner` option `limits?: LimitWaits` replaces its `limitReset` option. Ordinary jobs wait too, and no try is used up. `resume()` finds the row and waits the rest before the first turn. `toJobView` gives `waitsUntil`.
- [ ] Fake clock on a file database closed and opened again: `a goal that waits until 14:00 sends nothing at 13:59 after a restart and one turn at 14:00`; `a chat the person let go on does the same`.
- [ ] `asleep past the time, three waits go on once each`; `full again at 14:00 moves to the new time`; `the clock set back an hour sends nothing twice`; `Codex becomes ready and nothing is sent`; `a team with one attended role becomes ready`.
- [ ] `writing in the chat, Stop and delete each drop the wait`; `a money cap at 14:00 shows its reason`; `a source that throws leaves routines on time`; `a go-on never moves to a paid key by itself`; `Go on pressed by the person sends once and is not unattended`; `a God mode chat goes on inside its session and stops when the session ended`; `the wake keeper sees the earliest of all sources`. Commit.

## Task 4: Triggers (row 20)

**Files:** new `packages/core/src/routines/{trigger-store,trigger-gate,mail-trigger}.ts`; `event-receiver.ts`, `routine-store.ts`, `scheduler.ts`, `jobs/wait-inbox.ts`; tests `trigger-store.test.ts`, `trigger-gate.test.ts`, `mail-trigger.test.ts`, `event-receiver.test.ts`.
**Produces:**
```ts
readTriggerCall({ headers, body, source, secret, nowSeconds }): { kind: 'event'; text: string; twinKey: string | null } | { kind: 'challenge'; challenge: string } | { kind: 'refused'; reason: 'no_signature' | 'bad_signature' | 'too_old' | 'not_json' }
matches(filters, body: unknown, text: string): boolean        // every filter; field 'repository.full_name' walks own keys only, '' is the whole text; case is ignored
class TriggerGate { constructor({ store, routines, scheduler, secret: (id) => string | null, audit, now });
  receive(address, headers, body): { status: number; body?: string }; legacy(event: IncomingEvent): number; routineEnded(routineId): void; recover(): number }
class MailTrigger implements DueSource                          // every 5 minutes, only when a mail trigger is on
```
Rules:
- New address `POST /trigger/<address>`, 22 random hex characters (`randomBytes(11)`). It alone takes a body up to 1 MB, since GitHub sends large ones; the text that reaches the bot is cut to `EVENT_TEXT_MAX`. At most 8 bodies are read at once and each within 10 seconds; more answer 503, a late one 408. `/event` and `/queue` keep 64 KB. The old `/event/<source>/<name>` with the old token reaches only triggers whose secret is `old`. `/queue/<name>` stays; a name that cannot be decoded answers 400 (today it throws out of the request).
- Signatures as today, over the raw bytes with the trigger's own secret; plus Teams (`Authorization: HMAC <base64>`, key is the base64 decoded secret) and plain webhook (`Bearer`, or `X-Majarra-Signature: sha256=` over `<X-Majarra-Timestamp>.<body>`, 5 minutes). Unknown address 404 and wrong signature 401 take the same work. The log reason is for the person; the caller gets no words.
- A signed call seen before is `repeat`: `twinKey` is the hash of what was signed and its signature, never an id header, which nobody signed. A Bearer call has none: two equal "deploy done" calls are two events. Majarra keeps twin keys for 30 days, at most 5,000 for each trigger, so an old signed call that somebody recorded starts nothing; the window shows the newest 200.
- `TRIGGER_RUNS_PER_HOUR = 20` for each trigger, then `limited` and one Today row. While its routine works up to 5 calls are `held`, in memory only, and run one after another. After a quit they are `lost` and Today says so.
- A routine may have up to 10 triggers beside its clock time. `RoutineStore` keeps the `is_schedule` row in step with an event schedule; removing it alone is `TRIGGER_IS_SCHEDULE`. A routine switched off answers 202 and logs `off`.
- A trigger's run always carries `context` (the service and the event name when the body is empty), so it is always tainted and always unattended.
- The log shows the newest 200 rows for each trigger; older rows without a twin key go. No body, no header, no sender. Refusals of one reason within a minute are one row with `times`.
- Mail: `from`, `subject` as filters in Gmail's own search, only mail after `created_at`, ids kept as hashes, one run for each mail and at most 5 a look; the routine gets sender and subject as context, and reads the mail with its own tools. Not connected: `failed` once, not every 5 minutes.
- [ ] For each of GitHub, Slack, Linear, Sentry, PagerDuty, Teams and webhook: `a signed call starts the routine; one changed byte is refused and logged`. `the same signed call twice starts one run`; `two equal Bearer calls start two`; `an hour old Slack call is refused`; `another trigger's secret is refused`.
- [ ] `three triggers on one routine each start it`; `a filter on a missing field does not match`; `__proto__ as a field does not match`; `the 21st in an hour is limited`; `calls during a run follow it in order`; `held calls are lost after a restart and say so`; `an old event routine and old token still work`; `the event text reaches the bot only as context and the run is tainted`; `the log holds no part of a body`; `a trigger on a Full access bot still asks before a command`; `an empty body still taints the run`; `a signed call 25 days old is a repeat`; `nine slow callers leave room for the bridge and the old event path`.
- [ ] `a mail that was there before the trigger does not start it`; `one mail seen at two looks starts one run`. Commit.

## Task 5: Check-in (row 48) and Today (row 18)

**Files:** new `packages/core/src/foresight/{check-in,today}.ts`; `routines/{routine-store,scheduler}.ts`; tests `check-in.test.ts`, `today.test.ts`.
**Produces:** `checkInText(lookOutFor: string): string` wraps the person's words when the check-in fires: look at what the bot can already read, change and send nothing, propose instead, and when nothing needs the person answer exactly `NOTHING NEW`. `isQuiet(reply): boolean` (that line alone). One check-in for each bot, off by default, not in the Routines list, every 1 hour to 7 days, same chat. Main refuses to turn it on for a bot whose engine, backup or team is attended only (`ENGINE_NOT_UNATTENDED`). A bot whose engine or backup is an API key needs a daily cap first (`CHECK_IN_NEEDS_CAP`). `every_minutes` is 60 to 10,080; `checkIn.set` saves words and time also while it is refused, and `checkIn.get` gives the reason in `refused`. A quiet run gives no notification and no Today row.
`TodayList.read(now): TodayView` in local time: needs from pending approvals, blocked and parked goals, plans to read, `ready` waits, jobs held as `restored` and setup proposals, all chats and not the 20 newest; failed from failed goals, routines refused, missed or ended in error, and limited or lost triggers; done from goals and routine runs that ended today. One row for each chat and kind, newest first. An aside key holds the thing and its time, so the same routine failing again tomorrow shows again. Needs cannot be set aside, only answered. A failure stays until it is set aside, tried again with success, or 7 days old.
- [ ] `off by default and no row until the person turns it on`; `Codex cannot have one`; `quiet makes no sound and no row`; `NOTHING NEW inside a longer reply is not quiet`; `the look out text stays one prompt and never a rule`.
- [ ] `a question in the 60th chat is in needs`; `a run that ended 23:59 is not in today's done at 00:01, its failure still is`; `set aside hides this failure and not tomorrow's`; `reading 5,000 chats uses indexes` (EXPLAIN QUERY PLAN). Commit.

## Task 6: Yes in chat and setup proposals (row 49)

**Files (Policy lane, after package 10 Task 1):** new `packages/core/src/policy/say-yes.ts`, `packages/core/src/bots/setup-proposals.ts`; `policy/{policy-engine,own-tools}.ts`; tests `say-yes.test.ts`, `setup-proposals.test.ts`.
**Produces:** `readSay(text): 'allow' | 'deny' | null`: after trim, lower case and one closing `.` or `!`, exactly one of `yes`, `yes please`, `ok`, `okay`, `go ahead`, `approve`, or `no`, `no thanks`, `stop`, `don't`, `deny`. `PolicyEngine.sayable(approvalId): boolean`: false for a floor, for `spend`, `password` and `delete`, for a tainted run's send, a purchase, a batch of payments, and for anything not judged. Main passes it to the window as `sayable` on `approval.alwaysOffer`. `approval.say` answers a card only when `readSay` is not null, it is the only card waiting in that chat's family, its id is the one given and, for allow, `sayable`. Else `message`, and the window sends the words as always. "Always allow" is never set this way. Slack, Telegram, the ask bar, routines and queued messages do not use it.
`SetupTools` on the bridge: `setup__propose { name?, tone?, model?, instructions?, neverRule?, why }`. It only writes a pending row and says so. At most 3 pending for each bot, none of a change declined in the last 30 days, no secret in the words, a model the terms refuse is refused with the reason. In a chat that read outside content the row is marked. `SetupProposals.decide(id, keep, edited?)` compares `was` with the bot now; a different value answers `changed` and shows the new comparison. Applying goes through `BotStore.update` and the function behind `settings.addNeverRule`, then `forgetBot`. Approval level, daily cap, apps and folders are not in the schema.
- [ ] `yes with one waiting send card allows it`; `with two cards, a payment, a delete, a password or a card that has just changed it is a message`; `"yes, but change the title" is a message`; `no denies every kind`; `the audit line says it was said in chat`.
- [ ] `a proposal changes nothing until kept`; `a name taken since then says so`; `instructions from a chat that read a page are marked`; `approvalLevel in the call is refused by the schema`; `a proposal asked for by another program or after outside text is marked outside`. Commit.

## Task 7: Hooks and bundles (row 56)

**Files:** new `packages/core/src/automation/{hook-store,hook-runner,bundle}.ts`; `workspace-tools/command-runner.ts` (an `env` option added to the clean one); tests `hook-runner.test.ts`, `bundle.test.ts`.
**Produces:**
```ts
class HookRunner { constructor({ store, commands: CommandRunner, tainted, machineOf, audit }); happened(event: HookEvent, threadId: string): void; test(id): Promise<HookRun>; stopAll(): void }
hookHash(hook): string                                              // sha256 of event, shell and exact command
makeBundle(choice, sources): string; readBundle(text): BundlePreview; importBundle(preview, picked, targets): BundleResult
```
- The command runs in the chat's folder through `CommandRunner` (PowerShell on Windows, Bash elsewhere), 60 seconds, two at once, 20 waiting. It gets `MAJARRA_EVENT`, `MAJARRA_CHAT_ID` and `MAJARRA_FOLDER`, never words from a bot, in the environment or the command. The end of its output is masked and kept for the person; no bot reads it. A hook never starts another hook.
- On needs a hash that main's own dialog confirmed with the whole command in it; "Test" needs the same (`HOOK_CHANGED` opens nothing). A hook written for the other shell cannot be turned on (`HOOK_SHELL`). Any change to the command or event turns it off. A saved row whose hash differs does not run (`HOOK_CHANGED`).
- It does not run for a chat that read outside content (`outside`), on another machine (`other_machine`), while Stop all is on, or for a check-in.
- Bundle: `{ format: 'majarra.bundle', version: 1, title, skills[], prompts[], apiPlugins[], hooks[] }`, up to 2 MB. Bots stay in bot packs. Only text skills go in; one with files says so. Anything shaped like a secret refuses the whole bundle, both ways. On import each thing is picked by the person, skills get origin `imported`, a taken name asks for another one, hooks arrive off and API plugins without a key.
- [ ] `a hook does not run after the chat read a page`; `an edited command is off until confirmed again, also when edited in the database`; `the command text is what the dialog showed, letter for letter`; `a reply with $(rm) in it never reaches the command or its environment`; `Stop all ends it and leaves no process`; `a hook that starts a chat run does not start itself`.
- [ ] `a bundle comes back the same on a second PC`; `a key in a prompt refuses it and names the item`; `an unknown version or an extra field is BUNDLE_INVALID`; `nothing is written before the person picks`; `half an import that fails says what is in`. Commit.

# Main

## Task 8: API plugins and network rules at once (row 55)

**Files:** `main/src/{api-plugins,network-rules}.ts`; tests beside them.
**Produces:** `openApiPlugins({ dataDir, vault, readClipboard, clearClipboard, pickFile }): { list(): ApiPluginView[]; current(): ApiPlugin[]; pick(); add(token, { slug, auth }); pasteKey(file); remove(file) }`. A list row is named by its file, since a file that cannot be used has no slug. `current` feeds `ApiPluginTools`, so a change is there at the next tool list; a running turn keeps what it had. A picked file is copied, never linked. Its key label is always `api-plugin.<slug>`, whatever the file says; a file somebody placed by hand keeps its own label and the screen shows which saved key it uses. A file that cannot be used is shown with its reason. Removing takes the key too.
`openNetwork({ dataDir, session }): { get(): NetworkView; set(patch): NetworkView; pickCertificate(sites); dropCertificate(fingerprint) }`. Read only when the file has `"managed": true` or cannot be written; else saved through a new file and `moveIntoNow`, with keys Majarra does not know kept. `applyNetworkSettings` runs on the bots' session at once, and open connections there are closed. A broken file is shown as broken and is never written over without the person's "Start again". A proxy with a name or password in it is refused (`NETWORK_SHAPE`), as is a rule that is not a host. The network file is applied to the bots' browser session and never opens an address that main itself blocks.
- [ ] `an added API is in the tool list with no restart`; `a picked file that names another app's key gets its own label`; `the key value is in no answer, log or file`; `a blocked site is refused at the next step`; `a managed file cannot be changed`; `an unknown key in the file is still there after a save`; `a broken file is not overwritten`. Commit.

## Task 9: Handlers and wiring

**Files (Main lane):** `main/src/{work,trigger,automation}-handlers.ts`, `wait-sources.ts` (split: new `inbound.ts` holds settings and the receiver), `handlers.ts`, `main.ts`, `fake-script.ts`, `core/src/engines/fake-engine.ts`; tests `work-handlers.test.ts`, `trigger-handlers.test.ts`, `automation-handlers.test.ts`, `inbound.test.ts`.
**Produces:** every channel for real. Order in `main.ts`: stores, `LimitWaits`, scheduler with `also: [limitWaits, mailTrigger]`, triggers, receiver, `JobRunner` with `limits`, tasks, `jobs.resume()`, `scheduler.start()`. `onRunStarted` by the person calls `limits.personSent`; Stop all calls `limits.clearAll`, `hooks.stopAll` and empties turns; quit closes the receiver before the database. `task.*` words pass `guardWords`.
| Channels | Answered by |
|---|---|
| `task.*` | `TaskStore`, and `TaskRunner.move` for `task.move` |
| `today.list`, `today.setAside` | `TodayList.read`; the aside keys are kept 30 days |
| `limit.get`, `limit.set`, `approval.say` | `LimitWaits.view`, or `offer` after a run that ended at a limit; `LimitWaits.set`; `readSay` with `PolicyEngine.sayable` |
| `trigger.list`, `.save`, `.remove`, `.deliveries`; `.copy`, `.makeSecret`, `.pasteSecret`, `.test` | `TriggerStore`; main, with the vault and the clipboard, which is cleared after 60 seconds when it still holds the secret |
| `inbound.get`, `inbound.set` | `inbound.ts` |
| `setup.list`, `setup.decide`, `checkIn.get`, `checkIn.set` | `SetupProposals`; `RoutineStore` rows with `origin` |
| `apiPlugin.*`, `network.*` | `openApiPlugins`, `openNetwork` (Task 8) |
| `hook.*` | `HookStore`, `HookRunner.test`; `hook.turnOn` first opens main's dialog |
| `bundle.*` | `makeBundle`, `readBundle`, `importBundle`; main opens the file windows, and a picked file waits 10 minutes under a token |

Inbound: `settings.json` key `inbound { on, port, publicAddress, queues }`, first port 47615. `inbound.json` is read once and carried over, then left where it is; its token file goes on for `old` triggers and queues until the person presses "Replace the old token". New secrets are in the vault as `trigger.<id>`. `trigger.copy` puts the address or secret on the clipboard in main. `trigger.test` goes through the real receiver over HTTP with a sample body. A port in use answers `PORT_TAKEN` and offers another; it is never changed quietly, because the person's services know the address.
Notifications: a `ready` wait and a failed task use the kind `jobs`, a trigger that stops uses `followUps`; quiet hours hold.
Fake scripts: `task` (plans one step, writes its file, done) and `limit` (RATE_LIMITED once with a reset 3 seconds away, then done).
- [ ] Each channel: happy path, unknown id, bad request, sender check. `an old inbound.json works after the update with nothing done by hand`; `the receiver is reachable on 127.0.0.1 and on no other address of the PC`; `off closes it and frees the port`; `a secret is in no response`; `the wake keeper holds the PC for a wait at 14:00`; `the shipped build has no fake script`. Commit.

# Renderer

Own folders under `apps/desktop/renderer/src/`: new `tasks/`, `today/`, `triggers/`, `automation/`, and `styles/tasks.css`. Paths below start there. Placeholders in the shell files come in the one mount commit of contract 2 (section 8), with `tasks/ready.ts` `TASKS_READY = false`; after it no task here edits a shell file, `SettingsScreen.tsx`, `JobPanel.tsx`, `ChatNotes.tsx` or `Composer.tsx`. Shared parts only: `ViewHead`, `Blocks`, `RowMenu`, `GroupTabs`, `CloseButton`, `boards/followPointer.ts`.

## Task 10: Tasks and Today

**Files:** `tasks/{TasksScreen,TaskColumns,TaskCard,TaskSheet,useTasks,useTaskDrag,api}.ts(x)`, `today/{TodayList,useToday}.ts(x)`; `shell/needsYou.ts`, `galaxy/HomeLists.tsx`, its own keys in `en.json`; tests `tasks.test.tsx`, `today.test.tsx`; `smoke/tasks.spec.ts`.
**Produces:** a side place "Tasks" above Routines with tabs "Today" and "All tasks". All tasks: the four columns under one row of planets, one for each bot. Drag by pointer onto a planet, a column or between cards; the target says what will happen before the drop ("Start with Sage", "Stop and put back", "Try again", "Answer its question first"). Esc puts the card back. The same moves are in the card's menu and on `M`, with a list. Drop outcomes are main's; the card returns when main says no, with the reason. Under 760 px: one column at a time by tabs, moves by menu. Touch scrolls and does not drag.
Today replaces the ask-20-chats part of `needsYou.ts`: Home and the sidebar count read `today.list`, so there is one judge. Home gets "Done today" with at most 3 rows and "Open Today".
Copy: "What should get done?" (field), "Add task", "Drop on a bot to start it", "Waiting for its turn", "Goes on at {time}", "Failed", "Try again", "Put away"; empty To do "Nothing to do yet. Add a task, then drop it on a bot."; empty Today "Nothing needs you. Finished work and problems show up here."
- [ ] `drag onto a planet calls task.move once and the card shows Working`; `Esc in a drag calls nothing`; `the menu gives the same moves, with the keyboard only`; `a refused drop puts the card back and says why`; `a push during a drag does not move the card in hand`; `200 cards stay smooth and every column has a name for a screen reader`; `a need in an old chat shows on Home`. Smoke with a real pointer at 1440 and 390, axe on each state. Commit.

## Task 11: Limit, yes, proposals and check-in in place

**Files:** new `today/{LimitNote,JobWait}.tsx`, `today/{useLimit,sayYes}.ts`, `automation/{SetupProposal,CheckIn}.tsx` (the mount commit already placed them in the chat, the composer, the goal panel and the bot editor); tests `limitNote.test.tsx`, `sayYes.test.tsx`, `setupProposal.test.tsx`.
**Produces:** under a limit error: "Your Claude plan is full until 14:00." with "Continue at 14:00", then "Goes on at 14:00" and "Don't"; for attended-only engines "Tell me at 14:00" and later "There is room again" with "Go on". Unknown time: "Try again in an hour". The goal panel shows the same line. With a card docked, Enter first asks `approval.say`; a draft is never lost when the answer is `message`. The card's hint "You can also type yes" shows only when `approval.alwaysOffer` answers `sayable`. A proposal is a card: before and after for each field, "Use this", "Edit", "No thanks", and "This chat read outside content" when marked. The bot editor gets "Check in on its own": switch, "What should it look out for?", how often, the routine forecast, "The first run shows what it costs." before there is one.
- [ ] `the button shows main's time and nothing is computed here`; `the note leaves when another account took over`; `yes with a card allows and is not in the chat as a message`; `anything else is sent once, attachments kept`; `a kept proposal shows the new name everywhere`; `the check-in switch says why Codex cannot`. Commit.

## Task 12: Automation in Settings and in a routine

**Files:** `triggers/{TriggersSection,TriggerSheet,DeliveryLog}.tsx`, `automation/{ApiPluginsSection,NetworkSection,HooksSection,BundleSheet}.tsx`, `routines/RoutineEditor.tsx` (its event part moves to `triggers/RoutineTriggers.tsx`), its own keys in `en.json`; tests for each; `smoke/automation.spec.ts`.
**Produces:** a settings group "Automation" with Triggers, Hooks, API plugins, Network rules, Bundles, each a list whose rows open a sheet. Trigger sheet: routine, where it comes from, "Only when" filters, address with Copy, secret with "Make one" or "Paste from clipboard" and where that service shows it, "Send a test", the last deliveries in words ("Started", "Did not match the filter", "Signature did not match", "Same as an earlier one"). Above the list: "Majarra listens on this PC only. A service on the internet needs your own tunnel or server in front of it." with a field for its https address, used only to show and copy. The routine editor has "Also start when" with the same sheet, and the words about `inbound.json` go. Hooks show the exact command in a code face and "Turn on" opens main's dialog. Network rules a company set are shown with "Set by your company".
- [ ] `a trigger is made from nothing to a green test without leaving Settings`; `no secret is ever in the page`; `a taken port offers another`; `turning a hook on without the dialog's yes leaves it off`; `a managed network file has no fields`; `an old event routine opens and saves the same`; axe on each section. Commit.

## Task 13: End to end, and turn it on

**Files:** new `e2e/tests/work.spec.ts`; `tasks/ready.ts`; `docs/{ROADMAP,TASKS}.md` (GU-4, GU-8, GU-11), new `docs/adr` entry (one clock with sources).
- [ ] Playwright on Electron with `MAJARRA_FAKE_SCRIPT=task`: `drag a task onto a bot, see Working, open its chat, see the run, then Done and a row in Today`. With `limit`: `press Continue, quit, start again, and the chat goes on once`. Learning from end to end (P8-Q1): `a correction becomes a proposal, the person keeps it, and the next chat has it`. A real HTTP call: `a signed GitHub body starts the routine, a bad signature answers 401 and shows in the log`.
- [ ] Typecheck, lint, vitest in all five places, `pnpm smoke`, the whole Electron run, new Windows baselines from CI. Commit.

## Order

The contract's section 11 decides. Here: 1 is Stage 0. Stage 1: 3 (Jobs lane), 6 (Policy lane), 7 and 8. Stage 2: 2, 4 and 5, which need Task 3. Stage 3: 9, by the one builder of main. Stage 4: 10, 11 and 12 side by side. Stage 5: 13. Tasks 2 to 8 touch no renderer file and leave `main.ts` alone.

## Windows, and what cannot be proved here

- **Hooks:** PowerShell syntax differs from Bash, so a bundle's hook carries `shell: 'bash' | 'powershell'` and cannot be turned on under the other one until the person edits it. On Windows a program whose starter ended first can outlive Stop (as `command-runner.ts` says today). The process tests skip here: windows-latest, then the installed build.
- **Sleep and wake:** tests use a fake clock. `powerMonitor` `resume`, modern standby and a wake at 14:00 need the owner's laptop.
- **Receiver:** the Windows firewall may ask at the first start even for 127.0.0.1; a port may be reserved by Hyper-V and fail as `EACCES`, which also answers `PORT_TAKEN`. Needs a real Windows PC.
- **Files:** a virus scanner can hold `network-rules.json` or a plugin file; saves use `moveIntoNow`. A read only file placed by a company is `EPERM` or `EACCES` there.
- **Drag** at 125 and 150 percent display scale, and the screenshots: Windows CI and the owner's PC.
- **Real services.** Signatures are tested with bodies built from each vendor's page, which the builder reads again first. One real delivery from each service, a real Gmail look and a real plan limit with its reset time need the owner's accounts. No account is opened for them.
