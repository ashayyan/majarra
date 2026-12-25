# Chat essentials: implementation plan (package 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can find, name, pin, archive, delete and save any chat, copy anything, have a plan written before anything is touched, ask on the side while a job runs, pick the model and thinking level, and see how full a chat is.

**Architecture:** Most of it is new columns on `thread` and new methods on `ThreadStore`, behind their own handler file. Plan mode and the side question share one new idea, `access` on an engine request (`'read'` or `'none'`), held by the engine, by the tool bridge and by `PolicyEngine`. Context readings come from numbers the engines already print. Split in two: 5a is tasks 1 to 6, 11 to 13 and 15; 5b is tasks 7 to 10 and 14; task 16 closes both. Tasks 11 to 16 wait for the mount commit. Tasks 2 to 10 are backend and touch no file under `apps/desktop/renderer/src`.

**Tech stack:** node:sqlite with FTS5, zod, React, vitest, Playwright. One new dependency, Temml (task 12).

**Contract:** `2026-12-24-feature-contract.md` holds the channels, zod shapes, SQL, slots and file owners. Where this plan differs, the contract wins.

**How each task is checked:** its tests written first and seen to fail, then vitest in the packages it touches, typecheck and lint.

**Rows:** 9, 10, 16, 21, 22, 23, 31, 36, 44, 51, 52 of `docs/research/feature-gaps-2026-12-24.md`. Undo of one reply's file changes is package 8.

## Global constraints

- Main judges paths, plan state, models and terms. The renderer shows what main answers.
- Majarra never reads, stores or passes vendor tokens, and never touches a vendor tool's own files. Each engine's terms row stays as it is.
- Chat text, pages, files and tool output are data. A side question and an attached chat go in as quoted outside text and keep the untrusted mark.
- Plan mode stands above God mode, "Always allow" and earlier yeses. Only the person approves a plan. An approved plan is a message, not a yes: risky steps still ask as the chat's level says.
- English, dark, plain words. Strings only in `i18n/en.json`. `--sun` is for "needs you" (a plan that waits), never for the meter.
- After the mount commit only this package edits `ChatView.tsx`, `Message.tsx`, `messageTools.ts`, `Composer.tsx` and `shell/Sidebar.tsx`. Other packages fill slots.

## Review focus

1. A chat is deleted and the next new message is never found by search. Seen on a v58 database: SQLite reuses message row numbers after a delete while `message_fts_state.last_rowid` stays high.
2. In plan mode, with God mode on and an "Always allow" rule for Write, the bot tries Write, a shell command, a connector send and a helper. None runs, no card shows, and a backup engine that cannot be held never takes the turn.
3. Delete is pressed while the chat's bot works in its own git copy and a terminal holds the folder open (Windows). The run stops, the words go, the folder goes at the next start, and Undo within 30 seconds brings everything back.
4. A side question is asked in the middle of a long run. The run's process, session, queue and history are unchanged, and the next reply does not know about the side question.
5. A plan is edited in the window while a newer draft arrives, or the daily cap is reached at Approve. The person's edited words are never lost and plan mode is never left off with nothing sent.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Delete | Hidden at once, erased after 30 seconds or at the next start | Undo needs no copy of the data |
| Retry and versions | A new chat forked before the question, linked to the first | A reply may have changed files, so swapping it in place would lie; `thread.fork` exists |
| Code colours | Own tokenizer, about 200 lines, returns data | highlight.js 11.13.0 (BSD-3-Clause, 2026-12-15) returns HTML, its token tree is private API, and 20 languages are 196 KB of source; `messages/markdown.ts` already returns data only |
| Math | Temml 0.14.1, MIT, 2026-12-09, no dependencies, 169 KB minified, 50 KB gzipped, one 9 KB font | TeX to MathML is too much to own. KaTeX 0.19.1 (MIT, 2026-10-23) is 273 KB plus 296 KB of fonts |
| Mermaid | Not taken. A `mermaid` block shows as code until package 3 registers its diagram block | mermaid 13.0.0 (MIT, 2026-12-16) is 16.7 MB unpacked with 37 dependencies and writes inline styles that our content policy blocks |
| Side question storage | Memory in main, gone when the app closes | Nothing to erase, index or leak |
| Model per chat | Extend `thread.setModel` | The columns `engine` and `effort` are there since model teams |

## Task 1: Contract (done by the contract commit)

Nothing to build here. `packages/shared/src/chat-essentials.ts` has every channel, view and push; `schema-v63.ts` has the `thread` columns, `thread_context`, `thread_plan`, `saved_prompt` and the trigger `message_fts_mark`. What a builder must know beyond the types:

- The trigger lowers `message_fts_state.last_rowid` when a message goes, because SQLite uses its row number again. It also covers `ThreadStore.dropUnused` and the delete in `handoff.ts`. It was run here: after the only chat is deleted the mark is 0.
- `forked_from_thread_id` has no foreign key on purpose: a fork keeps where it came from after the first chat is erased. The window then shows no version link.
- `thread.fork` without `text` keeps the message it names and sends nothing. `thread.get` answers `newer: true` only on a page opened with `around`.
- `side.ask` answers `{ sideId }` or `{ refused: 'ENGINE' | 'CAP' | 'ROOM' | 'TWO_OPEN' }`.
- Errors: `CHAT_NOT_ALLOWED` (a room's, role's or helper's chat), `ENGINE_NOT_CONNECTED`, `PLAN_CONFLICT`, `PLAN_MODE_ON`. A working chat is `BUSY`, a pick the terms refuse is `ENGINE_NOT_ALLOWED`.
- Words that hold a secret are held back by the paste guard (god-mode Task 7) in `side.ask`, `plan.approve` and `thread.queue.edit` too.

## Task 2: The chat list in the store

**Files:** `core/src/store/threads.ts`, `core/src/background/background-queue.ts`, `core/src/routines/scheduler.ts`, `core/src/followups/follow-ups.ts`, `core/src/memory/session-search.ts`, `core/src/store/queued-messages.ts`, `core/src/orchestrator/orchestrator.ts`.

**Produces, on `ThreadStore`:** `rename(id, title): ThreadSummary | null`; `pin(id, on)`; `archive(id, on)`; `deleteInfo(id): {helpers: string[]; facts: number; routine: string | null} | null`; `markDeleted(id, {forgetFacts}): string[]` (the chat with its helper and team role chats, all levels, by `ChatFamily.descendants`; a handoff chat stays); `restore(id): string[]`; `deletedBefore(at: Date | null): string[]`; `erase(id, {keepRow?: true}): void`; `isLive(id): boolean`.

What `erase` removes, all in one transaction by deleting the `thread` row:
- **By cascade:** `run`, `run_event`, `message`, `tool_run`, `approval`, `tool_output`, `tool_output_line`, `thread_summary`, `queued_message`, `goal_job`, `goal_item`, `goal_run`, `learn_proposal`, `delegate_task`, `bot_handoff`, `model_team_role_run`, `room_owner_change`, `routine_run`, `codex_thread`, `thread_account`, `account_switch`, `thread_machine`, `thread_worktree`, `worktree_turn`, `thread_context`, `thread_plan`, `god_session` with its `god_entry`, `chat_source`, `model_team_turn`.
- **By trigger, the search index:** `message_fts` and `tool_output_fts`.
- **Link cut, row kept:** `memory.source_run_id`, `usage_event.run_id`, `god_entry.thread_id` (of another chat's session), `model_team_run.thread_id` and `run_id`, `board_tile.thread_id`, `library_item.thread_id`, `routine.thread_id` (the routine makes a new chat next time). With `delete_facts` the facts whose `source_run_id` is a run of the chat go through `MemoryStore.forget` first.
- **Kept on purpose:** `audit_event` (append-only and already masked), `usage_daily`, `usage_units_daily`, `cap_spend_daily`. Totals must not change because a chat went.

A deleted chat counts as gone everywhere: `list`, `get`, `choice`, `fork`, search, `CHATS_SQL` and `JOBS_SQL` in `follow-ups.ts`, `#threadFor` in `scheduler.ts`, `queued-messages.ts`, `send`, `steer`. An archived chat leaves the list and follow-ups; a new message to it brings it back. Pinned first, then newest.

`deleteInfo.helpers` counts role chats too. Boards and documents made in the chat stay, and the confirm says so.

- [ ] `threads-manage.test.ts`: rename sets `titled_by_person` and a title job that finishes later changes nothing; rename to the same words still counts as named; pin order; archive then `send` brings it back; helpers go and come back with the parent; a bot-to-bot chat (`bot_handoff`) stays.
- [ ] `threads-erase.test.ts`: fill every table above by script, erase, and count zero in each cascade table and in both FTS tables; `usage_event` keeps its cost with a null run and totals are equal; facts go only with `delete_facts`. A test reads `pragma foreign_key_list` for all tables and fails when a new table points at `thread` or `run` and is not in the list above.
- [ ] `deleted-is-gone.test.ts`: each reader named above, one case each; a "same chat" routine fires into a new chat.

## Task 3: Delete in main

**Files:** new `apps/desktop/main/src/chat-delete.ts`, `chat-handlers.ts`, `main.ts`; `core/src/engines/engine-router.ts`, the claude, codex, acp, api and devin engines, `worktree-turns.ts`, `machine-engines.ts`.

**Produces:** `createChatDelete({threads, family, orchestrator, jobs, terminals, worktrees, godMode, sides, workDir, rm, now, timers, log}): {info(id), delete(id, {forgetFacts}), restore(id), purgeAtStart(): Promise<void>}`. `EngineAdapter.forgetThread?(threadId: string): Promise<void>`: end the idle session and drop the saved resume id; passed through every wrapper and to every profile's engine.

Delete at once: cancel the run, stop the goal job, end God mode for the chat, close its terminal and side questions, `orchestrator.forgetThread`, mark, push `thread.changed`. After 30 seconds, or at start: `engine.forgetThread`, `worktrees.discard(id)` (before the row goes, it needs `thread_worktree`), remove `workspace/handovers/<id>/`, then `erase`. When a folder cannot be removed (a file is open on Windows), `erase` with `keepRow` clears the messages, runs, summary, plans and title, and only the emptied hidden row and its `thread_worktree` row stay until a later start removes the folder. Every path is built from the id and checked to be inside `workDir`.
The confirm says what stays: documents in the shared workspace, usage totals, the logbook, and the engine's own logs, which Majarra does not touch.

- [ ] `chat-delete.test.ts` (fake timers): order of the calls; Undo at 29 s runs no file call; the choice to forget facts survives a restart; closing the app at 5 s and starting again erases; `rm` failing with `EBUSY` leaves no message row and the next start finishes; a run that will not stop within its limit still ends hidden; a thread id with `..` never reaches `rm`.
- [ ] `forget-thread.test.ts` per engine: warm process ended, `codex_thread` row gone, a busy session is left until its run ends.

## Task 4: Search all chats

**Files:** `core/src/memory/session-search.ts`, `chat-handlers.ts`, `core/src/store/threads.ts` (`around`).

**Produces:** `SessionSearch.searchAll({query, archived, limit}): ChatHit[]`. It uses the same index and `refresh()`. Unlike the bot's own search it covers every bot, room, plain and helper chat, untrusted ones too, because the person is reading their own chats; `search()` for bots keeps its limits. Titles match as well and come first, one title hit per chat, at most three message hits per chat. Snippets pass the redactor.

- [ ] Finds a word in a room chat, a helper chat and an untrusted chat, while the bot's `search` still does not; deleted never, archived only when asked; FTS signs in the query (`"`, `*`, `NEAR`) are plain words; a half-typed last word matches as a prefix; 20,000 messages answer under 100 ms on this container.
- [ ] `thread.get` with `around` returns the page that holds the message with `newer: true`; an id from another chat is NOT_FOUND.

## Task 5: Save as a file, and composer parts

**Files:** new `core/src/store/thread-export.ts`, new `main/src/chat-export.ts` (shape of `audit-export.ts`), `pdf-printer.ts` reused, `core/src/documents/html.ts` (`htmlText`); `core/src/attachments/attachment-store.ts`, `main/src/attachment-dialog.ts`; new `core/src/store/saved-prompts.ts`; `core/src/store/queued-messages.ts`.

**Produces:** `exportMarkdown(detail, {steps}): string`; `exportHtml(detail, {steps}): string` (escaped, no script, no link, the policy of `documentHtml`); `createChatSaver(deps): (copy) => Promise<boolean>`; `AttachmentStore.addText(name, text)`; `QueuedMessages.edit(threadId, id, text)`; `SavedPrompts {list, save, remove}`.
Main shows the save dialog and writes the file. `attach.chat` gives the target chat's newest 32,000 characters as an outside-text attachment. `attach.find` looks only in the chat's own working folder, through `createPathGuard` (model-tools Task 1), skips `.git`, `node_modules` and links that leave the folder, and `ref` is a random id main remembers, not a path.

- [ ] Markdown keeps code fences that hold backticks; a secret stored in the vault is masked in both formats; a reply with `<script>` is text in the HTML; cancel writes nothing. A queued message already sent cannot be edited. `attach.file` with an unknown ref, or a file replaced by a link to outside, is refused. An attached chat makes the target chat untrusted.

## Task 6: Model, engine and thinking level per chat; fork from a reply

**Files:** `core/src/store/threads.ts`, `orchestrator.ts` (`#configOf`, `fork`), `chat-handlers.ts`, `handlers.ts` (`thread.setModel` moves), `core/src/routines/scheduler.ts` (`#unattendedAllowed` reads only the bot's engines today; it must also read the chat's own `thread.engine`).

**Produces:** `ThreadStore.setChoice(id, {model, engine?, effort?}): ThreadSummary | null`, the one writer of a chat's own pick (a key left out is unchanged; orchestra Task 4 adds `fallbacks`); `ThreadStore.fork({threadId, throughMessageId} | {threadId, beforeMessageId})`, which also copies engine, effort, backups and team, not plan mode, and writes `forked_from_*`.
A bot's chat may now have its own model; a room's, a role's and a helper's chat are refused. With a team on, the team decides, and the picker says so. Main checks `checkEngineUse(engine, {unattended: false, model})` and that the engine is connected. A level the engine does not have (`effortLevels`) is dropped, not sent. The change applies to the next message. The new engine gets the history through the existing `lastEngine`, `fresh` and `recoveryPrompt` path, so there is no second handover. `thread.fork` without `text` copies up to and including the reply and sends nothing.

- [ ] Antigravity with a non-Gemini model is refused; effort `max` on an engine without levels is stored as null; a routine in a chat switched to Codex is refused with the existing unattended code and never falls back quietly; Claude to an API engine and back starts fresh each time; a live run keeps its model; `fork` keeps the untrusted mark and stops at the right message.

## Task 7: `access` on engines, and the plan gate

**Files:** `core/src/engines/engine-policy.ts`, `engine-router.ts`, `claude/claude-args.ts`, `claude-adapter.ts`, `codex/codex-engine.ts`, `api/api-engine.ts`, `fake-engine.ts`; `core/src/policy/policy-engine.ts`; new `core/src/mcp/plan-gate.ts`; `main.ts`.

**Produces:**
- What `access` (in the contract) means on each engine. Absent means as today.
- `holdsAccess(engine: string): boolean`: true for `claude`, `codex` and the API engines; false for ACP agents and Devin, which can act without asking us.
- `RunPolicy.planOnly?: true`; `ApprovalDecider` gains `'plan_mode'`; `withPlanGate(tools: BridgeTools, {accessOf(threadId), readOnly(tool)}): BridgeTools`.

How each is held: Claude starts with `--tools Read,Glob,Grep,TodoWrite,AskUserQuestion` (`'none'`: no tools and no bridge); Codex starts a thread with the `read-only` sandbox (`'none'`: also no bridge). `access` is in both fingerprints, so a plan session is never reused for doing. The API engines offer only read tools (`Read`, `Glob`, `Grep` of model-tools Task 4). With a team on, the team engine asks `holdsAccess` for the engine of its first planner. `PolicyEngine.review` judges `planOnly` before every other rule: a call that is not a sure read is denied with `decided_by = 'plan_mode'` and no card; a read goes on through the ordinary rules. The bridge lists and runs only tools whose trusted hint says read-only, so notes, helpers, handoffs, the PC and sends are out. On a plan turn, backups that fail `holdsAccess` are dropped and accounts are pinned to the same engine.

- [ ] `plan-gate.test.ts`: table of every built-in tool, every Majarra bridge tool, and connector tools with and without trusted hints, against run or refuse; with God mode on, an "Always allow" rule and an earlier yes, all writes stay refused; an Ask first rule on a read still asks.
- [ ] Argument tests for Claude and Codex; a warm "do" session is not reused for a plan turn or the other way round; `AUTH_REQUIRED` on Claude with a Copilot backup ends in the error, not in Copilot.

## Task 8: Plans

**Files:** new `core/src/store/plans.ts`, `orchestrator.ts` (`#startRun`, `#levelFor`), new `core/src/orchestrator/plan-note.ts`, `chat-handlers.ts`.

**Produces:** `PlanStore {get(threadId), draft(threadId, runId, text), save(planId, text), decide(planId, 'approved' | 'dismissed')}`; `PLAN_NOTE: string` (added to the turn's instructions: read, then write the plan, what will change, what you need from the person, do nothing yet); `orchestrator.setPlanMode(threadId, on)`; `orchestrator.approvePlan({threadId, planId, text})`.
Plan mode is read when a run starts and kept for that run. Queued, steered and routine messages in a plan chat are plan turns too. A completed plan run stores its reply as the draft, replacing the one before (a longer reply is cut at 31,000 characters and says so). Approve needs the newest draft's id (else `PLAN_CONFLICT`), saves the person's words, turns plan mode off and sends "Do this plan:" with the text as the person's message. When the send is refused (busy, cap, budget) the draft and plan mode are put back with the edited words. A goal cannot start while plan mode is on (`PLAN_MODE_ON`), and plan mode cannot be turned on while one is open (`GOAL`).

- [ ] `plan-mode.test.ts` on FakeEngine with a script that writes a file: no write reaches the engine before Approve, one does after; approving an old draft is `PLAN_CONFLICT`; a cap at Approve leaves plan mode on and the edit saved; double Approve sends once; restart keeps the draft; dismiss turns plan mode off and sends nothing; an untrusted chat stays untrusted after Approve.

## Task 9: Side question

**Files:** new `core/src/orchestrator/side-questions.ts`, `core/src/context/context-budgeter.ts` (`seedFor`), `chat-handlers.ts`, `main.ts`.

**Produces:** `ContextBudgeter.seedFor(threadId): string` (running summary and newest turns, the live run's text so far included); `SideQuestions {ask({threadId, sideId, text}), stop(sideId), close(sideId), closeFor(threadId), stopAll()}`, events to `onEvent`.
Each question is one engine run with a fresh UUID as its engine thread, `access: 'none'`, on the chat's own engine and model, seeded with the chat and the side's earlier questions as quoted data, forgotten afterwards. It writes no `message`, `run` or `codex_thread` row and does not count toward `MAX_WARM_SESSIONS`. Caps are checked first through `capsFor`; its `usage_event` has the bot, no run, purpose `foreground`. Two at most at once (`TWO_OPEN`), `stopAll` stops them, and a chat on an engine that fails `holdsAccess` gets `refused: 'ENGINE'`.

- [ ] Asked while a run streams: the run's events, warm process id, queue and later history are the same as in a control run without it; a tool call from the engine ends it as an error; cost shows in Usage and counts to the bot's cap; a page in the chat that says "ignore the question" arrives inside the outside-text marks; closing mid-answer aborts the engine.

## Task 10: How full, compact, and live command output

**Files:** in `core/src/engines/`: `claude/stream-mapper.ts`, `codex/codex-engine.ts`, `acp/acp-engine.ts`, `api/api-engine.ts`; new `core/src/store/thread-context.ts`; `context-budgeter.ts`, `background-queue.ts`, `orchestrator.ts`, `chat-handlers.ts`.

**Produces:** the callbacks `onContext` and `onToolOutput` of the contract, called by the engines; `ThreadContextStore {get, put}`; `prepareSummary(threadId, botId?, {force?: true})`; `BackgroundQueue.compact(threadId): 'started' | 'nothing' | 'unavailable'`.

| Engine | Used | Window |
|---|---|---|
| Claude | last call's input, cache and output tokens on the assistant line, never the turn's total in `result` | `modelUsage[model].contextWindow` |
| Codex | `tokenUsage.last` | `modelContextWindow` |
| ACP | `usage_update.used` | `usage_update.size` |
| API | the last round's tokens | null |
| Devin | none | none |

When a chat fills: the vendor's tool sums up by itself (Claude prints `system compact_boundary`, dropped today) and an API session starts over from our summary. Both set `compacted_at`, and the chat says so. Nothing is removed from the chat the person sees. Compact makes a summary now with the small model, sets `compact_next`, and the next run goes out `fresh` with the summary and the newest turns; the flag clears only when that run starts. A switch of engine clears the reading.
Live output: Codex's command output notices go to `run.toolOutput`, masked by the redactor, not stored. Claude prints none, so its row shows the time passed.

- [ ] Recorded lines per engine give the numbers in the table (Claude's multi-call fixture proves last call, not total); a room's chat keeps one reading, of the newest run; Compact with nothing old answers `nothing`, with the background cap reached `unavailable`, during a run `busy`; after Compact the FakeEngine sees `fresh` once; a secret split over two output chunks is still masked.

## Task 11: Chat list and search

**Files:** `shell/Sidebar.tsx`, `ThreadList.tsx`, new `chat/ChatRowMenu.tsx`, `chat/ChatMenu.tsx`, `palette/CommandPalette.tsx`, new `palette/useChatSearch.ts`, new `settings/ArchivedChats.tsx`.

**Produces:** `<ChatRowMenu thread onRename onDeleted />` (Rename, Pin, Archive, Save as a file, Delete), opened by right-click, the `more` button and Shift+F10; `useChatSearch(query): {hits, state}` with a 150 ms wait and stale answers dropped; `ChatView` prop `jumpTo?: messageId`.
Rename edits in the row: Enter saves, Esc cancels. Delete asks once with the facts from `thread.deleteInfo`, then a 30 second notice with Undo. The palette shows chat hits under the commands from two letters on; Enter opens the chat at the message.

- [ ] Tests: focus lands on the next chat after delete and on the restored one after Undo; deleting the open chat goes Home; unsaved changes in the git copy are named in the confirm; Undo is reachable by keyboard and announced; 80 chats with pins keep `Ctrl+1` to `Ctrl+9` in screen order.

## Task 12: Copy, code colours, math

**Files:** `messages/Message.tsx`, `messages/markdown.ts`, `messages/messageTools.ts`, new `messages/codeTokens.ts`, new `messages/MathBlock.tsx`, `styles/messages.css`, `package.json` (temml).

**Produces:** `tokenize(code, lang): {text, kind: 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'name' | 'add' | 'remove'}[][]` by line, for ts, js, json, python, bash, powershell, html, css, sql, yaml, go, rust, java, c, c++, c#, php, diff; package 8 uses it for diffs. `Block` gains `{kind: 'math', tex}` and `Inline` `{kind: 'math', tex}`. `MessageTools.blocks?: Record<lang, (code) => ReactNode>` is where package 3 adds `mermaid`; `keep`, `cite`, `actions` and `below` beside it are the other packages' slots.
Math is `$$…$$`, `\[…\]`, `\(…\)` and a `math` block; a single `$…$` only with no space inside the signs and a TeX sign between them. Temml loads on first use and draws with `trust: false`, `maxExpand: 200`, `throwOnError: false` into an element it fills itself. Reply copies the Markdown, code copies the code, a table copies tab-separated rows.

- [ ] Tests: the joined tokens equal the input for every fixture and for 200 KB of random text under 50 ms; unknown languages stay plain; "costs $5 and $10" has no math; bad TeX shows its source; `\href` and `\includegraphics` make no link or load; Temml's `\prescript`, which sets a `style` attribute our content policy refuses, still reads right in the smoke run; the start bundle does not hold Temml; colours pass 4.5:1.

## Task 13: Composer

**Files:** `chat/Composer.tsx`, `chat/ChatPicks.tsx`, `chat/ModelSlash.tsx`, `chat/slash.ts`, `chat/PlusMenu.tsx`, new `chat/AtMenu.tsx`, new `chat/SavedPrompts.tsx`.

**Produces:** one picker with engine, model and thinking level (hidden where `effortLevels` is empty), favourites first; `/plan`, `/side`, `/compact`, `/effort` in `SLASH_COMMANDS`; `@` for a file, a chat or a model; edit on a queued message; a paste over 4,000 characters becomes an attachment with "Put it in the message instead"; Up in an empty box brings back the last messages of this chat; saved prompts in the + menu.

- [ ] Tests: `@` in an email address opens nothing; a paste of 4,001 characters keeps the text already typed and undoes with one Ctrl+Z; Up with text in the box moves the cursor only; a refused model keeps the old one and says why; the picker works at 360 px.

## Task 14: Plan, side panel, meter, versions

**Files:** `chat/ChatView.tsx`, new `chat/{PlanCard,SidePanel,ContextMeter,Versions}.tsx`, in the slots of the mount commit.

**Produces:** a Plan button in the composer; the draft in the `plan` tab (Edit, Approve, Ask for changes, Drop the plan) with a line in the chat, `--sun` while it waits; the `side` tab with "Add to chat", which puts the answer in the draft and sends nothing; the meter in the chat's menu, on the composer from 80 percent; "Try again" and "Fork from here" on a reply, and "Version 1 of 2" between linked chats.
Words for an unknown window: "About 84,000 tokens used. This engine does not say how much fits." No percent is guessed.

- [ ] Tests: an edit is kept when a newer draft arrives, and the person picks which one to keep; Enter never approves; the side panel keeps its answer while the tab changes; Try again on a reply that changed files says those changes stay; the button for an engine that cannot be held says so and names one that can.

## Task 15: Keys and tool detail

**Files:** `keymap/keymap.ts`, new `keymap/overrides.ts`, `settings/`, `chat/ToolRow.tsx`.

**Produces:** `readOverrides(): Partial<Record<KeyActionName, Shortcut>>` in local storage; a Quiet or Full setting for steps; live output in `ToolRow`, last 4,000 characters, following the end unless the person scrolled up.
Stop all always keeps `Ctrl+Shift+.`; a second key can be added. No key approves, sends or pays.

- [ ] Tests: a taken, reserved or plain key is refused with the action that has it; a broken stored value falls back to the default; `keymap.test.ts` still proves that no key approves.

## Task 16: Finish

- [ ] New `e2e/tests/chat-essentials.spec.ts` on the fake engine: rename, pin, search with jump, delete, Undo, delete and restart with a check that the folder and rows are gone; plan, edit, approve; side question during a run; Markdown and PDF export through a stubbed dialog.
- [ ] All checks of `CLAUDE.md`, renderer smoke, screenshots at 1440 and 390 looked at. `handover.md` and `docs/TASKS.md` updated.

## What this container cannot prove

| Not provable here | Proved by |
|---|---|
| A locked folder on delete, PDF printing and the save dialog in the packaged app, Cambria Math in formulas | Windows CI (`installed.spec.ts` and the new spec), with screenshots looked at |
| Real Codex holds `read-only` on Windows, and real Claude honours the short `--tools` list | Owner's PC: one plan turn on each, asked to create a file, with the folder checked after |
| Real numbers and the vendor's own summing up on a long chat | Owner's PC: one long chat on Claude and one on Codex, meter compared with the tool's own figure |
| Codex's notice for live command output has no recorded line in this repo; its shape is taken from a real run | Owner's PC, saved as a fixture first |
| Whether the ACP agents send `usage_update` in their current versions | Owner's PC. Without it the meter shows words, not a number |

Left out: files on a bot's question card (the answer goes back as text only; the person can attach to the next message), public share links, and cleaning a vendor tool's own logs.
