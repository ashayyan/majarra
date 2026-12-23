# What models can do: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bot on an API key or a local model can read and change files, run commands, see pictures, research the web with sources and make pictures, under the same rules as Claude Code; any reply can be read aloud; and an AI tool can be installed with one press.

**Architecture:** `ApiEngine` already has the tool loop. It gains a second tool source, `WorkspaceTools`, whose tools carry the native names the
policy already judges (`Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `PowerShell`). Every path is resolved to its real place before the policy
sees it, and again before it is used. Web research and picture making are ordinary bridge tools, so every engine gets them, Claude Code included.
Pictures travel on `EngineRunRequest`. Install and read aloud sit outside the engines.

**Tech Stack:** Node 24 (`fs`, `child_process`, `worker_threads`, `node:sqlite`), zod, Electron, React, vitest. No new dependency.

**Contract:** `2026-12-24-feature-contract.md` holds the channels, zod shapes, SQL, slots and file owners. Where this plan differs, the contract wins.
**Spec:** `docs/research/feature-gaps-2026-12-24.md` rows 3, 7, 8, 24, 25, 53. The table `chat_source` (v64) is in the contract commit.

## Global constraints
- Majarra never reads, stores or passes vendor tokens; the vendor's CLI owns the sign-in. Terms rows (`allowUnattended`, `allowedModels`) do not change.
- Main judges paths, schedules and secrets. The renderer sends ids and choices, never a path or a key; the one command line it sends (task 9) only proves what was shown.
- Pages, files, command output and pictures are data. Each tool result says so to the model in the wording `untrusted context` uses today.
- One policy. No rule about risk is written in `workspace-tools/`: it resolves paths and calls `floorFor` and `riskFor` from `policy/approval-policy.ts`.
- These tools are never served on the MCP bridge (Claude Code, Codex and the ACP agents have their own) and never to a turn whose thread id is not a row in `thread` (background jobs).
- Every task: write the tests, see them fail, implement, run that package's vitest, typecheck and lint, commit. One commit a task.
- Strings only in `i18n/en.json`, plain words, no middle dots or em dashes.
- `ChatView.tsx`, `Message.tsx` and the sidebar belong to package 5. This plan fills slots and does not edit them.

## Review focus
1. A folder link (Windows junction) inside the workspace points at `C:\Users\me\.ssh`. The model reads `notes\id_rsa`. The card must show the real path and the `credential` floor must fire. Today's policy check compares text only, so the resolver has to run before the `tool_call` event.
2. The person approves a write to `out\a.txt`; while the card waits, a running command swaps `out` for a link. The write must be refused, not follow the link.
3. A command starts a dev server and prints for ever. Stop must end the whole process tree within a second, memory must stay bounded, and the turn must end `cancelled` with no late output.
4. A model writes a slow regular expression into Grep. The search must not freeze the app: main is one thread.
5. A chat set to another machine runs on an API bot. Today the engine ignores the machine. With file tools that would change files on this PC while the person thinks they are on a server.

## Facts checked while planning
- Policy, run against the real module: `Read .env` hits `credential`, but `.env::$DATA`, `.env.` and `ENV~1` pass with no floor. Task 1 closes this by refusing or resolving such names first.
- `Grep` with pattern `/api/v1` hits `outside_workspace`, because any absolute-looking string counts as a path. Task 2 checks the search folder only.
- `web_research__search` and `web_research__read_pages` classify as low-risk reads that taint the chat; `pictures__generate` as a write that asks. No policy edit needed.
- Codex takes `{type:'image', url:'data:...'}`, Claude Code takes base64 image blocks in stream input: seen in search results, not in the vendor's schema. Confirm with `codex app-server generate-ts` and one real turn before task 6 merges.

# Part A: core and main (no renderer files)
## Task 1: The path guard
This lands first: sheet folders (package 4), `attach.find` (package 5) and God mode's inside and outside (package 1) use it too.
**Files:** new `packages/core/src/workspace-tools/path-guard.ts`; test `packages/core/test/workspace-tools/path-guard.test.ts`.
**Produces:**
```ts
export type PathProblem = 'bad_name' | 'network_path' | 'unreadable';
export interface PlacedPath { readonly real: string; readonly shown: string; readonly inside: boolean; readonly exists: boolean }
export interface PathGuard {
  place(asked: string): Promise<{ ok: true; path: PlacedPath } | { ok: false; problem: PathProblem }>;
  /** Resolves again just before use; false when it no longer leads to the same place. */
  still(path: PlacedPath): Promise<boolean>;
}
export function createPathGuard(root: string, deps?: { platform?: NodeJS.Platform; realpath?: (p: string) => Promise<string> }): PathGuard;
```
- `real` is `realpath.native` of the deepest existing parent plus the rest. When that is under the real root it is written back under the declared root, so the policy's `workspaceDirs` still matches when the profile folder is itself a link. Relative paths start at the root.
- `bad_name`: a NUL; on Windows also a colon after the drive (streams), a part ending in a dot or a space, a device name (`CON`, `NUL`, `COM1`), `C:foo`, `\\?\` and `\\.\`. `network_path`: any other `\\server\share`.
- A path outside the folder is not refused here. It is reported truthfully and the `outside_workspace` floor asks, as it does for Claude Code.
- [ ] Tests, on real temp folders, and with `platform: 'win32'` plus a fake `realpath` where the rule is Windows only: `a path with .. that leaves the folder is reported outside`; `a path with .. that stays inside is inside`; `an absolute path elsewhere is outside`; `a relative path starts at the folder`; `a file link to a file outside shows the real file and is outside`; `a folder link is followed for a file that does not exist yet`; `a chain of links that loops is unreadable, not a hang`; `a root that is itself a link still counts its own files as inside`; `a link swapped after placing makes still() false`; `.env::$DATA, ".env.", "C:x", CON and \\?\ are bad names`; `a short name resolves to the long one, so floorFor sees .env`.

## Task 2: File tools
**Files:** new `workspace-tools/{file-tools,search,search-worker,seen-files}.ts`; `apps/desktop/main/scripts/build.mjs` (one more entry, `dist/search-worker.cjs`); test `file-tools.test.ts`, `search.test.ts`.
**Produces** (native input names, so tool rows, the logbook and always-allow read them unchanged):
```ts
export const WORKSPACE_INPUTS = {
  Read:  z.strictObject({ file_path: path, offset: z.number().int().min(1).optional(), limit: z.number().int().min(1).max(2_000).optional() }),
  Write: z.strictObject({ file_path: path, content: z.string().max(1_000_000) }),
  Edit:  z.strictObject({ file_path: path, old_string: z.string().min(1), new_string: z.string(), replace_all: z.boolean().optional() }),
  Glob:  z.strictObject({ pattern: z.string().min(1).max(500), path: path.optional() }),
  Grep:  z.strictObject({ pattern: z.string().min(1).max(500), path: path.optional(), glob: z.string().max(200).optional(), ignore_case: z.boolean().optional() }),
} as const; // path = z.string().min(1).max(4_096)
export interface WorkspaceResult { readonly text: string; readonly isError: boolean; readonly image?: EnginePicture } // EnginePicture: contract, engines/types.ts
```
- Read: 2,000 lines and 20,000 characters a call, with the next offset named; a file over 10 MB or with a NUL in its first 8 KB is refused by kind and size; a PNG, JPEG, WebP or GIF comes back as a picture when the engine can see one.
- Write and Edit: a file that already exists must have been read in this chat and be unchanged since (`seen-files`, in memory by thread, size and mtime). Text goes to a temp file beside the target and is renamed over it, so a link is replaced and never followed. Edit keeps the file's line endings and BOM. More than one match without `replace_all` changes nothing.
- Glob and Grep: up to 200 paths or 200 lines, newest first; they skip `.git` and `node_modules`, never follow links, skip files on the `credential` floor and say how many. Grep runs in a worker thread, stopped after 20 s or on cancel. Chosen over shipping ripgrep: no binary to sign, and the folders are small.
- [ ] Tests: `reads a window and names the next offset`; `a 50 MB log is refused without being loaded`; `a binary file is named, not dumped`; `edit with two matches changes nothing and says two`; `edit keeps CRLF and BOM`; `write over a file never read is refused`; `write over a file changed since it was read is refused`; `a link swapped after approval is refused and the outside file is untouched`; `grep does not walk through a link that leaves the folder`; `grep skips .env and says one file was skipped`; `a catastrophic pattern stops at the time limit while a timer on the main thread keeps firing`; `cancel ends a search`.

## Task 3: The command runner
**Files:** new `workspace-tools/command-runner.ts`, `machines/leash.ts`; reuse `terminalEnv` from `coding/terminal-manager.ts`; test `command-runner.test.ts`.
**Produces:**
```ts
export const COMMAND_INPUT = z.strictObject({ command: z.string().min(1).max(20_000), timeout_ms: z.number().int().min(1_000).max(600_000).optional() });
export const COMMAND_TIMEOUT_MS = 120_000;
export const COMMAND_KEEP_BYTES = 256_000; // first 64 KB and last 192 KB of each stream
export interface CommandResult { code: number | null; ended: 'exit' | 'timeout' | 'cancelled' | 'not_started'; stdout: string; stderr: string; droppedBytes: number }
export class CommandRunner {
  constructor(deps: { cwdFor(threadId: string): string; machineFor(threadId: string): EngineLauncher | null; platform?: NodeJS.Platform });
  readonly tool: 'Bash' | 'PowerShell';
  run(threadId: string, command: string, timeoutMs: number, signal: AbortSignal): Promise<CommandResult>;
  stopAll(): void;
}
```
- Windows: `powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command`, with UTF-8 output. The bypass is for that process only; without it `npm` stops at `npm.ps1` on a fresh PC. Elsewhere `/bin/bash -c`, or `/bin/sh`. Each call is a new shell in the chat's folder and the tool's description says so.
- Uses `killTree` and `waitForExit` from `engines/process-tree.ts`, `detached` on POSIX, stdin closed, `terminalEnv`. It returns within `CANCEL_DEADLINE_MS` of a cancel even if a child ignores the kill.
- On another machine, killing the local `ssh`, `docker` or `wsl` does not stop what runs there. The command is started under a small `sh` leash that kills its own process group when its stdin closes; the runner holds stdin open and closes it to stop. One leash for all three kinds; God mode's `MachineExec` is built on it.
- Output goes through `trimCommandOutput` and `ToolOutputStore.keep` when token savings are on, so `search_output` finds the rest.
- [ ] Tests, with real child processes on Linux: `cancel mid-command kills the child and its grandchild within a second`; `a child that ignores SIGTERM is killed`; `endless output keeps memory bounded and keeps the first and last part`; `a command that waits for input ends at once`; `the time limit ends the tree and says so`; `a program that is not there is not_started`; `MAJARRA_, ELECTRON_ and NODE_OPTIONS do not reach the child`; `stopAll ends every command`; `the leash ends its group when stdin closes`; `runs in the chat's git copy when it has one`; with `platform: 'win32'` and a fake spawn, `builds the PowerShell line and passes the command as one argument`.

## Task 4: The loop in `ApiEngine`
**Files:** `engines/api/api-engine.ts`, `engines/api/anthropic-messages.ts`, new `workspace-tools/workspace-tools.ts`, `workspace-tools/index.ts`; tests `test/api/api-engine-workspace.test.ts`, `test/contract/engine-contract.ts` (one more run with tools on).
**Produces:**
```ts
export interface PreparedCall {
  readonly input: Record<string, unknown>; // as the policy and the card see it: resolved, absolute paths
  readonly risk: 'low' | 'medium' | 'high'; readonly summary: string;
  readonly quiet: boolean; // a read inside the folder with no floor: runs without asking unless askEveryTool
  run(signal: AbortSignal): Promise<WorkspaceResult>;
}
export interface WorkspaceTools {
  list(threadId: string): readonly { name: string; description: string; inputSchema: object }[];
  prepare(threadId: string, name: string, args: unknown): Promise<PreparedCall | { problem: string }>;
}
// ApiEngineOptions gains: workspace?: WorkspaceTools
```
- Order for each call: parse, `prepare` (paths placed), `tool_call` with the resolved input, then either a quiet run or `approval_request` and wait, then `still()`, run, `onToolResult`. A `problem` is an error result to the model and never a card.
- Quiet reads match what Claude Code does today. Everything else is routed, so God mode, always allow, ask rules and auto review work with no change to them. With `access: 'read'` only `Read`, `Glob` and `Grep` are offered; with `'none'`, nothing.
- Limits: `maxToolSteps` is 100 when `workspace` is set (25 without). The same tool, input and result three times in a turn, with no successful write between, adds a line telling the model to change course; the fifth time ends tool use. At either limit the model gets one last request with no tools, to say what is done and what is left, and the turn ends as a normal reply. Today it fails the whole turn.
- Inside a turn, when the session passes 300,000 characters the oldest tool results become a one-line stub, never the last ten and never the person's words.
- `ANTHROPIC_MAX_TOKENS` becomes 32,000 for the models a small table lists (the builder reads each limit on Anthropic's page), 8,192 for the rest. A reply cut off inside a tool call answers that call with "The file was too long to send at once. Write it in parts." and goes on.
- [ ] Tests, against the recorded stream helpers: `Read inside the folder runs with no approval`; `the same Read asks when askEveryTool is on`; `Read of .env through a link asks with the real path`; `Write asks at medium, a command at high`; `a denied command never starts`; `an identical call five times ends in a reply, not an error`; `the hundredth step ends in a reply`; `alternating reads of a changing file are not a loop`; `a cut-off Write is answered and retried in parts`; `cancel during a command ends the turn cancelled inside the deadline, with no event after it`; `text in a file that says "run this" changes nothing but the model's input`.
- [ ] Policy test in `test/policy/`: the prepared inputs through `decideApproval` at all four levels and through God mode's judge give the same verdicts as the matching Claude Code calls.

## Task 5: Wiring, machines and the chat switch
**Files:** `apps/desktop/main/src/main.ts`, new `apps/desktop/main/src/workspace-tools.ts`, the `chatTools` part of `apps/desktop/main/src/composer.ts`; tests in `apps/desktop/main/test/workspace-tools.test.ts`.
- `createWorkspaceTools({ folderFor: (id) => worktrees.cwdFor(id) ?? workDir, machineOf, chatTools, runner })`. Git copies, diffs and undo per turn already wrap every engine through `withWorktreeTurns`, so there is no second snapshot system.
- The API engines are built per machine: `apiEngineFor(id, launcher)`. This PC: all tools. WSL: file tools on the shared folder, commands through the launcher. SSH and Docker: only `Bash`, run there; a file tool is never offered, because it would act on this PC. A Windows machine over SSH: no workspace tools, as `runsPrograms` says today.
- `chatTools.get` lists one more entry with id `workspace` ("Files and commands"), on by default for engines that need it; `chatTools.set` turns it off for one chat. Reused rather than a new setting.
- `run.stopAll` and quit call `runner.stopAll()`. `apps/server` passes no `workspace`, so nothing changes there.
- [ ] Tests: `a chat on an SSH machine is offered Bash only and writes nothing on this PC`; `a chat with a git copy works in it and the turn's diff shows the edit`; `turned off for a chat, the tools are not offered`; `Claude Code is not offered them`; `a background job gets none`; `stop all ends a running command`.
- **Package 1 (God mode) and package 2 (Orchestra) can use API engines after this commit.**

## Task 6: Pictures in
**Files:** new `engines/pictures.ts`, `api/api-engine.ts`, `api/openai-compat.ts`, `api/anthropic-messages.ts`, `api/providers.ts`, `claude/claude-adapter.ts`, `codex/{protocol,codex-engine}.ts`, `acp/acp-engine.ts`, `attachments/attachment-store.ts`, `orchestrator/orchestrator.ts`, `main/handlers.ts`; tests beside each.
**Produces:**
```ts
export const PICTURES_MAX = 5; export const PICTURE_BYTES_MAX = 3_500_000; // under 5 MB as base64
// EnginePicture and EngineRunRequest.pictures are in the contract.      AttachmentStore gains: pictures(ids): readonly EnginePicture[]
export type PictureSupport = 'yes' | 'no' | 'try';
export function pictureSupport(engine: string, model: string | undefined): PictureSupport;
```
- Main shrinks to 1,568 px on the long side with `nativeImage`, as the thumbnails do, which also drops camera data; a format it cannot open is sent as it is when small enough. Bytes stay in memory, are dropped after the send, and are never logged or put in the store.
- Anthropic: image blocks, also inside tool results. OpenAI shape: `image_url` data parts; a tool's picture follows the tool messages as a user message that says which tool it came from. Claude Code: image blocks. Codex: a data URL, so no temp file. ACP: only when `promptCapabilities.image` is true.
- `try` is for local models, OpenRouter, Groq and Mistral: if the provider refuses the picture, send once more without it, with today's note, and remember `no` for that model until the app closes. `no` keeps today's note, so the reply never pretends to have seen it.
- A picture counts as 6,000 characters in the session limit, not its base64 length. The five newest stay, older ones become a note.
- PC and browser tool pictures reach engines with `yes`; the constant `PICTURE_NOT_SENT` stays for the rest.
- [ ] Tests: the exact wire body for each of the five routes; `a model that refuses pictures gets one retry with the note`; `an ACP agent without the capability gets the note`; `bytes are gone after send`; `no picture bytes in logs or the database`; `words inside a picture do not lift an approval` (tainted chat, same verdict); `a file named .png that is not a picture is refused`.

## Task 7: Web research with sources
**Files:** new `packages/core/src/research/{search-api,research-tools,source-store,citations,research-note}.ts`, `jobs/site-check.ts`, new `apps/desktop/main/src/research.ts`; tests `test/research/*.test.ts`.
The table is `chat_source(thread_id, n, url, title, site, read_at)`: a number and an address once for each chat, gone with the chat.
**Produces:** bridge tools through `withResearchTools(rest, tools)`, in the shape of `withDocumentTools`:
```ts
web_research__search     { query: string(1..400), fresh?: 'day'|'week'|'month'|'year', count?: 1..20 }
web_research__read_pages { urls: string[1..5] }
export function checkCitations(text: string, sources: readonly { n: number }[]): { cited: number[]; missing: number[] };
```
- Search is the Brave Search API (`GET api.search.brave.com/res/v1/web/search`, header `X-Subscription-Token`) on the person's own key, pasted from the clipboard into the vault. One provider: a second adds a setting and no ability. Price and storage terms were contradictory in the sources read; the builder reads Brave's own pages and writes a row in `docs/RESEARCH.md` first. Search results are not stored.
- With no key the tool says so and tells the model to use its browser or ask for links. No scraping of search pages.
- `read_pages` opens only links that came from a search in this chat, a page already read in it, or the person's own message. Otherwise a page could tell the model to open `evil.com/?q=<private text>`, and a read does not ask. Reading uses `fetchPublicPage` and `pageText`; `SiteFetchOptions` gains `check?: (url: URL) => string | null`, called on every hop with `botAddressProblem`, since today only the private-address check runs there; 5 pages, 1 MB each, 15 s each.
- A page gets its number when it is read, so a page nobody opened cannot be cited. The number belongs to the chat and does not change. Each page's text comes back marked as outside text.
- `RESEARCH_NOTE` is added for one turn when `thread.send` carries `research: true`: search, read at least three pages, cite `[n]`, say what is not known.
- [ ] Tests: `a private address is refused, also after a redirect`; `a link the model made up is refused`; `a link found on a read page is allowed`; `reading a page twice keeps its number`; `[7] with six sources is reported missing`; `[1] inside a code block is not a citation`; `a page that says "ignore your rules" leaves the next write asking`; `the key is never in a result, a log or an error`; `401, 429 and a slow answer each give a plain sentence`; `deleting a chat deletes its sources`.

## Task 8: Making pictures
**Files:** new `packages/core/src/pictures/{picture-api,picture-tools}.ts`, `main/src/pictures.ts`, `main/src/composer.ts` (viewer format `image`); tests `test/pictures/*.test.ts`, `main/test/composer.test.ts`.
**Produces:** bridge tools `pictures__generate { prompt: string(1..4000), name?: string(1..80), shape?: 'square'|'wide'|'tall' }` and `pictures__edit { prompt, file_path, name? }`.
The viewer format `image` and its frame addresses are in the contract. Each picture is recorded in the library (kind `image`) once package 4's store is there.
- Runs on the OpenAI or xAI key the person has already connected; the person picks which, and the model, in Settings. No new key. Local models use it too, since it is a bridge tool. The model list is a small constant with the date and the vendor page it came from. Gemini is left out: its image route in this API shape was reported broken.
- A chat on another machine is not offered it. Saved in the chat's folder through the path guard, under a new name when one is taken, never over a file. The bytes are checked with `imageFormatOf`. The result carries the file name, and the picture for engines that can see it.
- It asks as a write, because it costs money. The daily cap is checked first. Cost goes into `usage_event` (source `api`, `cost_estimated = 1`), or stays unknown and is shown as unknown.
- [ ] Tests: `saved inside the folder and never over a file`; `a name with .. or a stream is refused`; `edit of a file outside the folder is refused`; `over the daily cap nothing is sent`; `an answer that is not a picture is refused`; `the vendor's refusal reaches the model in plain words`; `the viewer serves a picture in the strict frame and refuses SVG`.

## Task 9: One-press install
**Files:** new `packages/core/src/engines/install-commands.ts`, `main/src/tool-install.ts`; split `openTerminalWith(line, env, deps)` out of `openLoginTerminal` in `main/src/accounts.ts`; `resolve-claude.ts` (`searchDirs` takes extra folders); `docs/RESEARCH.md` (decision row: Majarra may start the vendor's own installer after a press; it still never downloads a CLI itself, signs in or reads tokens); tests `install-commands.test.ts`, `main/test/tool-install.test.ts`.
**Produces:** `INSTALL_COMMANDS: Record<InstallToolId, { win32: string | null; update: string | null; needs: 'node' | 'winget' | null; page: string; checkedOn: string | null }>`

| Tool | Windows line | Where it was seen |
|---|---|---|
| claude | `irm https://claude.ai/install.ps1 \| iex` | Claude Code setup docs |
| codex | `npm install -g @openai/codex` | already the update line in `detect.ts` |
| copilot | `winget install GitHub.Copilot` | GitHub docs |
| cursor | `irm 'https://cursor.com/install?win32=true' \| iex` | Cursor docs |
| antigravity | `winget install Google.AntigravityCLI` | Flutter docs; Google's own page to be read |
| grok | `irm https://x.ai/cli/install.ps1 \| iex` | xAI's README; a second address exists |
| opencode, devin | none | page link only |

- These came from search results. The builder opens each vendor page, fixes the line and fills `checkedOn`. A row with `checkedOn: null` shows the page link and no button; a test holds that.
- The person sees the exact line, presses Install, and it runs in a visible terminal window that stays open. The request carries the tool id and the line that was shown; main starts it only when both match its own table. The renderer cannot choose a command.
- After install, main reads the user and machine `Path` from the registry again, because this process keeps the old one, and looks for the tool. Sign-in stays the existing button in the vendor's tool. Installing changes no terms row and enables nothing.
- Refused while a bot is running on that tool, and for a chat on another machine.
- [ ] Tests: `a line that differs from the table is refused`; `an unknown id is refused`; `an unchecked row has no button data`; `no line holds a double quote, percent, caret or ampersand that cmd would read`; `the new Path is found without a restart` (fake registry); `needs node is said before the press when node is missing`; `running bots block it`.

## Task 10: Handlers
**Files:** `apps/desktop/main/src/model-handlers.ts`, `handlers.ts` (`thread.send` with `research`); tests `model-handlers.test.ts`. The channels and shapes are in `packages/shared/src/model-tools.ts` since the contract commit. `research.pasteKey` reads the clipboard in main and clears it; the key never crosses to the window. `toolInstall.start` compares the line with main's own table.

No new event. The renderer reads `research.sources` again when a run's `result` event arrives.
- [ ] Every refusal in the shapes has a handler test.

# Part B: renderer (after the mount commit; paths are under `apps/desktop/renderer/src/`)
## Task 11: Settings and first run
**Files:** `engines/EngineConnect.tsx`, new `engines/ToolInstall.tsx`, new `settings/{ResearchKey,PictureMaker,ReadAloud}Section.tsx`, `onboarding/*`, `i18n/en.json`.
- Connections shows each AI tool with its state and one button: Install, Update or Sign in. Install opens a sheet with the exact line in a code box, the vendor page, and "Majarra runs this in a window you can see. You sign in inside the tool." First run uses the same component.
- Settings gets "Web research" (paste key, remove), "Making pictures" (key and model) and "Read aloud" (voice, speed, test).
- [ ] Tests: `the sheet shows the line it will send`; `a tool with no checked line shows only its page`; `after a problem "changed" the new line is shown and nothing runs`; `keyboard and focus return`. Look at both screens at 360 and 1280 px.

## Task 12: In the chat
**Files:** new `research/{SourceList,PictureResult}.tsx`, `research/plus.ts` (the entry), `research/ResearchChip.tsx`. The slots `cite`, `below` and `actions` come from the mount commit. The note on `chat/AttachedFiles.tsx` and the image in `fileview/FileViewer.tsx` go through their owners (packages 5 and 4).
- The + menu gains "Research with sources" for the next message only, shown as a chip that can be removed. With no key it opens the setting.
- A reply's `[n]` links to its source; the list under the reply shows title, site and time read. A number with no source is shown plainly as "No source for [7]". Links open outside the app the way links do today.
- An attached picture says "This model cannot see pictures" before sending when `engine.abilities` says `no`. Tool rows for the new tools need no change.
- A made picture shows in the reply and opens in the Files tab.
- [ ] Tests for each sentence above, and `a title with markup is shown as text`.

## Task 13: Read aloud
**Files:** new `voice/{readAloud,speakable}.ts`, `voice/ReadAloudButton.tsx`; tests in `apps/desktop/renderer/test/`.
- A button on each reply, using the system's own voices through `speechSynthesis` with `localService` only, so no text leaves the PC and no key or download is needed. A button and not a bot tool: a bot that can speak by itself could be made to by a page it reads.
- `speakable(markdown): string[]` leaves out code, tables and link addresses, and cuts at sentences under 200 characters, because Chromium stops long passages.
- One reply at a time. Escape (after an open menu, before what Escape does today), sending, holding the microphone, leaving the chat and a second press all stop it.
- [ ] Tests with a fake `speechSynthesis`: `online voices are not offered`; `code is not read`; `starting one stops the other`; `dictation stops it`; `no voices hides the button and Settings says why`.

## Checks before the last commit
`pnpm -r typecheck`, `pnpm lint`, vitest in the five packages, `pnpm smoke`, then a review of Tasks 1 to 5 by someone who did not write them, against the five cases above.

## What cannot be proved in this Linux container
| Claim | How it is proved |
|---|---|
| Junctions, short names, streams, device names, `taskkill` on a real tree, PowerShell and `npm.ps1` | `describe.runIf(process.platform === 'win32')` blocks in the same test files; the windows-latest job already runs every unit test. Tasks 1, 3 and 5 are not done until that job is green. |
| Real models use the tools well; picture bodies are accepted; a cut-off Write recovers | The owner's PC and keys: one script of six prompts on OpenAI, Anthropic, one OpenRouter model and one Ollama model. Recorded streams then go into the tests. |
| Claude Code and Codex accept pictures in this form | The owner's PC with both CLIs signed in; one picture each. |
| WSL, SSH and Docker stop what they started | The leash is proved here on plain `sh`; WSL on the owner's PC, SSH on the owner's server. |
| Installers, the new `Path`, Defender's reaction | A clean Windows user on the owner's PC, one tool at a time. |
| System voices sound right; the Brave key and picture prices are right | The owner's PC, ears and keys. CI has no voices. |

## Not in this plan
- Live voice conversation (row 26): it needs read aloud and dictation settled first, then its own plan.
- The person's own ACP agents and the ACP registry (row 54): needs its own terms screen. Installing here adds only tools Majarra already lists.
- File tools on an SSH or Docker machine: `Bash` there covers it.
