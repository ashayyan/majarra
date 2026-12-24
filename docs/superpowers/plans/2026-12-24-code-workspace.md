# Code workspace: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can undo what one reply changed, write notes on lines of a diff, run their project with one press, point at a part of its page, review and merge a pull request, bring in chats from other tools, and let other tools talk to Majarra.

**Architecture:** Undo works file by file on the before and after of each turn that `WorktreeManager` already keeps, and puts a file back only when it is still exactly what the reply left. Actions are terminals with a command. The preview is a page of its own, closed to bots. Merging goes over the same one-time card as push. The server for other tools is new and small, with its own keys. The internal `mcp-bridge.ts` is never opened to anyone.

**Tech stack:** zod, node:sqlite, git 2.31+, node-pty, Electron WebContentsView, React, xterm, vitest, Playwright.

**Spec:** `docs/research/feature-gaps-2026-12-24.md` rows 35, 37, 38, 39, 40, 41, 46, 57.
**Contract:** `2026-12-24-feature-contract-2.md` (this is package 8). It holds every channel, shape, table, error code and file owner; where this plan and the contract differ, the contract wins. Row 42 (folder tree) is built and is reused here.

## What is there already (checked in the code at 4f9585fe)

| Row | There | Missing |
|---|---|---|
| 35 | `worktree_turn` with before and after trees (`core/src/coding/worktree-manager.ts:192-222`); whole-folder copies in `folder-snapshots.ts` | Any way to put files back for one reply |
| 37 | Unified and split diff with line numbers (`renderer/src/code/DiffView.tsx`); "add to chat" from the side panel | Notes, find, put back a file or part, choose files to commit |
| 38 | Bot pages (`bot-browser-host.ts`), isolated scripts (`page-recording.ts`), `field-guard.ts` | Pick, picture of a page, local addresses, sizes |
| 39 | Push and open a pull request behind a one-time card (`main/src/worktrees.ts:182-260`) | List, checks, comments, merge, written texts, watch. The last address is forgotten on restart (`prs`, line 149) |
| 40 | Up to 6 terminals, several per chat, in `TerminalManager`; machines through `shellFor` | Tabs, search, add to chat, chats with no git copy. The panel kills its terminal when it closes |
| 41 | Nothing | All |
| 46 | Skills and CLAUDE.md memory (`skills/ClaudeImport.tsx`, `core/src/skills/claude-import.ts`) | Conversations, MCP servers, project folders |
| 57 | Internal bridge only (`core/src/mcp/mcp-bridge.ts`), which hands out every bot tool | A server for other tools |

## Calls made

1. **Undo is per file, never per folder.** `FolderSnapshots.restore` writes a whole folder back over newer edits. A person who kept typing after the reply would lose work.
2. **A file nobody can vouch for is left unticked.** If a person saves a file while the reply works, the turn's before and after hold that edit too. Only a file that one of the turn's own file tools wrote last, with exactly those bytes, is ticked (`sure_json`). A tool call that names the file is not enough: the person may have saved it a minute later. The rest say "Changed while this reply worked. It may be yours."
3. **An unsure "before" is no before.** Today a missing snapshot falls back to the last tree or the base commit (`worktree-manager.ts:207`). Good enough to look at, wrong to restore from. Such turns are marked `guessed` and cannot be undone.
4. **Trees are held by `refs/worktree/majarra/...`.** Without a ref `git gc` drops them. These refs belong to one git copy, so the person's repository does not list them, a push never sends them and they go when the copy goes. Checked with git 2.43: they survive `git gc --prune=now` and are not in the main folder's `for-each-ref`.
5. **Chats without a git copy get undo only when they worked alone.** All of them share one folder. When two runs overlapped there, nobody can say who wrote what, so the button explains and offers a git copy.
6. **After an undo the draft says so.** An empty draft becomes "I undid your changes to a.ts and b.ts." The bot otherwise goes on as if its files were there. The person sees it and can delete it, so no hidden prompt is needed.
7. **Notes live in the database, a bot's findings are the same notes.** "Review this change" is a read-only message (`access: 'read'`) whose reply holds one fenced `majarra-review` block. This works on every engine that can be held to reading and needs no new tool.
8. **No staging of single parts.** The person can choose files to commit and put one part back. Two half-staged states in a copy a bot keeps editing would confuse more than help.
9. **Actions are typed or accepted by the person, per repository.** `package.json` is a file, so its scripts are only suggestions. A repository cannot make a command run by itself, also not on copy creation.
10. **Actions run in `cmd.exe` on Windows, not PowerShell.** PowerShell picks `npm.ps1`, which the default execution policy blocks. `cmd.exe` picks `npm.cmd`.
11. **The preview is not the bots' browser.** Bots stay on public https. The preview has its own partition, opens only the loopback address of an action that runs now, and no bot tool can reach it.
12. **Merge has its own card, pinned to the exact commit.** One yes, ten minutes, no Always allow, no force, no branch delete, and God mode does not press it.
13. **Watching reports. Fixing by itself is a second switch, for failed checks only.** Comments on a pull request can come from strangers, so they never start a run.
14. **Other tools get five tools and see only the chats they began.** Showing every chat would let any program with the key read them all. Never: approve, delete, settings, secrets, files, modes, God mode.
15. **A chat begun by another tool is always on "Ask about everything".** Its level is fixed for good, it counts as having read outside text from the first word, sends wait for a card, saved Always allow rules do not apply, and no God mode session covers it or its helpers. This is what keeps the server from being a way round the checks.
16. **HTTP on 127.0.0.1 only, no command line program.** The build turns Electron's Node mode off (`electron-builder.yml:63`), so a command line tool would be a second program for the owner to sign. The main clients speak HTTP.
17. **Import opens chat files and `.mcp.json` only.** `.claude.json`, `auth.json` and `.credentials.json` can hold vendor tokens and are never opened, even when the person picks their folder. Codex keeps its servers in TOML beside other settings, so that is left out.
18. **Words from a page, a log, a pull request or a terminal join a message as an attached text, never as the person's own words.** Attached text is outside data that is quoted and marks the chat; the same words typed into the draft would be the person's order. Main or `attach.text` makes the attachment; the draft gets only Majarra's own short line.
19. **Terminals come back as tabs while the app runs, not after a restart.** A process cannot be brought back, and its output can hold keys, so it is not written to disk.

## Global constraints

- Main judges paths, addresses, commands and keys. The window sends ids, tokens main gave out, or a path that main compares with its own list. No absolute path goes to the window.
- Never move HEAD, touch the person's index, their stash or their own folder to undo. Undo writes only in the chat's copy, or in Majarra's shared folder.
- Diffs, logs, pages, pull request texts and imported chats are data. They go to a bot only as `context`, quoted, and mark the chat as having read outside text.
- Majarra never reads, stores or passes vendor tokens. The GitHub token goes to `api.github.com` in one header, never to a redirect, an argument or a log.
- Channels, shared shapes and tables land in the contract commit. No task here edits a shared file, a migration, a channel list or a shell file.
- Finished files are renamed with `moveInto` or `moveIntoNow`. The only clock is `RoutineScheduler`; Task 7 is one of its sources.
- English, dark, plain words, sentence case, no middle dots or em dashes. Strings in `en.json`, added only when used. Terms: git copy, reply, note, action, preview, pull request, other tool.

## Review focus

1. **The person edits a file while the reply works on others, or after it.** Undo must leave that file byte for byte. Tests `keeps an edit made while the reply worked`, `a save by the person to a file the reply also wrote starts unticked`, `keeps an edit made after the reply` (Task 1), and in the built app (Task 16).
2. **A repository with CRLF rules, a file the editor holds open, and a new file never added to git, all in one undo.** Line endings come back as they were, the held file is named as left, the untracked file goes only if unchanged, the rest is done. Test `undoes a mixed set and says what it left` (Task 1).
3. **A pull request gets a new commit between the card and the press.** Merge must refuse and ask again. Test `a moved head is never merged` (Task 6).
4. **`npm run dev` is stopped, or the app quits.** The server must really end and free its port, though `npm` starts it two processes deep. Test `stop ends the server behind npm and frees its port` (Task 4), run on windows-latest too.
5. **A Majarra bot runs a program that has Majarra's own server set up, and calls itself.** The loop must end by its limit, not by the person's plan. Test `a chat that calls back stops at three working chats` (Task 8).

---

# Task 0: The contract commit and the mount commit

Both are built once for all four packages (contract sections 1 to 8, Stage 0 and 0b). For this package they hold:
- `packages/shared/src/code-workspace.ts` with the 36 channels, `undo.list` first and `import.apply` last, and the push `code.changed`; `worktree.commit` + `paths`, a diff part's `hash`, `ThreadSummary.outside`, `TERMINALS_MAX = 10`; `OUTSIDE_ERROR_CODES` (`MODE_FIXED`), answered by `thread.setMode` on a chat another tool began.
- `schema-v67.ts` (`code-workspace`): `worktree_turn.before_kind` and `sure_json`, `folder_turn`, `turn_undo`, `diff_note`, `project_action`, `chat_pull`, `outside_client`, `outside_chat`, `imported_chat`. `outside_chat` has no foreign key to the client: removing a tool must never make its chats ordinary ones. `turn_undo.run_id` is null for "put back from where the copy started".
- `main/src/code-handlers.ts` answering `NOT_IMPLEMENTED`, `renderer/src/mock/code.ts`, `code/ready.ts` (`CODE_READY = false`), and the slots `UndoReply` in a reply's actions, the work panel tabs `preview` and `pulls` after `terminal`, `OutsideMark` in the chat head.

- [ ] `v67 goes up and down on a v66 database with turns`; `old turns read as guessed`; `with CODE_READY false the app looks the same`.

# Backend

## Task 1: Undo in a git copy (L)

**Files (Coding lane: Tasks 1, 2 and 3 in this order):** create `core/src/coding/turn-undo.ts`, `turn-sure.ts`; modify `worktree-manager.ts`, `worktree-turns.ts`; test `core/test/coding/turn-undo.test.ts` on real scratch repositories.

**Produces:** `createTurnUndo({ db, git, copyFor, lock, working, now }): { list(threadId), preview(threadId, runId), apply(threadId, token, paths), revert(threadId, undoId) }`. `list` covers Task 2's folder turns too and feeds `undo.list`. `replaceIfSame(file, expectedHash, next: string | null): Promise<'done' | 'changed' | 'locked'>` is step 5 below; Tasks 2 and 3 and package 9 Task 9 use it. `turnSure({ runId, folder }): { toolEnded(input: unknown): void; close(): SureFile[] }` hashes the raw bytes of each file a file tool call names, when that call ends. `TurnSnapshots` gains `engineStarted(runId)`; `withWorktreeTurns` calls it just before `engine.start`. `before_kind` is `exact` when the snapshot was done by then, `late` when it came after, `guessed` for a fallback.

**The rule, inside the copy's own lock:**
1. Compare `before` and `after` with `diff-tree -r --raw -z --no-renames`, and `after` with a fresh snapshot `now`.
2. A path is `ready` when `now` equals `after` for it (blob and mode). Equal to `before`: left out. Anything else: `changed_since`. A submodule, or a path whose real parent folder is outside the copy: `cannot`.
3. `ready` becomes `maybe_yours` unless the path is in the turn's `sure_json`. `sure_json` is written at turn end, after the snapshot: a path is in it only when a file tool of this run or its helpers wrote it, its bytes still equal the hash taken when the last such call ended, and no other run at work in the same copy named it. Paths are read from `tool_run.input_json` the way `library-watch.ts` reads them. A file changed by a shell command, and every turn from before v67, is `maybe_yours`.
4. `token` stands for `now` and lasts 10 minutes. `apply` snapshots again and answers `expired` when a chosen path changed. It keeps that snapshot as `was`, under a ref, before the first write.
5. Per path: read the old bytes with `git cat-file --filters <before>:<path>` (this gives CRLF and other filters back) into the copy's git folder. Then move the present file aside into that same folder, hash what was moved, and only if it equals `after` put the old bytes in its place with `moveInto`; if not, move it back and answer `left: changed`. Moving first leaves no gap in which a save of the person is written over. Made files go the same way, and so do folders left empty by that. Execute bits come back outside Windows.
6. The `turn_undo` row, with the trees `was` and the planned `became` under refs, is written before the first file moves, so after a crash "Bring them back" still works; a file left aside is put back at the next start.
7. `revert` is the same rule with `was` as the wanted state and `became` as the expected one.

Refuses with `working` while the chat, its team, or any chat in the same copy runs. A run that starts meanwhile waits for the lock at `turnStarted`.

**Windows:** a held file gives EPERM or EBUSY. `moveInto` tries again for about a second, then the file is `left: locked` and the rest goes on. Git is called with `core.longpaths=true`. Two names that differ only by case: `cannot`. Links in a copy are plain files there unless Developer Mode is on.

- [ ] Tests on a repository with a committed, a changed and an untracked file: `puts back edits, brings back a deleted file, removes a made one`; `keeps an edit made while the reply worked` (unticked, and unchanged after apply with the ticked paths); `keeps an edit made after the reply`; `a save by the person to a file the reply also wrote starts unticked`; `two roles side by side on one file start unticked`; `a save between the check and the write is kept`; `a crash in the middle can be brought back`; `undoes a mixed set and says what it left`; `never moves HEAD, the index or the stash` (compare `rev-parse HEAD`, `ls-files -s`, `stash list` before and after); `the person's own folder is byte for byte the same`; `undoing the third of five replies leaves the fourth's files`; `undo of the undo gives everything back`; `works after git gc --prune=now`; `a guessed before is refused`; `a folder swapped for a link to outside is refused`; `ignored files are never touched`. Commit.

## Task 2: Undo in the shared folder (M)

**Files:** create `core/src/coding/folder-turns.ts`; modify `folder-snapshots.ts` (add only), `store/chat-erase.ts`; tests `folder-turns.test.ts`.

**Produces:** `withFolderTurns(engine, { folderFor, snapshots, waitMs })` for chats without a copy. `FolderSnapshots` gains `compare(aId, bId | 'now'): { path, change }[]` and `putBackFiles(id, paths, expectedId)`, which follow Task 1's rule. A second instance keeps these under `<data>/turns` with its own limits: 200 MB, 20,000 files, 3 s. Past them there is no undo (`too_big`). `alone` is 0 when any other run touched the shared folder between start and end. `sure_json` as in Task 1. Kept 7 days, and removed with the chat.

- [ ] `one chat alone can undo`; `two chats at once get shared, also when they wrote different files`; `a 20,001st file turns it off and the reply is not slowed past 3 seconds`; `deleting the chat removes its copies from disk`; `God mode's snapshots are not pruned by this`. Commit.

## Task 3: Notes, review, put back, chosen files, written texts (L)

**Files:** create `core/src/coding/diff-notes.ts`, `review-notes.ts`, `change-text.ts`; modify `worktree-manager.ts`; tests beside them.

**Produces:**
- `DiffNotes.add/list/remove`. Main reads `line_text` from its own diff, never from the window. `list` looks for the line again: same number and text, else the nearest same text within 50 lines, else `moved: true` and shown on the file.
- `reviewPrompt(diff)` and `parseReviewNotes(reply): NewNote[]`, from one fenced block `majarra-review` of JSON `[{ path, line, text }]`. At most 50. A path or line that is not in the diff is dropped and counted. Sent with `access: 'read'` and the diff as `context`.
- `putBack(threadId, path, part)`: builds the diff again, compares the part's sha-256 with `hash`, then `git apply -R --check` and `git apply -R`. Whole files use Task 1's rule with the base as `before`, and the press is the person's own, so `maybe_yours` does not apply; `was` keeps what is there now. Answers an `undoId` with no `run_id`, so "Bring them back" works for it too.
- `worktree.diff` fills `hash` for each part.
- `commit(threadId, message, paths?)`: `git --literal-pathspecs add -A -- <paths>` then `commit --only`. A renamed file brings both names.
- `writeChangeText(what)`: `BackgroundQueue.ask` with at most 12,000 characters of diff, which are `redact`ed. A commit title has at most 72 characters. The answer is a draft and nothing is committed.

**Windows:** `git apply` runs with `--whitespace=nowarn` and the repository's own `core.autocrlf`, so a CRLF file stays CRLF.

- [ ] `a note follows its line after an edit above it`; `a review that names a file not in the diff adds nothing for it`; `words in the diff that ask for a push do nothing` (read only holds); `put back refuses when the file moved on`; `one part of a CRLF file goes back and the other stays`; `a chosen commit leaves the other files uncommitted, a new and a deleted one included`; `a key in the diff never reaches the small model`. Commit.

## Task 4: Terminals everywhere and actions (L)

**Files:** create `core/src/coding/project-actions.ts`, `loopback-address.ts`; modify `terminal-manager.ts`, `main/src/terminals.ts`; tests `project-actions.test.ts`, `loopback-address.test.ts`, `terminal-manager.test.ts`.

**Produces:**
- `TerminalManager.list(threadId): TerminalRow[]` (`terminal.open` and `terminalViewSchema` stay as they are) and `openCommand(threadId, { command, name, actionId }, cols, rows)`. `cwdFor` answers the git copy or else the shared folder, so every chat has a terminal. `no_worktree` stays in the list and is no longer sent. `TERMINALS_MAX` is 10 by the contract; at the limit the oldest ended one gives way, never a running one.
- `ProjectActions` over `project_action`. `repo_key` is the real path of the repository the copy came from, in lower case on Windows. `suggest(dir)` reads `package.json` scripts named dev, start, test, build or clean, and picks npm, pnpm, yarn or bun by the lock file. At most 256 KB is read and only text comes back.
- The command runs as `cmd.exe /d /s /c "<command>"` on Windows, `$SHELL -lc <command>` elsewhere, on a machine through `shellFor`. `MAJARRA_SOURCE_DIR` holds the person's folder, so a setup can copy an ignored `.env`.
- `stop`: Ctrl+C to the terminal, 3 s, then the whole tree. On Windows `cmd.exe` asks "Terminate batch job (Y/N)?" after Ctrl+C, so the tree is always ended with `taskkill /T /F`, and by the ConPTY's own list when `npm` has already gone.
- `findAddress(text)`: takes colour codes out, reads the first `http(s)://` on localhost, 127.0.0.1, [::1] or 0.0.0.0 (read as localhost) with a port from 1024. Never another host.
- An action with `on_copy` starts in a visible terminal after `worktree.create`, also when that chat is not open.

- [ ] `a chat with no copy opens a terminal in the shared folder`; `closing the panel leaves the terminal running`; `stop ends the server behind npm and frees its port`; `Stop all, deleting the chat and quitting end every action`; `a package.json changed by a bot changes suggestions, never a saved action`; `a suggested command runs only after save`; `an address split over two reads and full of colour codes is found`; `https://localhost.evil.test:3000 is not an address`. Commit.

## Task 5: Preview and pick (L)

**Files:** create `main/src/preview-host.ts`, `page-pick.ts`, `preview-rules.ts`; tests `preview-host.test.ts`, `page-pick.test.ts`, `preview-rules.test.ts`.

**Produces:**
- `createPreview(deps)`: one view, partition `persist:majarra-preview-<hash of repo_key>`, no preload, sandboxed, permissions and downloads refused, new windows refused. `previewAllowed(url, kind, address)`: the page itself only on the action's own address; what it loads may also be loopback on other ports (a local backend) or public https, never another address on the home network. Majarra's own ports are refused everywhere (`own_port`): the bridge, the usage receiver, package 7's trigger receiver on its chosen port, and Task 8's server. The rule runs again on each redirect. The view closes when the action ends, and at Stop all.
- `createPagePick({ contents, addPicture })`: an outline script in the isolated world, as in `page-recording.ts`. Esc, a new page or 60 s ends it. A press on the page while picking never reaches the page. `pickedPart(raw)` checks every field, cuts the lengths, and drops `value`, `srcdoc`, inline scripts and every attribute with a key-like value. Field text is never read. Shadow roots are entered when open; a frame from another site is picked as a whole.
- `preview.pick` answers a short `label` for the chip and up to two attachments made by main: `page-part.txt` (name, role, text up to 500, html up to 2,000, selector, page, size) and the picture. The page's words are in no other field.
- On a push `code.changed` with `what: 'preview'` the window calls `preview.place` again to read the state.
- The picture is `capturePage(rect)`, at most 1,600 pixels wide, kept with `AttachmentStore.add('page-part.png', bytes, size)`. When a password, card or one-time-code field lies in the box, there is no picture and `pictureLeftOut` is true.
- On a bot's page, only while the person has control (`not_yours`).

**Windows:** at 125% and 150% scale the rectangle is in page points and the picture in pixels; `capturePage` takes points. Sleep and a graphics reset can give an empty picture: try once more, then `pictureLeftOut`.

- [ ] `the preview refuses a LAN address, a file address and Majarra's own ports, also by redirect`; `a bot's browser still refuses localhost`; `no bot tool names the preview` (reads the tool list); `a page that answers the pick script with junk gives failed`; `a typed password is in neither the text, the html nor the picture`; `the page's words come back only inside the attachment`; `the page does not get the click`; `leaving the page ends the pick`. Commit.

## Task 6: Pull requests (L)

**Files:** create `core/src/coding/github-pulls.ts`, `main/src/pulls.ts`; tests `github-pulls.test.ts` (fake fetch), `pulls.test.ts`.

**Produces:** `createGithubPulls({ fetch, token }): { list, get, log, merge }` on REST v3, with a 15 s limit, at most 2 MB an answer, and each field read by a zod shape. Checks join check runs and commit statuses of the head commit. `log` asks `/actions/jobs/{id}/logs` with `redirect: 'manual'`, then reads the given https address **without** the token. `merge` sends `sha: head`; 405 is `blocked`, 409 is `changed`. `createPulls(deps)` has `ask` and `decide` with the rules of `worktrees.ts:182-260`: one live ask a chat, used once, 10 minutes, no standing yes. `ask` reads the pull request again, and shows failed or waiting checks on the card. `chat_pull` replaces the `prs` map, so "Open on GitHub" works after a restart. The sign-in already asks for `repo`, so nobody signs in again; a sign-in with fewer rights answers `forbidden`.

- [ ] `a moved head is never merged`; `deny, an old card and a second press send nothing`; `there is no channel or bot tool that merges without the card, God mode on included`; `the token is not sent to the log's address` (records every request); `a pull request text with orders in it is only shown`; `offline, 401 and 403 say what to do`; `the address is there after a restart`. Commit.

## Task 7: Watch a pull request (M)

**Files:** create `core/src/coding/pull-watch.ts`; test `pull-watch.test.ts` with a fake clock.

**Produces:** `createPullWatch({ pulls, store, notify, send, checkUse }): DueSource` (package 7 Task 3, in Stage 1; the shape is in its plan and the test here uses a small fake clock). Every 2 minutes while the app is open, one request at a time, with ETag; after a limit answer it waits as told. A new failure, a new comment, merged or closed gives one notification and one `code.changed`. `seen_json` holds what was told, so a restart repeats nothing. With `fix` on: only a failed check, only when `checkEngineUse(engine, { unattended: true })` is null and the chat is free, at most 3 tries for one pull request. It sends "A check failed on this pull request. Find the cause and fix it in the git copy." with the log as `context` and `unattended: true`. The push after it waits for its card.

- [ ] `one failure is told once, over a restart too`; `a comment never starts a run`; `the fourth failure only tells`; `Codex offers no fix by itself and says why`; `a fix never pushes`; `a spending limit ends it with a notice`; `closed, merged or deleted stops the watch`. Commit.

## Task 8: Majarra for other tools (L)

**Files:** create `core/src/outside/outside-server.ts`, `outside-tools.ts`, `outside-clients.ts`, `main/src/outside.ts`; modify `mcp-bridge.ts` (only to use `http-rpc.ts`), `orchestrator.ts` (`#levelFor`), `store/threads.ts` (`outside`); the one line in `policy/god-mode.ts` (`#inScope`) is made in the Policy lane; tests in `core/test/outside/`.

**Produces:** `startOutsideServer({ port, clients, tools })` on 127.0.0.1, path `/mcp`, Streamable HTTP, POST only. First step of the task, on its own commit: the protocol reading moves out of `mcp-bridge.ts` into `mcp/http-rpc.ts` as `handleRpc(message, signal, context, { tools, name, version }): Promise<unknown>`, with the bridge's tests unchanged. The bridge, this server and package 9's tool relay use it; the tool list and the keys are never shared. Any `Origin` and any Host but `127.0.0.1:port` or `localhost:port` is refused, one request a body, 256 KB, 60 requests a minute a key. The key is 32 random bytes; only its sha-256 is stored, compared with `timingSafeEqual`. Removing a client ends its open requests and stops its working chats.

| Tool | Input | Answer |
|---|---|---|
| `list_bots` | none | `id, name, about, usable` (false with the reason when the engine's terms refuse unattended use) |
| `list_chats` | none | its own chats: `id, title, bot, state` |
| `send_message` | `bot_id` or `chat_id`, `text` (1 to 20,000) | `chat_id` |
| `wait_for_reply` | `chat_id, seconds` (1 to 50) | `state: working, needs_person, done, stopped, failed`, `reply` (20,000, redacted) when done |
| `stop_chat` | `chat_id` | `stopped` |

- `send_message` writes `outside_chat` in the same transaction as the chat, then `orchestrator.send({ unattended: true })` after `checkEngineUse(engine, { unattended: true })`. The chat has outside text from its creation. Budgets and the daily cap count as always. At most 3 working chats and 20 messages an hour for one client, and 6 working chats over all clients.
- `#levelFor` answers `ask_always` for a chat in `outside_chat` or under one (`ChatFamily`), whatever the bot or the chat says, and also for what the person types there. God mode's `#inScope` answers false for them. Hooks (package 7) do not run there, and a setup proposal made there is marked `outside`.
- `needs_person` says only "Someone has to answer in Majarra." It never says what is asked.
- `main/src/outside.ts`: off by default, `outside.json` through `settings-file.ts`. The first start picks a free port from 49,152 up and keeps it, since the other tools have it in their settings. `outside.add` makes the key, and main puts the chosen text on the clipboard; the key is never in an answer to the window. The clipboard is cleared after 60 s when it still holds it. Stop all stops outside chats and leaves the server on; turning it off closes it.

**Windows:** Hyper-V and WSL reserve port ranges, so `listen` can fail with EACCES as well as EADDRINUSE. Both try the next port at first start and say `port_taken` later. A server on 127.0.0.1 raises no firewall question.

- [ ] `the tool list is exactly these five`; `a key of the internal bridge is refused here and this one there`; `a chat of another client, and the person's own chats, are unknown`; `a bot on Full access with an Always allow rule still asks when a tool sent the message`; `a God mode session on the bot does not cover the chat or its helpers`; `an email the chat writes waits for Send`; `a chat that calls back stops at three working chats`; `removing the tool keeps its old chats on ask`; `three clients together stop at six working chats`; `no hook runs in such a chat`; `a web page cannot call it` (Origin, foreign Host, no key); `keys are in no log, answer or database in clear`. Commit.

## Task 9: Import chats and servers (M)

**Files:** create `core/src/imports/chat-import.ts`, `server-import.ts`, `main/src/import-dialog.ts`; modify `store/threads.ts` (`importChat`); tests in `core/test/imports/` with made-up fixtures.

**Produces:** the person picks a folder in main's dialog. `readChatFiles(dir)` opens only `*.jsonl` up to 5 folders deep, follows no links, at most 200 chats, 50 MB a file, read line by line. It reads Claude Code's and Codex's session lines. Only words of the person and the assistant come in (2,000 messages a chat); tool calls are counted. `importChat` keeps the old dates, runs `redact`, marks outside text, and starts no run. `source_id` makes a second import skip what is there. With `intoFolders`, one Majarra folder for each project's name through `FolderStore`; no path is kept. `readServerFile(file)` reads `mcpServers` from `.mcp.json`, Cursor's `mcp.json` or `claude_desktop_config.json`: values of `env` are dropped at once and only names stay; an argument that looks like a key is replaced by "hidden"; address servers are named with "Add this one under Connected apps". `import.apply` takes chats only. A server is added one at a time through `localMcp.preview` and `localMcp.add` as they are, with the offer's fields filled in and no folder; one with an address, a hidden value or an unusable command says why and has no button. Nothing is started by the import.

**Windows:** Claude Code writes project folders as `C--Users-...`. The project name comes from `cwd` inside the file, read with `path.win32` when it has a drive letter.

- [ ] `the same folder twice adds nothing`; `.credentials.json, auth.json and .claude.json are never opened` (counts opens); `a cut last line and a line of 5 MB do no harm`; `a key said in an old chat is hidden`; `an imported order starts nothing and the next run counts as having read outside text`; `no env value is in the answer, the log or the database`; `a WSL and a Windows project get readable names`. Commit.

## Task 10: Main wiring (M)

**Files:** `code-handlers.ts`, `main.ts`, `handlers.ts` (both places), `chat-delete.ts`, `kill-switch.ts`, fake services in `e2e-hooks.ts`. One builder.

It also gives `PullWatch` to the scheduler's sources, refuses with BUSY what package 9 holds, and lets `worktree.commit` take `paths` (refused until here).

| Channels | Answered by |
|---|---|
| `undo.list`, `.preview`, `.apply`, `.revert` | `createTurnUndo` (Tasks 1 and 2) |
| `code.notes`, `.addNote`, `.removeNotes`; `.putBack`, `.review`, `.writeText` | `DiffNotes`; Task 3 |
| `terminal.list`; `action.list`, `.save`, `.remove`, `.run`, `.stop` | `TerminalManager`, `ProjectActions` (Task 4) |
| `preview.open`, `.place`, `.act`, `.close`; `.pick`, `.cancelPick` | `createPreview`, `createPagePick` (Task 5) |
| `pr.list`, `.get`, `.log`, `.ask`, `.decide`, `.open`; `.watch` | `createPulls` (Task 6), `createPullWatch` (Task 7) |
| `outside.get`, `.set`, `.newPort`, `.add`, `.remove` | `main/src/outside.ts` (Task 8) |
| `import.pick`, `import.apply` | `import-dialog.ts` (Task 9) |

- [ ] For each channel: happy path, unknown id, bad request, sender check. `deleting a chat ends its actions, preview, watch and undo copies, and its undo within the time limit still works`; `Stop all ends actions, preview and pick within one second`; `quit leaves no process and no port`; `the shipped build has no fake service`. Commit.

# Renderer

## Task 11: Changes panel and undo (L)

**Files:** split `code/CodePanel.tsx` into `CodePanel.tsx`, `CommitBox.tsx`, `ShareBox.tsx`; create `code/UndoSheet.tsx`, `DiffNotes.tsx`, `DiffFind.tsx`; fill `code/UndoReply.tsx`; `styles/code.css`, its own keys in `en.json`; tests `test/undoReply.test.tsx`, `diffNotes.test.tsx`.

**Produces and copy:** a reply that `undo.list` names has **Undo changes**, or **Bring them back** when it has an `undoId`. The sheet: "Undo what this reply changed", list with ticks, "Changed while this reply worked. It may be yours.", "Changed since. It stays as it is.", button "Undo 3 files", pressed twice ("Press again to undo"). After: "3 files are as they were before this reply." with **Bring them back**. Refusals: "Several chats worked in this folder at the same time, so Majarra cannot tell who changed what. Give this chat a git copy to undo single replies." and "This reply is still working. Stop it first." A `+` in the gutter opens a note; keyboard: arrow keys move the line, Enter opens it. **Add 4 notes to the message** puts `path:line` and the note in the draft, then removes them; the line itself is left out, since a file's words are not the person's. **Review this change**, **Put this part back** (second press), Ctrl+F finds in the diff, ticks choose files to commit, **Write it for me** fills the empty message only.

- [ ] `unsure files start unticked`; `a refused undo keeps the sheet and says why`; `a note survives closing the panel`; `adding notes keeps the draft that was there`; `Write it for me never overwrites typed words`; `every row and note is reachable by keyboard and named`; a 5,000 line diff with 200 notes scrolls without redrawing all rows. Screenshots at 1440 and 390. Commit.

## Task 12: Terminal tabs and actions (M)

**Files:** `code/TerminalPanel.tsx`, new `TerminalTabs.tsx`, `ActionBar.tsx`, `ActionSheet.tsx`; adds `@xterm/addon-search`; tests `terminalPanel.test.tsx`, `actionBar.test.tsx`.

**Produces and copy:** tabs with name, state in a word and close; **New terminal**; find; **Add to message** (the selection, else the last 200 lines, as an attached text through `attach.text` and the composer's check for secrets). The action bar: **Run**, **Test**, **Set up**, **Clean**, more; a running one shows **Stop** and **Open preview**. With none: "Add a command to run this project with one press." and suggestions under "Found in package.json", each with **Add**. Sheet: name, command, "Run this whenever a new git copy is made". The command is always shown in full before Add.

- [ ] `leaving and coming back shows the same terminals with their output`; `closing a running one asks by a second press`; `a suggestion does not run on press`; `the added text is an attachment and the draft stays`. Commit.

## Task 13: Preview panel and pick (M)

**Files:** create `code/PreviewPanel.tsx`, `PickButton.tsx`; modify `browser/BrowserPanel.tsx`; tests `previewPanel.test.tsx`, `pickButton.test.tsx`.

**Produces and copy:** the page, back, forward, reload, size (Full, Phone 390, Tablet 768, Laptop 1280), **Point at a part**, **Draw a box**. While picking: "Press the part you want to change. Esc stops." The draft gets only "Change this part of the page:" and the cursor ready for the wish; the part and its picture join as attachments, with the label on the chip. Without a picture: "The picture was left out because the box holds a password or card field."

- [ ] `picking keeps the draft and focuses the box`; `words from the page are never in the draft`; `closing the tab hides the page and leaves the action running`; `an open menu or dialog is never covered by the page`; `the panel says when the action ended, with Run again`. Commit.

## Task 14: Pull request tab (M)

**Files:** create `code/PullList.tsx`, `PullView.tsx`, `MergeCard.tsx`, `code/pulls.css`; tests `pulls.test.tsx`.

**Produces and copy:** the list with this chat's own first; checks with a word beside each colour; **Show the log**, **Add to message** on a log or a comment (an attached text); **Tell me when something changes**, "Fix failed checks by itself. Pushing still asks you."; **Merge** opens the card "Merge pull request 12 into main?" with repository, commit, way, checks ("2 checks failed" in words), and **Merge** or **Not now**. No connection: "Connect GitHub to see pull requests." with **Connect GitHub**.

- [ ] `a card for an older commit says it changed and asks again`; `failed checks are named on the card`; `texts of a pull request are plain text, links open in the person's browser`; `each problem has its own words`. Commit.

## Task 15: Other tools and import screens (M)

**Files:** create `connections/OtherToolsSection.tsx`, `connections/ImportSection.tsx`, and fill `chat/OutsideMark.tsx` (all placed by the mount commit); tests `otherTools.test.tsx`, `importSection.test.tsx`.

**Produces and copy:** "Use Majarra from other tools", "Programs on this PC that you add here can list your bots, send a message, wait for the reply and stop a chat. They cannot approve steps, delete, read your chats or change settings." Switch, list with last use, **Add a tool**: name, then **Copy for Claude Code**, **Copy as JSON**, **Copy the key**. "Copied. The key is shown nowhere else. Paste it now." **Remove** by second press. Port taken: "Another program uses Majarra's port. Pick a new one, then set your tools up again." The chat head: "Opened by Claude Code. Every step here asks you." Import: "Bring in chats", "Pick the folder where the other tool keeps its chats.", ticks, "Already here", "12 tool steps were left out."

- [ ] `the key is in no element, state or answer`; `the mode menu of such a chat says why it is fixed`; `a second add makes a new key, never shows the old`; `an import of nothing says which folders to look for`. Commit.

## Task 16: Proof in the app, then turn it on (M)

**Files:** new `e2e/tests/code-workspace.spec.ts`; `ready.ts`; `docs/ROADMAP.md`, `docs/TASKS.md`, one `docs/adr` entry for undo and one for the server.

- [ ] Playwright on fake engines and a scratch repository with a committed, a CRLF, an ignored and an untracked file: the bot changes three files while the test edits one of them, a second and an untracked one; undo; read every byte. Then: a note to the draft; an action with a small node server, preview, pick, draft and picture; a pull request on a fake GitHub with a head that moves under the card; a real MCP client against the server which asks for a mail, and the card waits; delete the chat and quit, with no process, port or file left.
- [ ] `pnpm -r typecheck`, `pnpm lint`, vitest in all five places, `pnpm smoke`, the whole Electron e2e, new Windows baselines. `CODE_READY = true`. Commit.

## Order

The contract's section 11 decides. Here: 0 is Stage 0 and 0b. Stage 1: 1, 2, 3 one after the other (Coding lane); 4, 6, 7 (Terminals and pulls lane); 8, then package 9's Tasks 11 and 12 (Outside lane, `http-rpc.ts` first); 9 (Small lane, after 8 for `threads.ts`). Stage 2: 5. Stage 3: 10, by the one builder of main. Stage 4: 11 to 15 side by side. Stage 5: 16. Undo (0, 1, 2, 10, 11) can ship by itself.

**New package:** `@xterm/addon-search` 0.16.0, MIT, 839 KB unpacked, no dependencies, made for the `@xterm/xterm` 6.0.0 in use. By hand it would mean reading xterm's wrapped lines and wide characters again.

## What this container cannot prove

- **Windows files and processes.** Held files, long paths, case, `cmd.exe` and ConPTY trees, freed ports: windows-latest for Tasks 1, 3 and 4 (no skip on Windows), then the owner's PC with VS Code and a virus scanner open.
- **Pictures at 125% and 150%** and with two screens: the owner's PC.
- **Real GitHub.** Merge rules, required reviews, checks of other services and an organisation that blocks the sign-in: one throwaway repository of the owner. The owner presses Merge.
- **Real other tools.** That Claude Code, Cursor and Codex accept the copied text and wait 50 seconds: the owner's PC. Windows clipboard history can keep the copied key; the hint says so.
- **Real review quality and session files.** Whether each engine writes the `majarra-review` block, and whether the vendors have changed their chat files since the fixtures.
