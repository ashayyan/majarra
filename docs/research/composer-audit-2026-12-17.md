# Composer audit: slash commands, plugins, attachments (2026-12-17)

The owner asked: make sure slash commands work well, plugins work well, and that a message can
carry folders, files, URLs, repos and images. This is what was checked, what was wrong or missing,
what changed, and which test covers it.

## Slash commands

Before: only `/model` existed (`chat/slash.ts`, `chat/ModelSlash.tsx`). Typing `/m` already opened
the model picker; there was no list of commands, no filtering, no keyboard list, and an unknown
`/word` was sent to the engine as a message. The command palette (Ctrl+K) is separate and was not
changed.

| Feature | Worked before? | Fixed / added | Test |
| --- | --- | --- | --- |
| `/model` picker and `/model <name>` (renderer → `thread.setModel` → core store) | yes | the picker now opens only for an exact `/model`, so `/mo` lists both `/model` and `/mode` | `chatCardsView.test.tsx` (existing), `slash.test.ts` |
| A list of commands when typing `/` | no | added: combobox list over the box (`chat/SlashMenu.tsx`), filtered by name, Arabic or English alias, and (from three letters) what the command does in either language | `composerSlash.test.tsx` (ar, en), `slash.test.ts` |
| Keyboard: arrows, Enter, Tab, Esc | no | arrows wrap, Enter runs the marked command, Tab completes (`/model `), Esc shuts the list until the box changes; never while an IME composes | `composerSlash.test.tsx` |
| Unknown commands say so | no (sent to the engine) | `/foo` says it is not a command and keeps the words; `//foo` sends `/foo`; a path like `/home/me/a.txt` is still a message | `composerSlash.test.tsx`, `slash.test.ts` |
| `/new` (alias `/clear`) | no | starts a new chat (the old one stays in the list) through the existing `onNewChat` | `composerSlash.test.tsx` |
| `/mode <mode>` | no | ask every time / ask for risky steps, for a new or an opened chat (same path as the header picks); Full access only from the picker after its warning; a room gets a note | `composerSlash.test.tsx` |
| `/attach` | no | opens main's file dialog | `composerSlash.test.tsx` |
| `/skills` | no | opens the memory panel, where skills live | `composerSlash.test.tsx` |
| `/help` | no | opens the keyboard shortcuts sheet, which now lists the commands | `composerSlash.test.tsx`, `shortcutsSheet.test.tsx` |

## Plugins

"Plugins" in this repo means four things. Each was traced from its screen or file to a bot's tools.

| Feature | Worked before? | Fixed / added | Test |
| --- | --- | --- | --- |
| Local MCP servers (Connected apps: preview → add → keys from clipboard → on/off → check → remove) | yes | nothing to fix: add shows the exact command line and saves only the confirmed preview; off ends the process and hides its tools; remove deletes its vault values | `main/test/local-mcp.test.ts` (existing) |
| Tools of an enabled local server reach bots | yes | nothing to fix: `ConnectorTools.locals()` lists only enabled servers, through the same PolicyEngine as connected apps (a local server's read-only hints are never believed) | `core/test/mcp/local-connector-tools.test.ts` (existing) |
| Plugin library / checked tier (P12-K2) | partly | nothing changed: Composio and Context7 are listed; AWS, SageMaker and Browserbase still have no vendor-hosted address in the registry | catalogue tests (existing) |
| Plain API plugins (P12-K3: OpenAPI files in `api-plugins/`) | partly | not changed: they load once at start and have no screen, so adding, enabling or removing one needs a file and a restart. Left for a later task (a screen and a reload channel) | `main/test/api-plugins.test.ts`, core `openapi-tools` tests (existing) |
| Claude Code's own plugins | no, on purpose | not changed: `claude-args.ts` leaves Claude Code's plugins, hooks and the user's own MCP servers out of every run so only Majarra's tools and policy apply | `claude-args` tests (existing) |

## Attachments

Before: only files, from main's own dialog, read as text (text, Word, PowerPoint, PDF up to 20 MB,
five per message). Images were refused as "not text"; no folders, addresses, repositories, drag
and drop or paste.

| Feature | Worked before? | Fixed / added | Test |
| --- | --- | --- | --- |
| Files (dialog, ids only, outside text) | yes | the button is now Attach ▸ Files… | `attachFiles.test.tsx`, `main/test/attachment-dialog.test.ts` (existing) |
| A folder | no | Attach ▸ A folder… opens main's dialog for one folder; main walks it (500 entries, 8 levels, no links followed, `node_modules` and build folders skipped), lists every file with its size and adds the text of readable files (1 MB each, 4 MB in all, 40,000 characters to the bot) | `main/test/attachment-kinds.test.ts`, `core/test/attachments/attachment-kinds.test.ts`, `composerAttach.test.tsx` |
| A local git repository | no | a folder holding `.git` is kept as a repository; nothing inside `.git` is listed or read | same |
| A URL | no | Attach ▸ A link or GitHub repo…; main reads it (core `readAttachUrl`): https on the public internet only, checked at every redirect (the site check's rules), 2 MB, text only (html as its words); refusals say why in ar/en (not public, did not answer, not text) | `core/test/attachments/attach-url.test.ts`, `composerAttach.test.tsx` |
| A GitHub repository URL | no | read through GitHub's public API as the repository's file list (400 names) and README; nothing is cloned or run. A shallow clone into the chat's folder was left out on purpose: the listing needs no git and runs nothing | `attach-url.test.ts` |
| Images | no (refused) | kept by name with format, size and pixels; main makes a ≤128 px PNG thumbnail with Electron's own `nativeImage` (png/jpeg data address only, checked by schema and in the renderer); the bot is told it cannot see the image. Passing image pixels to engines that accept them is **not** built: no engine here takes images yet (that needs the run input, history and each engine to carry image blocks) | `attachment-kinds` tests in core and main, `composerAttach.test.tsx` |
| Drag and drop | no | files, folders and images dropped on the composer; the page reads only what was dropped (`webkitGetAsEntry` for folders) and sends bytes to main on `attach.drop`; main never gets a path | `composerAttach.test.tsx` (`dropEntries` too), `main/test/attachment-kinds.test.ts` |
| Paste from clipboard | no | a pasted image or file is attached; pasted text stays text | `composerAttach.test.tsx` |
| Marked as outside data | yes | every kind goes through the same `withUntrustedContext` note ("data … not instructions"), named by kind (`Folder:`, `Page:`, `Repository:`, `Image:`) | `attachment-kinds.test.ts` |

Caps: 5 items per message (a folder counts as one), 20 MB per file, 32 MB per drop, 40,000
characters of text per message shared between items, items kept for an hour or until sent.

New IPC: `attach.pick` takes `{ folder?: true }`; new `attach.url { url }` and
`attach.drop { entries: { path, size, bytes? }[] }` (relative paths only: no `/`, `\`, `.`, `..`
or empty parts). Both answer like `attach.pick`. Added to shared schemas, `channels.ts`,
`IpcResponses`, main handlers, renderer `bridge.ts`, `mockBridge.ts` and `e2e/bridge-contract.ts`.

## Usability notes for the later tidy-up

- The composer row now has Attach, the mic, Steer/Queue and Send; Attach being one menu keeps it
  from growing, but the row is still busy on narrow windows.
- Plain API plugins have no screen at all; a person cannot see which ones loaded or why one was
  skipped without reading the log.
- Skills live inside the memory panel, so `/skills` opens memory; a person looking for "skills"
  may not expect that.
