# Your server and phone: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the laptop and the job goes on, on the person's own Linux server. The phone shows it, answers it and stops it. The result comes back without touching newer edits. One encrypted file holds a copy of everything except sign-ins, and an update never locks the person out of the older app.

**Architecture:** The server runs the same core classes as the PC (`Orchestrator`, `JobRunner`, `GodMode`, teams). What a bot starts there runs as a second system user, behind the `EngineLauncher` and `MachineExec` shapes that exist, so a bot can never read the server's keys. A job moves as a list of hashes plus pieces over the signed channel; one side holds it at a time. A bot on another machine reaches Majarra's tools over a second connection of the same kind (`ssh`, `docker`, `wsl`), with no open port.

**Tech stack:** node:sqlite, node:crypto (scrypt, AES-256-GCM, Ed25519), node:https, POSIX `sh`, Windows PowerShell, React, vitest, Playwright. No new package.

**Spec:** gaps document rows 13, 14, 15, 45 and section 3; `handover.md` section 4; `docs/MACHINES.md`. **Contract:** `2026-12-24-feature-contract-2.md` (this is package 9). It holds every channel, shape, table, error code and file owner; where this plan and the contract differ, the contract wins. Needs packages 1 to 6 wired in main and turned on.

## What was checked in the code today

| Claim | Found |
|---|---|
| Row 13: the phone only reads and sends | True. `server/src/phone-page.ts`, routes in `http-server.ts:124`. One ntfy button for a prepared decision exists (`core/notify/phone-answers.ts`), for jobs on the PC |
| Row 14: server Claude bots only read | True. `SERVER_CLAUDE_TOOLS`, `runtime.ts:56`. No jobs, teams, God mode or stop there either |
| Row 15: only routines are pushed | True, and only for model API bots |
| Row 45: bot packs only | True |
| Signed requests, replay and unpair | **Already there and tested** (`server/src/devices.ts`, tests `devices`, `own-server`). Two holes: used nonces live in memory, so a captured write works again in the minute after a restart; and only the device itself can unpair, so a lost phone stays paired |
| Tools on a remote machine, a second plan there, Windows over SSH | All three missing, as handover says (`claude-adapter.ts:432`, `machine-command.ts` `runsPrograms`). The Claude CLI there gets a config naming this PC's loopback port, which it cannot reach |
| No machine picker in a chat | True for the screen. `machine.ofThread` and `machine.setForThread` exist, with `renderer/src/settings/machines.ts:151` |
| Not in any list | **The server has one system user.** If a server bot gets `Bash` as things are, it can read `vault.key`, `majarra.db` and `devices.json`. Task 4 comes before any acting |

## What runs on the server, with which sign-in

Majarra never moves a sign-in. This table is also the text of the server screen (task 14) and of `docs/MACHINES.md`.

| Engine | On the server | Jobs with nobody there |
|---|---|---|
| Model APIs | The person's key, sent with **Send**, encrypted there | Yes |
| Claude Code | The vendor's own program, signed in by the person on the server itself: `sudo majarra-server sign-in claude`. The PC's sign-in stays on the PC | Yes, by its terms row. Decision D28 (Anthropic's written answer) stays open and the owner's |
| Codex | Only when Codex itself reports an API key (`account/read` type `apiKey`). **A ChatGPT sign-in is refused on the server**; `docs/RESEARCH.md` 1.2 says hosted use needs a key | No, its row says attended only. OpenAI with the key is offered instead |
| Copilot, OpenCode, Antigravity, Grok, Cursor, Devin | Not offered | No |

This takes Codex on a ChatGPT plan away from server chats that have it today. The refusal says why and what to do.

## Global constraints

- Majarra never reads, stores, copies or passes vendor tokens. Terms rows in `engine-policy.ts` do not change and are the only source.
- Main, and on the server its service, judge paths, secrets, schedules, rights and terms. Screens ask.
- Text from chats, files, tools and the server is data. Files from the server never start a program on the PC.
- Sends, payments, deletes, public posts, merges and pushes wait for the person's yes on the server too, except where a God mode session covers them.
- Migrations v1 to v65 are not edited. This plan's is v68 (`server-moves`), which lands in the contract commit.
- No task here edits a shared file, a migration, a channel list or a shell file; the contract and mount commits did.
- One job, one runner. `goal_job.held` is the single gate, checked in `JobRunner` itself and not only in the callers.
- English, dark, plain words, no middle dots or em dashes. Desktop strings in `en.json`. The phone page's words are in `apps/server/src/phone/words.ts`, as `tray-strings.ts` does for main, because the renderer's test refuses keys it does not use.
- Every rename of a finished file uses `moveInto` or `moveIntoNow`. No two files whose names differ only by case.
- Terms used: server, machine, phone, job, copy, backup file, "Move to your server", "Bring it back".

## Review focus

1. **The network drops just after "start" reached the server.** The PC must not go on with the job too. It stays held and asks again; it never runs in both places. Only `Keep it here`, which the person confirms, may leave two for a while, and then the server's result is never merged. Tests in task 10: `an answer lost after start leaves one runner`, `after Keep it here the server's copy is ended and never merged`.
2. **The person edits a file on the PC while the server works on the same one.** Their edit stays, the server's version lands beside it, and nothing is deleted that they changed. Test in task 9: `a file changed on both sides keeps both`.
3. **A backup is restored on a new PC while the old one still runs.** Routines, triggers, hooks, waits and jobs must not run twice or spend, so all come back paused. Tests in task 8: `a restored copy starts nothing by itself`, `an app opened from the safety copy starts nothing by itself`.
4. **The phone shows one command, and another is waiting when the person presses Allow,** or the server restarted in between. The answer counts only for the exact text shown. Test in task 6: `an answer for other text allows nothing`.
5. **The disk is full, or the program stops, in the middle of an update, a restore or a return.** The next start has the old state or the new one, whole. Tests in tasks 1, 8 and 10: `a stop after each step leaves a whole copy`.

---

# First, on its own

## Task 1: A copy of majarra.db before the first migration (M)

It lands before the contract commit, so no build ever runs v66 to v69 without it. Release this with, or before, the first version that carries v59 or later. Package 10 (handover section 4 asks for the same copy) relies on it and builds nothing of its own. `openAppStore` (`main/src/store.ts:28`) and `openServerRuntime` migrate with no copy today.

**Files:** new `core/src/store/safety-copy.ts`; `core/src/store/index.ts`, `main/src/{store,main,startup-strings}.ts`, `server/src/runtime.ts`; new `docs/BACKUP.md`; tests `safety-copy.test.ts`, `store.test.ts`, `startup-strings.test.ts`.

**Produces:**
```ts
copyBeforeMigrating(db: DatabaseSync, dbFile: string, known: number, deps?: { free?(dir: string): number }):
  | { kind: 'not_needed' } | { kind: 'kept'; file: string } | { kind: 'failed'; why: 'disk_full' | 'other'; needBytes: number };
listSafetyCopies(dbFile: string): { file: string; version: number; at: Date }[];   // newest first
openSafetyCopy(dbFile: string, copy: string): void;                                 // the newer database is moved aside, never deleted
pauseEverything(db: DatabaseSync): { routines: number; jobs: number };              // after openSafetyCopy, and task 8 after a restore
```
- Name: `majarra.before-update.v<from>.db`, one for each schema version, never written over. Made with `VACUUM INTO ?` to a `.part` name, checked with `quick_check` and its version, then `moveIntoNow`. This folds in `-wal` and `-shm`. Checked here on Node 24: it works with a quote in the path, keeps full text search, and refuses a file that exists. Mode 0600. The three newest are kept.
- An empty database, or one at the known version, makes no copy.
- When it fails, nothing is migrated and main asks: "Majarra needs {size} MB of free space to keep a copy of your data before it updates it." **Quit** or **Update without a copy**. The server stops with the same words in its log.
- On `SchemaTooNewError` main asks: "Your data was last used by a newer Majarra. You can open the copy from before that update, made on {date}. Newer chats stay in a separate file." **Open the copy** or **Quit**. Without a copy: "Install the newer Majarra to open it."
- `pauseEverything` looks at which tables and columns there are and, for each, pauses routines, turns triggers and hooks off, stops pull request watches and actions on new copies, empties waits and turns, and holds each unfinished job as `restored`. After opening an older copy it runs once the migrations are done, since `held` comes with v68. The person is told: "Routines and jobs are paused, so nothing runs twice."
- Versions already installed do not have that question. `docs/BACKUP.md` gives the steps by hand: close Majarra, rename two files.

- [ ] `a v58 database is copied once and then migrated`; `what was only in the wal is in the copy`; `a second start makes no second copy`; `a new database makes none`; `a full disk changes nothing in the database`; `a stop after each step leaves a whole copy and no .part in use`; `opening the copy moves the newer file and its wal aside`; `an app opened from the safety copy starts nothing by itself`; `the server does the same`.
- [ ] Windows: a virus scanner can hold the file, so the move is tried again; main closes its handle before `openSafetyCopy`. Commit.

---

# Core and server

## Task 2: Shapes, channels and the migration (Stage 0, one commit for all four packages)

Built from the contract: `packages/shared/src/{server-work,job-move,backup}.ts` with this package's 22 channels in this order, `ownServer.devices`, `ownServer.unpairDevice`, `ownServer.addPhone`, `ownServer.setPhonePush`, `machine.accounts`, `machine.signIn`, `job.goOn`, the eight `serverMove.*`, the seven `backup.*`; the pushes `serverMove.updated` and `backup.updated`; `schema-v68.ts` (`goal_job.held`, `job_move`, `server_nonce`, `server_request`); the codes `SERVER_MOVE_*`, `BACKUP_*` and `MACHINE_NO_ACCOUNT_THERE`; the stubs `main/src/server-handlers.ts` and `backup-handlers.ts`; `renderer/src/mock/server.ts`. The shapes that only travel between the PC and the server (`MoveManifest`, `JobBundle`, `JobMoveWire`) are zod shapes in `core/src/jobs/move/wire.ts`, made in task 9. No channel here is on the MCP bridge.

The list of files of a move is `moves/<id>/base.json` beside the database; it can be megabytes. `job_move.base_hash` is its hash, null until it is written.

- [ ] `v68 up then down leaves the old schema`; `a second open move of one job is refused by the table`; `a passphrase is in no log entry, error or audit row`.

## Task 3: Device kinds, rights, replay after a restart (M)

**Files:** `server/src/{devices,http-server,cli}.ts`, `core/src/own-server/own-server-client.ts`; tests `devices.test.ts`, `own-server.test.ts`.

**Produces:**
- `Device.kind`. It comes from the pairing code (`openPairing(dataDir, kind)`), never from the request. In an old `devices.json` a device named exactly `Phone` reads as a phone, any other as a desktop.
- `mayUse(kind, method, path): boolean`, one table. A phone: status, bots, chats, approvals, jobs, stop, unpair itself. Only a desktop: keys, routines, moves, devices, push, pairing. Refusal: 403 `NOT_ALLOWED`.
- `StoredNonces` with the `use(nonce, now)` of `NonceCache`. A write is saved in `server_nonce` before the request is handled; reads stay in memory only, so a poll writes nothing.
- `key` (uuid) in the body of every phone write that starts something (chat, message, job), optional for older pages; kept in `server_request`. The same key from the same device gives the first answer again, for 24 hours.
- Routes `GET /v1/devices`, `DELETE /v1/devices/:id`, `POST /v1/pairing`, and `GET /v1/about` → `{ protocol: 2, can: ('approve' | 'jobs' | 'work' | 'move' | 'push')[] }`. `/v1/status` keeps its strict shape, or an older desktop could not read it. No `/v1/about` means "Update Majarra on the server".

- [ ] `a captured write is refused after a restart`, also with a device clock 50 seconds ahead; `two of the same request at once: one is handled`; `every route is in the rights table` (walks the routes); `a phone cannot send a key, a routine or a move`; `a phone code cannot pair a desktop`; `the PC unpairs a lost phone and its next request says UNKNOWN_DEVICE, after a restart too`; `an old devices.json reads`; `the same start twice makes one chat`. Existing tests stay unchanged. Commit.

## Task 4: Bots work as a second user (L)

**Files:** new `server/src/{work-host,work-client}.ts`; `server/src/cli.ts`, `install/install-server.sh`, `.github/workflows/ci.yml` (job own-server); tests `work-host.test.ts`.

**Produces:**
- User `majarra-work`, home `/var/lib/majarra-work`, folders `home/` and `files/`, all 0700. Unit `majarra-work.service` runs `majarra-server work` with the same hardening and write access to that folder only. It listens on `/run/majarra/work.sock`, 0660, group shared by the two users; nothing on the network.
- One connection is one program. The first line is JSON `{ program, args, cwd, env, stdin }`, at most 1 MiB, then frames `[kind u8][length u32][bytes]` for stdin, stdout, stderr, exit and signal. When the connection closes, the whole process group is killed (`leash.ts`). `env` allows named variables only.
- `workLauncher(threadId): EngineLauncher` starts `majarra-server enter`, a small client that joins its own stdio to the socket, so `ClaudeAdapter` and `CodexEngine` do not change. `WorkExec` has the `run` of `MachineExec`, plus `read(path)` and `write(path, mode)` as streams.
- **The service itself never opens a path under `files/`.** Every read, write, hash and proof goes through the work user, so a link to `vault.key` made by a bot opens nothing. API bots on the server get `Bash` only, the rule package 6 has for SSH machines.
- `sudo majarra-server sign-in claude` runs `claude auth login` as the work user in the terminal; `sign-in codex` runs `codex login --with-api-key`. Running the installer again adds all this to an old server, keeps its data, and says that Claude Code must be signed in once more. Without the work user, `about.can` has no `work` and bots only read, as today. Uninstall removes both users.

- [ ] `a program there cannot read vault.key, majarra.db or devices.json` and `a link to vault.key in the work folder is not followed` (CI, real users); `closing the connection ends a child of a child`; `a name outside the list is not passed on`; `a megabyte of arguments arrives whole`; `binary output arrives unchanged`; `an update keeps chats and keys`; `uninstall leaves no user, unit or folder`. Commit.

## Task 5: The server acts (L)

**Files:** `server/src/runtime.ts` split into `runtime.ts`, `engines.ts`, `jobs.ts`; new `core/src/own-server/server-terms.ts`; tests `runtime.test.ts`, `server-jobs.test.ts`, `server-terms.test.ts`.

**Produces:**
- `checkServerUse(engine, { codexAccount, unattended }): EngineUseRefusal | 'ENGINE_PLAN_ON_SERVER' | null` over `checkEngineUse`. Every server job counts as unattended. The error text is the table above in a sentence.
- Claude gets `Read, Glob, Grep, Bash, Edit, Write, TodoWrite` through `workLauncher`, in `files/<thread id>`. `workspaceDirs` is that folder, so the policy's floors hold as on the PC. `mcpConfig` points at a bridge in the service (`startMcpBridge`) with only `team__` tools and `secrets__write_env`; it is a 0600 file of the work user, so its token is in no command line.
- `JobRunner`, `withTeams`, `TeamRunner` and `createGodMode` are built as in `main.ts`, with a session key in the server's `SecretStore` and the boot id from `/proc/sys/kernel/random/boot_id`. Proof uses `placeOn(workExec, 'server', folder)`. God mode there covers the job's own folder; `sudo` and other folders cannot work inside the service, so such a step is parked and says so. For a whole server, God mode over SSH exists.
- `approvalTimeoutMs` is 24 hours here. A chat bot made before this version keeps its approval level, so its first edit asks.
- Start: `resume()`. Stop of the service: `suspend()`, then close, so an update never cancels a job.

- [ ] `an edit waits, and runs after a yes`; `it is not run after a no or after 24 hours`; `a job plans, works and is proved in the work folder`; `restarting the service goes on with the same step`; `a team's roles run on their own engines and a role that is not allowed names its backup`; `Codex with a ChatGPT account is refused with the words; with an API key it chats and gets no job`; `God mode parks a step that needs sudo`; `stop all ends jobs, helpers and programs`. Fake engines and `fake-ollama.ts`. Commit.

## Task 6: What the phone can ask for (M)

**Files:** new `server/src/{inbox,phone-routes}.ts`; `http-server.ts`; new `server/src/push.ts` over `core/notify/phone-push.ts`; tests `inbox.test.ts`, `phone.test.ts`.

**Produces:**

| Route | Does |
|---|---|
| `GET /v1/inbox` | `{ approvals: phoneApprovalSchema[], jobs: { job: jobViewSchema, chat, bot, blockSeen, god: { endsAt } \| null }[], working: { threadId, chat }[] }`, everything in one read |
| `GET /v1/approvals/:id` | the same card with its whole text |
| `POST /v1/approvals/:id` | `{ choice: 'allow' \| 'deny', seen }` → `{ state: 'allowed' \| 'denied' \| 'gone' \| 'changed' }` |
| `POST /v1/jobs` | `{ key, botId \| threadId, goal }` |
| `POST /v1/jobs/:id/answer` | `{ seen, text?, approve?, position? }` |
| `POST /v1/jobs/:id/stop`, `POST /v1/chats/:id/stop`, `POST /v1/stop-all` | stop; `/v1/stop-all` also ends God mode |
| `PUT /v1/push` (desktop) | `{ server, topic } \| null`, the person's ntfy settings |

`phoneApprovalSchema` = `{ id, threadId, chat, bot, tool, summary, detail, whole: boolean, risk, at, until, seen }`. `detail` is masked text, 400 characters in the list and whole (up to 512 KB) in the single read. `seen` is the SHA-256 of tool and whole text, and is `null` in the list when `whole` is false: a long command must be opened before it can be allowed. `blockSeen` is the SHA-256 of `JSON.stringify([kind, question, prepared ?? ''])` of a job's question. "Always allow" is not offered on a phone. A purchase and a batch of payments (package 10) cannot be allowed there, only refused: "This needs your PC." The desktop shows the same cards of a moved job and there the person can answer them, except a payment, which waits until the job is back.
Pushes hold no name, text or address: "A bot on your server needs your answer." or "A job on your server has finished." One for each new wait, none again within five minutes.

- [ ] `an answer for other text allows nothing`; `an answer after a restart says gone, and the step asks again`; `two answers: the first counts, the second says so`; `a secret in the command is masked, and the hash is of the masked text`; `a 100 KB command is not allowed from the list`; `stop works while a yes is awaited`; `the push body has no words from the chat, no bot name and no host`; `all routes refuse unsigned, stale, replayed and unpaired requests` (one table test over every route). Commit.

## Task 7: The backup file (M)

**Files:** new `core/src/backup/{format,contents,write,read}.ts`; tests beside each.

**Produces:** `writeBackup(out, { db, dataDir, passphrase, projects, signal, onProgress })`, `readBackupInfo(file, passphrase): BackupInfo`, `unpackBackup(file, passphrase, toDir, …)`.
- The key: `scrypt(passphrase.normalize('NFC'), salt)` with a new random 16 byte salt for each file, and `maxmem` set to 256 MB, since Node's default of 32 MB refuses these numbers. Nothing stores the passphrase or the key, and there is no way back without it; the screen says so before it is made.
- Format: `MJRBK1\n`, header length, JSON header `{ v: 1, kdf: 'scrypt', N: 131072, r: 8, p: 1, salt, noncePrefix, chunk: 1048576 }`, then AES-256-GCM pieces. The nonce is prefix (7 bytes), counter (4) and last-piece flag (1); the header's hash is authenticated with every piece. Inside: entries `{ path, size, sha256 }` and bytes, `manifest.json` first. A reader of version 1 takes exactly these numbers and calls anything else damaged, so a made-up file cannot use up the memory. The key takes 0.34 s here.
- The database is a `VACUUM INTO` copy, in which these tables are emptied, with a second `VACUUM` so that deleted bytes are gone (checked here): `vault`, `vault_index`, `connection_secret`, `account*`, `thread_account`, `codex_thread`, `codex_plan`, `god_session`, `god_entry`, `job_move`, `server_nonce`, `server_request`, `limit_wait`, `outside_client`, `turn_undo`, `folder_turn`, `worktree_turn`, `thread_worktree`. `outside_chat` stays, so those chats keep asking. `job_move` and `goal_job.held` go, and task 8 says what became of a job that was on the server. Connections stay in the list as "sign in again".
- Two fixed lists, `BACKUP_TABLES` and `BACKUP_FILES`, say **in** or **out** for each table and each file in the data folder. Files in: `workspace/` without `worktrees/`, `skills/`, `api-plugins/`, `network-rules.json`, `site-blocks.json`, `inbound.json`, and named keys of `settings.json`. Out: `allow-rules.json` (a file somebody else made must not bring standing yeses with it), `accounts/`, `voice-models/`, `pc/`, snapshots, `turns/`, git copies, moves, `outside.json`, `inbound-token`, the browser's own folders, logs, everything unknown.
- Words a person typed in a chat are in the file as they are, also a password they typed there. The screen says so; the file is encrypted for this reason too.
- Files that look like secrets (`secretFile(name)`: `.env*` but not `.env.example`, `*.pem`, `*.key`, `id_*`, `.npmrc`, `.netrc`) are left out and listed. `projects: false` leaves out `workspace/` folders, keeping documents, boards and books.

- [ ] `every table in the schema is in one of the lists`, read from a migrated database, and `every *_FILE and *_DIR constant of main and every folder joined to userData too`, so a new one fails the test; `the file holds no saved secret, token or passphrase in any piece` (plants one in each table, then opens and searches); `one changed byte, two swapped pieces and a cut end each say DAMAGED and unpack nothing usable`; `a wrong passphrase says so`; `a path with .., a drive, a reserved Windows name or a link is refused`; `a 5 GB file passes in under 200 MB of memory` (sparse file, on demand). Commit.

## Task 8: Make and restore a backup in main (M)

**Files:** new `main/src/backup.ts`, `main/src/restore-at-start.ts`; `backup-handlers.ts`, `main.ts` (first lines of start); tests beside.

**Produces:** main opens the save and open windows itself; the renderer never gets a path. The file is written as `<name>.part`, read back in full, then moved. Passphrase: at least 12 characters. It is held only for the call.
Restore: unpack to `restore/<id>/`, check all, refuse a newer schema (`BACKUP_NEWER`), refuse while a job is `moving` or a run works (`BACKUP_BUSY`), write `restore/ready.json`, start the app again. `applyRestore(dataDir)` runs before any database is opened: the current files go to `before-restore-<date>/`, the new ones take their place, and each move is written in `ready.json` first, so a stop anywhere is finished or taken back at the next start. Then the usual open, with task 1's copy.
In the restored database `pauseEverything` (task 1) runs before anything else, hooks lose their confirmed hash, check-ins and triggers are off, tasks waiting for a turn stop waiting, and paths under the old data folder become the new one. A file from somebody else must not loosen anything here: custom certificates in `network-rules.json` are dropped, a file marked managed on this PC is never replaced, Always allow rules and God mode sessions are never in a backup, and each bot's approval level is shown in the summary when it is "Full access". The person is told once: "Your backup is in place. Routines, triggers, hooks and jobs are paused, and API keys and connected apps need you again." A job that was on the server when the backup was made is held here with "It may still be working on your server. Look there before you press Go on."
`backup.putBack` swaps `before-restore-<date>/` in again by the same steps, and keeps what it takes away in the same manner. The folder stays until the person removes it; the screen shows its size.
`job.goOn` is built here: it lets go of a job held as `restored`, and only that, when the person presses "Go on" in the job's panel or on its task.

- [ ] `a restored copy starts nothing by itself` (due routine, a held trigger call, a limit wait in the past, an unfinished job); `Go on starts a restored job once and does nothing for one on the server`; `a made backup with a rogue certificate and Always allow rules changes neither`; `a managed network file here stays`; `a stop after each step leaves a whole copy`; `Bring back what I had puts the old data back`; `a backup from an older version is updated after it is restored`; `a full disk is found before anything moves`; `cancel removes the part file`. On Windows an open file stops a rename, so the swap is only at start, tries again, and names the file it could not move. Commit.

## Task 9: Pack a job and merge the result (L)

**Files:** new `core/src/jobs/move/{manifest,pack,merge,git-bundle}.ts`; tests beside each.

**Produces:**
```ts
buildManifest(folder, { sendSecrets: readonly string[], signal }): Promise<MoveManifest>;   // files: { path, size, sha256, run: boolean }[], leftOut, git: { head, branch } | null
exportJob(db, jobId): JobBundle;                 // chat, messages, plan, attempts, answers, bot, its team, the bot's own memories; ids kept
importJob(db, bundle, { held }): { jobId, threadId };   // one transaction, the same bundle twice is one job
comeHome(db, bundle, { moveId }): void;                 // new messages, steps, costs and state of that job into the chat that is here
mergeBack({ folder, base, result, incomingDir, snapshots }): Promise<{ applied: number; kept: Kept[]; notSaved: NotSaved[]; undo: string }>;
undoMerge({ folder, undo, snapshots }): Promise<{ putBack: string[]; left: string[] }>;   // `serverMove.undo`, "Undo" in the strip
```
- The skip list is `REBUILT` of `folder-snapshots.ts`, exported from there. Links are not followed and are listed. Limits: 20,000 files, 2 GB, 500 MB for one file. Secret files (task 7's `secretFile`) go only when ticked.
- `.git` is never sent or taken back as files, because its hooks and config can start programs. `git bundle` carries the history of the current branch; new commits come back into `refs/majarra/<move id>`, and uncommitted work as plain files.
- Merge: a snapshot first. A file is replaced only when the PC still has the hash from `base`: the present file is moved aside, hashed, and put back when it is not that one, as package 8 Task 1 does, so a save in between is never lost. Undo is the same rule the other way: only files that are still exactly what came from the server go back; the others are named. It never uses `FolderSnapshots.restore`, which writes over newer edits. When both sides changed it, the PC's stays and the server's is saved as `name (from your server).ext`. A file deleted there is removed here only if it is unchanged here. Names Windows cannot hold, two names that differ by case, and paths outside the folder go to `notSaved`, with their bytes kept in `moves/<id>/`.
- What comes back is text from another machine: main checks each row against `wire.ts`, keeps no approval, rule, level or account from it, and marks the chat as having read outside text for good, because this PC cannot know what was read there.
- The first turn on each side is told: "The work moved. The folder that was {old} is now {new}." Engine sessions do not move; the next turn gets the chat's history as after a change of engine.

- [ ] `a file changed on both sides keeps both`; `a file deleted there and changed here stays`; `undo puts back every byte, and leaves a file edited after the return`; `a chat back from the server counts as having read outside text`; `a level, rule or finished approval in the bundle is ignored`; `a save during the merge is kept`; `con.txt, a:b, A.txt with a.txt, and ../x`; `a hook and a git setting from the server never arrive`; `commits come back as a ref and the branch does not move`; `line ends are not changed`; `a bundle has no row of another chat, no key and no account`; `importing twice makes one job`. Commit.

## Task 10: Move it there and back (L)

**Files:** new `server/src/moves.ts`, `main/src/server-move.ts`; `core/src/own-server/own-server-client.ts`, `core/src/orchestrator/orchestrator.ts` (one option, after package 8 Task 8); tests as below. In the Jobs lane, earlier: `core/src/jobs/{job-runner,job-store}.ts` (`hold(jobId, why: 'moving' | 'on_server' | 'restored'): Promise<'held' | 'timeout'>`, `release(jobId)`). In the main lane: `server-handlers.ts`, `main.ts`; tests `moves.test.ts`, `server-move.test.ts`, `job-runner-hold.test.ts`.

**Routes** (desktop only): `POST /v1/moves` (manifest, answers which hashes it needs), `PUT /v1/moves/:id/files/:sha256/:part` (raw, at most 1 MiB, its hash is in the signature), `POST /v1/moves/:id/start`, `GET /v1/moves/:id`, `POST /v1/moves/:id/return`, `GET …/files/:sha256/:part`, `POST …/done`, `DELETE /v1/moves/:id`. Only the `PUT` has the bigger body limit. The client checks the pinned certificate before the first byte, as `putKey` does.

**Rules:**
0. **The gate.** A held job starts nothing: `#kick`, `#loop` and `resume()` return at once, `answer`, `answerEntry` and `recheck` answer false, `JobStore.active()` leaves it out while `openFor` and `unfinished` still give it. `hold` also clears its limit wait. `cancelAll()` covers held jobs. `Orchestrator` gets `held?: (threadId: string) => boolean`, true for a chat, its helpers and its roles while the job is `moving` or `on_server`: `send` then throws `ThreadBusyError` (`BUSY`), so typed messages, the queue, routines, triggers, limit waits, pull request fixes, tasks and other tools are all refused in one place. A trigger or routine logs it as skipped, once.
1. `hold` waits for the turn that is running to end, up to 10 minutes, then the move fails with `SERVER_MOVE_BUSY` and the job goes on here. "Stop this step and move now" (`endTurn: true`) ends it and that step is done again there.
2. The server starts only when every hash is right, in one transaction with the import. `start` twice gives the same job.
3. Once `start` was sent, the PC runs the job again only after the server said `not_started`, `returned` or `deleted`. Without an answer the state is `there` with `reachable: false`. `keepHere` is offered with the warning "The job may still be working on your server. Keep it here only if you know it is not." It sets `end_there`, holds nothing back here, and is the one case where two may run; when the server answers again the PC first sends `DELETE /v1/moves/:id` and never takes that result. The message says which: "Your server's copy was stopped. Its files were not brought back."
4. While the PC is on it reads the move every 15 seconds, or every 3 while its chat is open. New messages are added to the chat on the PC as they come. A job that finished comes back by itself; if the chat is open, the person sees it arrive.
5. The return is resumable by hash. `done` is sent after the merge is saved. The server keeps its copy for 7 days, then deletes files and chat.
6. The desktop's Stop all also calls `/v1/stop-all`. Without an answer: "Your server did not answer. Stop it from your phone."
7. The server's bots wait for a plan by the server's own `LimitWaits` on its own scheduler (package 7 Task 3), and a move sends no key, account or limit. A paid key on the server is used only by a bot that is set to it, or by the stand-in the person picked in the window.
8. God mode does not travel. It is turned on for the server in the same window, with its phrase, for work in the job's folder, and with no spending.

- [ ] `the PC quits and the job finishes there and comes back at the next start`; `an answer lost after start leaves one runner`; `a cut connection goes on where it stopped`; `a wrong piece is refused and sent again`; `another server at the same address gets nothing`; `Stop all reaches the server`; `after Keep it here the server's copy is ended and never merged`; `a message, a routine, a trigger and a limit wait in a chat on the server are refused here`; `a held job is not started by answer, recheck or resume`; `ten minutes of a long step end the move and not the job`; `a job on Antigravity needs a stand-in and is never started without one`; `the unfinished job is not started by resume() on the PC`; `a stop after each step leaves a whole copy`; `money is counted once`. Commit.

## Task 11: Majarra's tools and a second plan on another machine (L)

**Files:** new `core/src/mcp/tool-relay.ts`, `core/src/machines/machine-accounts.ts`; `machines/{machine-command,machine-engines}.ts`, `engines/claude/claude-adapter.ts`, `main/src/{main,accounts,machines}.ts`; tests `tool-relay.test.ts`, `machine-accounts.test.ts`.

**Produces:**
- `ToolRelay.ensure(machine, threadId): Promise<RelayPlace | null>`. A second `ssh`, `docker exec` or `wsl.exe` call makes `$HOME/.majarra/run/<id>` (0700, `<id>` from an HMAC of the chat) with two pipes (`mkfifo`) and copies them to its own stdin and stdout. Claude Code there gets a stdio server: `sh -c <fixed script> majarra <folder>`. On this PC the lines go to `handleRpc(message, signal, context, { tools, name, version })` of `core/src/mcp/http-rpc.ts` (package 8 Task 8, first step) with that chat's id. No port, no token, no `AllowTcpForwarding`, and nothing secret in a command line. It runs on the leash, one connection at a time; when one ends the next is opened, and the folder is removed at the end.
- Offered there: connected apps, browser, memory, team, boards, skills, `secrets__write_env`. Not offered: `documents__`, `sheets__`, `design__`, `pictures__`, `pc_control__`, because they work on this PC's files and screen. One list, `TOOLS_ON_A_MACHINE`. The hook settings are left out there, since they name this PC's port. If the relay does not open in 10 seconds, the turn runs without the tools and the chat says "Majarra's own tools could not be reached on {machine}. The bot works without them."
- A second plan: `machineLaunch` takes `account?: { variable: 'CLAUDE_CONFIG_DIR' | 'CODEX_HOME', id: uuid }`. A fixed script sets it to `$HOME/.majarra/accounts/<id>` (0700) on that machine. The person signs in there once with `machine.signIn`, which opens their terminal on the machine with the vendor's own login. Nothing is copied from this PC, and Majarra never looks inside the folder. Not signed in there: `AUTH_REQUIRED` with "This plan is not signed in on {machine}." It never falls back to the machine's other sign-in.

- [ ] Real `sh` in this container: `a tool call from the other side gets its answer`; `a call for another chat's folder is not possible from its id`; `a 900 KB result arrives whole`; `a new session does not read an old answer`; `cancel removes the folder and both programs`; `no argument holds a token or a bearer`; `a plan's folder is named by id only and an odd id is refused`; `the account's variable is set for its program and for no other`; `files tools are not listed`. Commit.

## Task 12: Bots on a Windows server over SSH (L)

**Files:** new `core/src/machines/windows-launch.ts`; `machine-command.ts`, `machine-exec.ts`, `machine-engines.ts`, `jobs/evidence-place.ts`; tests `windows-launch.test.ts` (Windows CI runs the script itself).

**Produces:** the remote command is always `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand <fixed script>`: base64 needs no quoting in `cmd.exe` or PowerShell, whichever the server uses. Program, arguments, folder and variables are the first line of stdin, as JSON, so length and quotes do not matter. The script reads that line byte by byte, starts the program without a shell, quotes each argument by the `CommandLineToArgvW` rules, copies the rest of stdin to it, and puts it in a Job Object that ends every child when the connection closes.
- Only an `.exe` is started. For a `.cmd` from npm: "Install Claude Code with its own installer on that server." A machine that does not let PowerShell add types says "This server's PowerShell is restricted, so bots cannot run there."
- `runsPrograms` is true for it now. A new `readsPosix(m)` is false; God mode, the server record and snapshots ask that one and stay refused there. `MachineExec.run` takes a Windows folder. `placeOnWindows` proves files and project scripts with fixed scripts.
- Tools over the relay use a named pipe for the current user in place of `mkfifo`.

- [ ] Windows CI, without ssh: `arguments with quotes, backslashes at the end, %PATH%, &, a new line and Arabic text arrive as they were`; `8 KB and 200 KB of arguments`; `closing stdin ends a child of a child`; `Ctrl+C is not needed`; `a .cmd is refused with the words`. Here: `no text from outside is in the command line`; `God mode over Windows SSH is still refused`; `a proof is read on that server`. Commit.

---

# Screens

## Task 13: The phone page (L)

**Files:** `server/src/phone-page.ts` split into `server/src/phone/{page.html.ts,app.ts,sign.ts,words.ts,phone.css.ts,icons.ts}` (`app.ts` built by esbuild in `scripts/build.mjs`); new `server/smoke/phone.spec.ts` and `server/playwright.config.ts`; CI job own-server.

**Produces:** dark, STYLE.md's colours and type, no brand gradient, 390 px first. Three places at the bottom: **For you**, **Jobs**, **Chats**. Targets are at least 44 px, `100dvh`, safe areas, 16 px fields so iOS does not zoom.
- For you: a card for each wait, newest first: bot and chat, what it wants in a sentence, the text in full in a box that scrolls, **Allow** and **Deny**. A longer one has **Read all of it** where Allow would be. Allow is a press on a button, never a swipe. After it: "Allowed. The bot goes on." Gone: "This was already settled." Changed: "This changed while you were reading. Look again."
- Questions of a job: the prepared answer, a field, **Send answer**. A sign-in, a payment or a human check says "This needs your PC."
- Jobs: goal, state in a word, steps with marks, **Stop**, with "Stop this job? What it made stays." **New job**: bot, goal, **Start**. At the top, **Stop everything** with one question.
- Chats: as today, with **Stop** while the bot works. Drafts stay when the page is closed.
- Offline: "No connection. This is how it was at {time}." Buttons are off. No answer is queued: a yes must be for now.
- `manifest.webmanifest`, icons and `apple-touch-icon`, no service worker. The pairing screen says: "On an iPhone, first add this page to your Home Screen, open it there, and then pair. The Home Screen page keeps its own key." Lost key: "This phone is not paired any more. Get a new code in Majarra on your PC, under Settings, Machines."
- Reads the inbox every 3 seconds while visible, every 30 while a job runs and nothing waits, never while hidden.

- [ ] Playwright at 390 by 844 with a real server, signed requests and a scripted engine: `pair, allow an edit, answer a question, start a job, stop it`; `a long command cannot be allowed from the list`; `unpairing on the PC shows the pairing screen`; `nothing is wider than the screen` with a 300 character word and at 320 px; `keyboard, names and contrast` (axe); `offline shows the time and sends nothing`; `text from a bot is text`; `the strict page rules hold, with no script or style inside the page`. Screenshots at 390 looked at. Commit.

## Task 14: Your server, and moving a job (M)

**Files:** `renderer/src/connections/OwnServerSection.tsx`, `ownServerApi.ts`; new `connections/{ServerDevices,AddPhone}.tsx`, new `renderer/src/move/{MoveDialog,moveApi,useMove}.tsx/ts`; fill `move/{MoveStrip,MoveButton,HeldJob}.tsx` (placed by the mount commit with `move/ready.ts`); its own keys in `en.json`, `styles/move.css`; tests, smoke `server-move.spec.ts`.

**Produces:**
- Server section: "What runs there" (the table above), **Phones and PCs** with **Unpair** in the row menu ("Unpair {name}? It cannot see or answer anything after this."), **Add a phone** (address, code, fingerprint, time left), the switch "Tell my phone when the server needs me" (off, needs the phone section's ntfy address; hint "The message has no names and no text from your chats."). `ownServerIntro` changes to say that jobs run there too.
- In a job's panel: **Move to your server**. The dialog shows what goes ("214 files, 38 MB"), what stays with reasons, secret files with a tick each (off), who does the work there, and what will wait ("Gmail is not connected on your server. That step will wait for you."). Buttons **Move it** and **Cancel**. Under it: "You can close this PC when the strip says On your server."
- `MoveStrip` in the job panel and at the top of the chat: "Sending, 12 of 38 MB", "On your server", "Your server is not answering. The job may still be working there.", "Coming back", "Back on this PC. 9 files changed." with **Undo** (`serverMove.undo`; after it "9 files are as they were. 1 was changed since and stays.") and, when some were kept, "2 files changed in both places. Yours stayed; the others are beside them." While it is there the composer says "This chat works on your server. Bring it back to write here." Waits show as the same cards as on the phone.

- [ ] `the strip never says On your server before the server did`; `every refusal says what to do next`; `a secret file is not sent unless ticked`; `unpair asks once`; `Move is not shown without a paired server`; keyboard, 390 px, axe. Commit. `MOVE_READY` hides every screen of this package, Backup too, and is turned on in task 16.

## Task 15: Backup, and where a chat works (M)

**Files:** fill `renderer/src/settings/BackupSection.tsx`, `settings/machinesPlus.ts` (placed by the mount commit); `settings/MachineName.tsx` (also placed, in the chat's head); new `settings/backup.ts`, `settings/MachineAccounts.tsx`; `settings/MachinesSection.tsx`; its own keys in `en.json`; tests, smoke `backup.spec.ts`.

**Produces:**
- Settings, General, **Backup**. "One file with your chats, bots, memory, boards and files. It leaves out sign-ins, saved API keys and saved passwords. Words you typed in a chat are in it." **Make a backup**: passphrase twice, **Make one for me** (25 letters and digits in groups, made in the window with `crypto.getRandomValues`), a tick "Include project folders", and "Without this passphrase nobody can open the file, and we cannot recover it." The result lists what was left out. **Restore a backup**: pick, passphrase, what is in it, then "This replaces everything on this PC. What you have now is kept in a folder beside it. Only restore a file you made yourself." **Restore and restart**. Afterwards the section shows "What you had before, from {date}, {size} MB" with **Bring back what I had**, pressed twice. A held job's panel says "Paused after a restore. Go on when no other PC works on it." with **Go on**.
- **Works on** in the chat's + menu, over `machine.ofThread` and `setForThread`: this PC and the machines, off while the chat works, with "The new place does not have this chat's files." The chat's head names the machine when it is not this PC.
- On a machine in Settings: **Plans on this machine**, each with its state and **Sign in there**. `machineWindowsServerLater` goes; Windows shows "God mode is not available on a Windows server."

- [ ] `the two passphrases must match and 12 characters are needed, said beside the field`; `the passphrase is in no state after the call`; `Bring back what I had needs a second press`; `closing the window during a backup does not end it`; `the picker is off while the bot works, with the reason`; `a plan never shows as signed in there because it is here`. Commit.

## Task 16: Proof and documents (M)

**Files:** `server/scripts/roundtrip.ts`, new `e2e/tests/server-move.spec.ts`, CI job own-server; `docs/{MACHINES,BACKUP,ROADMAP,TASKS}.md`, new `docs/adr` entries (second user on the server; one side holds a job).

- [ ] CI, installed with the real installer: a job is packed by a client, **the client is killed**, the job edits files after a signed phone answer, a second client brings it back, and the hashes match. The service is restarted in the middle.
- [ ] `e2e` on Electron with a fake server: move, quit, start, result, undo; and backup, restore, restart.
- [ ] Hostile list: the 60 commands of God mode's red team against the server policy; 20 file names; a server that sends too much, too slowly, or a wrong hash.
- [ ] The five vitest folders and `apps/server`, `pnpm -r typecheck`, `pnpm lint`, `pnpm smoke`.

## Order

The contract's section 11 decides. Here: 1 is Stage 0a, alone and first; 2 is Stage 0. Stage 1: 3, 4, 7 and 9 (Server lane, 3 and 4 side by side), 11 and 12 (Outside lane, after package 8 Task 8), and `hold` and `release` of 10 in the Jobs lane. Stage 2: 5 (after 4), 6 (after 3 and 5), 8 core parts (after 7), 10 (after 3, 5 and 9). Stage 3: what 8, 10 and 11 change in `main.ts`, by the one builder of main. Stage 4: 13, 14 and 15. Stage 5: 16. Tasks 4 and 5 are released together with 13: a bot that can act needs someone who can answer.

## What differs on Windows

The server is Linux only; the PC side is not. Copies and restores: open files cannot be renamed, so swaps are at start, with retries (1, 8). Returned files: reserved names, case, long paths, line ends, no run bit (9). `wsl.exe`, `docker.exe` and `ssh.exe` are ended with `taskkill /T`; closing their stdin is what ends the other side (11, 12). `ssh.exe` must be the one on `PATH`, with the agent service running. Key files need rights only for the person, or OpenSSH refuses them.

## What this Linux container cannot prove

| What | Where |
|---|---|
| systemd units, two users, the installer | CI job own-server (Ubuntu) |
| File locks on restore, `VACUUM INTO` beside a virus scanner, the PowerShell script and Job Object | windows-latest CI, then the installed build |
| A real Windows server over SSH, and whether its sshd ends the script when the line drops | the owner's server, or OpenSSH Server on a second PC |
| The relay over real WSL and Docker Desktop | the owner's PC |
| Claude Code signed in as the work user, a second plan on a machine, Codex reporting `apiKey` | the owner: they sign in, nobody else |
| A real phone: Home Screen page with the server's own certificate, IndexedDB kept for weeks, clock drift | the owner's iPhone and an Android phone. Android may offer a shortcut only, because the certificate is not public |
| The step that needs the older app: opening its copy | the owner's PC, with the last released build |

## Calls made

- **Codex on a ChatGPT plan stops on the server.** Majarra's own terms research forbids hosted use, and the code went further than it.
- **A second system user, not a sandbox per command.** The service has no rights to change user or make namespaces, and one user boundary protects every engine in the same way.
- **The phone answers for the server only.** If it answered for the PC through the server, someone who broke into the server could say yes to steps on the PC. The one ntfy button for PC jobs stays as it is.
- **God mode is turned on from the PC and can be stopped from the phone.** Turning it on is the risky half.
- **No answer from the phone is kept for later.** A yes sent when the line comes back may be for a moment that has passed.
- **Pipes in place of `ssh -R`.** It is one way for SSH, Docker and WSL, needs no server setting, and no other user of that machine can connect.
- **`.git` never comes back as files.** A hook or a setting written on the server would run on the PC.
- **A restored copy is paused.** Two PCs with the same routines would send twice.
- **A backup brings no standing yes.** It can come from anyone, and a rule in it would open this PC.
- **Undo after a return goes file by file.** Putting the whole folder back would take newer edits with it.
- **"Keep it here" may leave two copies at work.** The server is silent then, so nobody can stop it; the person decides, and the server's result is thrown away, never mixed in.
- **A failed copy stops the update.** Going on silently is the very thing the copy is for; the person may still choose it.
- **No app store apps** (row 71): they need the owner's accounts. **No terminal on the phone**: a stolen phone would hold a shell. **No restore of single items**: the first version replaces all and keeps the old folder.
