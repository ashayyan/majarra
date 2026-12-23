# Majarra: merged feature gaps and build packages (2026-12)

Merged from five comparison runs (OpenClaw and Hermes Agent, Grok Bot and Grok Build, OpenAI dots and ChatGPT desktop, T3 Code, dusk bot and Manus), checked against the code in `/home/user/majarra` on 2026-12-23.

## Read first: how far to trust this

- **The dusk bot and Manus run came back empty** (a placeholder with no features), and one other run was a no-op. Those columns were filled from the dusk bot repository (v0.2.49, docs and shared types skimmed), the note `docs/research/competitors/dusk.md`, and one web search for Manus. Treat Manus as the thinnest column.
- **"Mouse / Open Mouse AI" is most likely OpenMausBot** (`github.com/milind-soni/OpenMausBot`), the project dusk bot was forked from. `docs/research/competitors/openclaw.md` guessed OpenClaw. OpenMausBot was read from its README only; `docs.openmausbot.com` does not resolve here. "OpenBot" is read as OpenClaw. If the owner meant Meta Muse, `muse.md` covers it.
- Grok and OpenAI rows rest mostly on search summaries: their official sites are blocked in this session. T3 Code, OpenClaw and Hermes rows come from their public docs.
- "Has now" was checked by reading code. God mode's judge was also run directly on sample commands. The app itself was not run. The tree had about 500 uncommitted changes from the redesign.

**Corrections to the input comparisons**

| Claim in the input | What the code says |
|---|---|
| T3 "per-turn checkpoints and diffs": missing | Partly there. `packages/core/src/coding/worktree-manager.ts` snapshots before and after each turn, and `worktree.diff` takes a `runId`. Only **restore** is missing, and it works only in chats with a git copy. |
| God mode, orchestration, goals: "have" | They exist, but do not yet do what the owner asked. See rows 1 and 2. |
| Chat search: "missing" | The index exists (`message_fts` in `memory/session-search.ts`) but only bots can use it. It needs a person-facing query that is not limited to one bot. |
| Webhook triggers: "have" (OpenAI run) | Partly. The receiver needs a hand-edited `inbound.json`; there is no settings screen. |

**Confirmed missing** (searched, nothing found): thread rename, archive, delete, pin, search and export channels; mermaid, math, code highlighting; copy on replies; xlsx; text to speech; image generation; image input to models; plan mode; side chat; task board; saved dashboards; page annotation; context meter; heartbeat; full backup.

## 1. Merged gaps, ranked by value to a non-developer who wants jobs finished

Products: **OC** OpenClaw, **HM** Hermes, **GB** Grok Bot, **GD** Grok Build, **AI** OpenAI dots and ChatGPT, **T3** T3 Code, **DK** dusk bot, **MB** OpenMausBot, **MN** Manus.
Size: **S** under a day of agent work, **M** one to three days, **L** more. Paths: `core` = `packages/core/src`, `shared` = `packages/shared/src`, `main` = `apps/desktop/main/src`, `ui` = `apps/desktop/renderer/src`, `server` = `apps/server/src`.

| # | Feature | Has it | Majarra now | What is left | Size | Where |
|---|---|---|---|---|---|---|
| 1 | God mode that finishes A to Z | GB, GD, AI, OC, HM, T3, DK | `core/policy/god-mode.ts`, `ui/godmode/`, `core/jobs/job-runner.ts` | It still stops. (a) `rm -rf dist`, `git clean`, `sudo apt-get install` and `systemctl restart` all ask, and an unanswered ask is **denied after 5 minutes**. (b) Turned on for one chat, it does not cover that chat's helper or team chats. (c) Goal jobs may still ask clarifying and decision questions. (d) 4 hours at most, lost on restart. (e) No notion of "this server". | L | here |
| 2 | Orchestra: any number of roles, each with its own model | HM, GD, AI, T3, DK | `core/team/model-teams.ts`, `pipeline.ts`, `shared/model-team.ts`, `ui/teams/` | 2 to 5 roles only, strictly in a line, all as one bot. No sidekick called on demand, parallel roles, fallback model per role, or drag to arrange. No role kind for executor or sidekick. | L | here |
| 3 | Bots on API or local models can work with files and commands | OC, HM, T3, DK | `core/engines/api/api-engine.ts` ("no shell and no file tool") | Read, write, edit, list, search and run tools in the chat's folder, through the approval policy. Without this an API-key model cannot be a builder. | M | here |
| 4 | Saved, live dashboards | OC, GB, AI, DK, MN | `ui/viz/Dashboard.tsx` (inside one reply) | Keep, name, list; drag and resize tiles; tabs; edit a tile; refresh by button or routine; bot tool to update one by name | L | here |
| 5 | Spreadsheets (xlsx) in the app | HM, GB, AI, MN | `ui/fileview/CsvGrid.tsx` (first 300 rows of CSV or TSV) | Read and write xlsx, several sheets, formulas, drag rows and columns, fill, undo, all rows; a bot tool to make and edit sheets | L | here |
| 6 | Diagrams you can move | GB, AI, OC, T3 (none is confirmed as draggable) | None | A diagram block of nodes and links: drag, connect, rename, zoom, auto layout, save, export; import simple Mermaid flowcharts | M | here |
| 7 | Models that can see pictures | HM, AI, T3, OC, DK | `core/attachments/attachment-store.ts` tells the bot it cannot see the image; `api-engine.ts` drops pictures | Pass image bytes to engines that take them; same for screenshots from browser and PC control | M | here |
| 8 | Web search and deep research for every model | OC, HM, MN | Only through CLI engines' own search | A search tool for API and local models (own browser, or a search API with the person's key) and a research run with cited sources | M | here (a search key is the person's) |
| 9 | Manage chats: rename, pin, archive, delete, search all text | OC, HM, GD, AI, T3, DK, MB | `ui/ThreadList.tsx`, `ui/palette/`; no channels for any of it | Channels, store and menus; full-text search in the palette with jump to message; undo for delete | M | here |
| 10 | Copy, code colours, math | OC, HM, T3, GD | None in `ui/messages/` | Copy reply, code and table; highlighting; math | S | here |
| 11 | Secrets handed over without the model seeing them | OC, T3, GB, DK | `core/secrets/`, `core/browser/field-guard.ts` | In-chat masked card (P12-L6); spot a pasted key and move it to the vault | M | here |
| 12 | 1Password sign-in fills | GB, AI, OC, T3, DK | None; password managers are closed to bots | Fill through the vendor's own supported integration | M | needs owner (vendor account, terms) |
| 13 | Approve and steer from the phone | HM, OC, AI, GD, T3, DK, MB | `server/phone-page.ts` (read and send), `core/notify/phone-answers.ts` (one button) | Approve or deny, answer questions, see running jobs, stop, start a job | L | here (own server) |
| 14 | Server bots that can act | OC, HM, DK, MB, AI | `server/runtime.ts`: server Claude bots get Read, Glob, Grep only | Edit and run with phone approvals or server God mode; goal jobs and teams on the server | L | here |
| 15 | Hand a running job to your server and back | GD, AI, T3 | `ui/connections/OwnServerSection.tsx` pushes routines only | Move chat, files and plan; return the result | L | here |
| 16 | Plan first, approve, then do | GD, AI, T3 | Goal plan shown in `ui/jobs/JobPanel.tsx`, no gate | Plan button in the composer; read-only turn; editable plan card; Approve starts work | M | here |
| 17 | Task board with drag and drop | OC, HM (T3 has thread groups) | `ui/jobs/JobPanel.tsx` shows one job | Board of tasks by state; drag to a bot or column to start, retry or review | M | here |
| 18 | Today: what got done, what needs you | GD, DK, AI | `ui/galaxy/`, `ui/brief/`, `ui/logbook/` | One list of results, failures and things only the person can unblock, across bots | S | here |
| 19 | Carry on when a plan limit resets | OC, T3 | Reset times are stored in `core/engines/plan-headroom.ts` | "Continue at 14:00" on an ordinary chat and on jobs; survives restart | S | here |
| 20 | Event triggers set up in the app | OC, HM, GB, DK, MB, MN, T3 | `core/routines/event-receiver.ts`, `main/wait-sources.ts`; hand-edited `inbound.json`, this PC only | Settings screen: address, token, filters, delivery log; several triggers per routine; poll connected mail | M | here (public address needs cloud, or own server) |
| 21 | Side question while work goes on | OC, GD, AI, T3 | None in `ui/chat/slash.ts` | Side panel seeded from the chat, kept out of its history, "Add to chat" | M | here |
| 22 | Thinking level and speed per chat | AI, T3, OC | `ENGINE_EFFORT` in `shared/model-team.ts`, teams only | Effort picker in the composer and bot editor; fast tier where the engine has one | S | here |
| 23 | Model and engine switch in an open chat | T3, DK, MB | `thread.setModel`, `ui/chat/ChatPicks.tsx` (mostly Claude) | Any connected engine, with a short history handover; favourites | M | here |
| 24 | Image generation | HM, GB, AI, OC | None | Tool using the person's own API key; show, save, edit | M | here |
| 25 | Read replies aloud | OC, HM, GB, T3, DK, MB | None | Play button using the system voices; optional voice key | S | here |
| 26 | Live voice talk | OC, HM, AI, GB, DK, MB | `ui/voice/MicButton.tsx` (dictation) | Two-way talk loop on local speech; realtime APIs with the person's key | L | here |
| 27 | Table tools: filter, edit, export, ask about a selection | OC, AI, T3 | `ui/viz/DataTable.tsx` (sort) | Filter, copy, CSV and xlsx export, full view, "Ask about these cells" | S | here |
| 28 | Forms and buttons in replies | OC, DK, GB | `ui/chat/ReplyChips.tsx`, `clarify.ts` | Small form block and action buttons that send a message or start a routine, behind approvals | M | here |
| 29 | Library of everything bots made | GB, HM, DK | `ui/documents/DocumentsScreen.tsx` (docx, pptx, PDF) | Add sheets, dashboards, diagrams, images, pages, links; search; by bot | M | here |
| 30 | Better documents | HM, GB, AI, MN | `core/documents/write.ts` | Tables, images and themes; PDF in any script; page preview beside chat; edit a named deck (GU-7) | M | here |
| 31 | Context meter and Compact | GD, HM, AI, T3, OC | `core/context/context-budgeter.ts` (internal) | How full, what is loaded, Compact button (GU-13) | M | here |
| 32 | Ask several models at once and compare | T3, HM | None | Pick 2 to 4 models, one chat and copy each, compare, keep one; optional merge by a further model | M | here |
| 33 | Live helpers panel: watch, steer, stop | OC, HM, GD, T3 | `core/team/delegate.ts`, `ui/chat/HelperLimits.tsx` | Panel per running helper; steer or stop one; model per helper | M | here |
| 34 | Automatic model choice | AI, GB, DK, MB | `core/engines/light-router.ts` (short turns, API only) | Rules by kind of work across connected engines; show why | M | here |
| 35 | Restore files to before a reply | OC, HM, GD, T3 | Snapshots in `core/coding/worktree-manager.ts` | "Undo this reply's changes"; also for ordinary folders | M | here |
| 36 | Retry, versions, fork from a reply | OC, T3, GD | Edit-and-fork in `ui/chat/ChatView.tsx` | Retry, earlier versions, "Fork from here" | S | here |
| 37 | Comment on a line or part and send it to the bot | T3, AI, GD | `ui/code/CodePanel.tsx` views only | Comments on diff lines, find in diff, stage or revert a file or hunk; quote any part of a reply | M | here |
| 38 | Point at a page part and say what to change | T3, OC, GD, AI | `ui/browser/BrowserPanel.tsx` | Pick or box an element, note, send with a picture; preview of a local site; screen sizes | M | here |
| 39 | Code review and pull requests | T3, AI, GD, OC | Opens a PR (`core/coding/github-remote.ts`) | Review this change; PR list, checks, comments, merge with a yes; AI commit and PR text; watch a PR and fix failures | L | here (GitHub sign-in exists) |
| 40 | Terminals | T3, OC, GD | `ui/code/TerminalPanel.tsx`, only in chats with a git copy | Any chat or machine, tabs, search, add output to chat, restore after restart | M | here |
| 41 | One-press project actions | T3 | None | Setup, run, test and clean per project; preview address; run on copy creation | M | here |
| 42 | Projects and folder tree | T3, HM | A folder per git copy; single files open | Project with one or more folders, chats grouped under it, file tree | M | here |
| 43 | Split view, tabs, pop-out chats | OC, T3 | One main view in `ui/App.tsx` | Two panes, pop-out window, saved layout | L | here |
| 44 | Export or share a chat as a file | AI, OC, T3 | Audit export only | Markdown and PDF export; copy link inside the app | S | here |
| 45 | Encrypted backup and restore | DK | Bot packs only | One file with chats, bots, memory, dashboards; never sign-ins | M | here |
| 46 | Import chats and projects from other tools | T3, AI, DK, MB | Skills (`ui/skills/ClaudeImport.tsx`), memory | Conversations, MCP servers, project folders | M | here |
| 47 | Room chooses the right bot | DK, MB | `core/rooms/`, room owner (`RoomOwner.tsx`) | Light model picks when nobody is named; the owner is the fallback | S | here |
| 48 | Heartbeat and standing instructions | OC, GB, DK, AI | `core/foresight/offers.ts`, `core/followups/` (fixed rules) | Per-bot instructions (GU-8); optional check-in, off by default, cost shown; goals the bot looks out for | M | here |
| 49 | Say yes in chat; bot can propose changes to its own setup | GB, DK | Cards only; `core/learning/` proposes memory and skills | GU-4; rename itself; proposals for tone, model and rules, always with a yes | S | here |
| 50 | Better rules: never, and approve low-risk steps | OC, AI, GD | `shared/yes-rules.ts`, `core/policy/auto-review.ts` (can only add an ask) | "Never" rule; opt-in review that may allow low-risk steps; sandbox level choice | M | here |
| 51 | Composer comforts | T3, HM, OC, AI | `ui/chat/ChatView.tsx` | @file, @chat, @model; edit queued message; large paste to file; history recall; saved prompts; files on question answers | M | here |
| 52 | Remap keys, live command output, tool detail setting | T3, HM, AI, OC | `ui/keymap/`, `ui/chat/ToolRow.tsx` | Editable keys, streamed output, quiet or full detail | M | here |
| 53 | Install and update the AI tools for me | T3, DK, HM | `ui/engines/EngineConnect.tsx` (copy a command) | Run the vendor's own installer with a yes; update; sign-in stays in the vendor's tool | M | here |
| 54 | Own ACP agents and the registry | T3, DK, MB, HM | `core/engines/acp/agents.ts` (fixed list) | Browse the registry, add a command; terms label on each; off by default | M | here |
| 55 | API plugins and network rules in Settings | GB, OC, HM, DK | JSON files dropped in a folder (`main/api-plugins.ts`, `network-rules.ts`) | Screens for both (GU-11) | S | here |
| 56 | Hooks, plugin bundles | OC, HM, AI, GD | Internal hook only | Person-made hooks with a confirmation; a bundle of tools, skills and prompts | M | here |
| 57 | Use Majarra from other tools: MCP server, command line | OC, HM, T3, DK, MB, GD | None public | Local MCP server and CLI: list, send, wait, stop; never approve, delete or read secrets | M | here |
| 58 | MCP Apps, live data in widgets | OC, T3 | `ui/viz/HtmlVisual.tsx` (sealed, no network) | Show MCP Apps in the same sandbox; a small declared bridge for actions | M | here |
| 59 | Meeting capture | OC, AI, GB, MN | `core/meetings/` (from notes) | Record this PC's sound with consent, local transcript, questions during the call | L | here |
| 60 | Dictation words, cleanup, dictate anywhere; window snapshot | AI, T3, GB | `core/voice/`, `main/ask-bar.ts` | Word list, cleanup, paste into any app; picture of the front window into the draft | M | here |
| 61 | More sources: Teams, WhatsApp, Discord, email, Outlook | OC, HM, GB, AI | `core/telegram/`, `core/slack/` | Discord and mail-in with the person's own token are "here"; Microsoft and WhatsApp need registered apps | M each | mixed: Teams, Outlook and WhatsApp need owner |
| 62 | Memory graph; knowledge folder | HM, OC | `core/memory/`, `ui/memory/MemoryPanel.tsx` (list) | Index a folder for recall; graph view | M | here |
| 63 | Screens for bots: own virtual desktop, background control | HM, DK, MB, AI, GD | `core/pc/` (front app only), bot browser | Linux desktop in the person's Docker with live view and take over; background UI Automation | L | here (Docker on the person's machine) |
| 64 | Device streaming (phone emulators) | T3 | None | Android emulator beside a chat; iOS needs a Mac | L | here, low value |
| 65 | Skill files and skill catalogue | GB, OC, HM | `core/skills/` | Attach and edit extra files; browse public skills, read before install | M | here (publishing needs owner) |
| 66 | Small touches: reactions, link chips, floating browser view, What's new, About for support, diagnostics file | GD, T3, GB, AI, DK | None (GU-9, 10, 12, 13) | As listed | M | here |
| 67 | Screen-share mask, themes, managed policy, Windows-server bots over SSH | T3 | None; SSH bots are Linux only (`docs/MACHINES.md`) | Mask toggle S; Windows servers M; skip light themes (dark-only decision) | M | here |
| 68 | Hosted cloud computer; jobs run with the PC off and no own server | GB, AI, HM, DK, MB, MN, GD | `server/` self-hosted | The cloud tier (P10, P12-C1) | L | needs cloud |
| 69 | Publish apps and pages to a link | GB, AI, DK, MN, OC | Goal jobs can deploy through the person's connected host | One-press publish to the person's own Vercel or Cloudflare is "here" (M); Majarra-hosted links are not | M or L | here or needs cloud |
| 70 | Share live chats, accounts, sync, team roles, SSO | OC, GB, AI, T3, DK | Single person | Multi-user product | L | needs cloud |
| 71 | iPhone and Android apps, push, watch, car | HM, OC, GB, AI, T3, DK | `server/phone-page.ts`, ntfy | Store apps (installable web page first, in row 13) | L | needs owner |
| 72 | Payments: card, wallet, batch | GB, AI | `core/policy/god-mode.ts` has a cap but no payment provider, so every purchase is refused | P11-B4, P12-L7, L8 | L | needs owner |
| 73 | Phone calls, SMS, bot email address, X tagging | GB, OC, MN | Spikes in `docs/trials/` | Provider accounts and numbers | L | needs owner |
| 74 | Marketplaces, one-press Google and Slack sign-in, referral | GB, OC, HM, DK, MB | Own client setup per person | Registered and reviewed apps; a store | L | needs owner |
| 75 | Signed Windows and Mac builds, Linux release | HM, OC, T3, DK, MB | CI builds (`.github/workflows/release.yml`) | Certificates and accounts | M | needs owner |

The owner's example line-up needs care. As coded, Antigravity accepts only `gemini-*` model names, so a Google model with another name is refused in a team until its terms row is re-checked. Devin works through its API; the Devin CLI over ACP is still off because its terms are unchecked (`core/engines/acp/agents.ts`). Any other connected engine can already be a role.

## 2. Build packages ("here" items)

**One step first (S):** a single commit adds every new IPC channel, reserves store migrations (v59 onward, one per package), and leaves named mount slots in `ChatView.tsx` and `App.tsx`. All packages otherwise collide in `shared/channels.ts`, `shared/ipc.ts`, `main/preload-api.ts`, `main/handlers.ts`, `main/main.ts`, `ui/bridge.ts`, `ui/mockBridge.ts`, `e2e/bridge-contract.ts`, `core/store/migrations.ts` and the string files. After that, only package 5 edits `ChatView.tsx` and `ThreadList.tsx`; others fill their slot. Start after the redesign is committed.

### Package 1. God mode, A to Z (rows 1, 11, 50)
- **Files:** `core/policy/`, `core/jobs/`, `core/secrets/`, `shared/god-mode.ts`, `ui/godmode/`, `ui/approval/`
- **Result:** the person picks This PC or a connected server and a length of time, then leaves. The job finishes or parks only what truly needs them, does everything else, and leaves one report of what was done, chosen and left.
- **How:** cover helper and team chats of the same job; deletes inside the job's own folder go ahead after a snapshot; on a server the person names, allow package installs, service restarts and `sudo`; no clarifying questions (the bot picks its recommendation and writes it down); park sign-ins and captchas instead of stopping; save the session so a crash does not end it, and require a fresh confirmation after a restart the person did not expect.
- **Keep:** the typed phrase, the kill switch, the cap, the log, and all existing floors (security software, password managers, banking apps, vendor token files, card numbers, trades). Engines whose terms do not allow unattended use keep the 4-hour limit and cannot start from a routine.
- **Proof:** unit table of commands on PC and server, in and out of the folder; a fake-engine goal job with helpers that reaches done with zero approval cards; a test that every floor still refuses; one real run of "build an app that shows where I am in the sky" on Windows and one in a Linux container.

### Package 2. Orchestra (rows 2, 32, 33, 34, 47)
- **Files:** `core/team/`, `core/engines/light-router.ts`, `core/rooms/`, `shared/model-team.ts`, `shared/pipeline.ts`, `ui/teams/`, `ui/pipeline/`
- **Result:** add any number of roles (suggest a limit of 12), name them, give each a model, thinking level, cap and backup, and drag them into order or side by side. A sidekick can be called by any role. "Use this team" works in a chat and in God mode.
- **Proof:** unit tests for parallel branches, fallback, caps and sidekick calls; old teams and packs still load; Playwright builds a five-role team, runs it on fake engines, and checks the engine and model each role really used.

### Package 3. Boards: dashboards, diagrams, widgets (rows 4, 6, 27, 28, 58)
- **Files:** `ui/viz/`, new `ui/boards/`, new `core/boards/`, new `shared/board.ts`, `core/orchestrator/visuals-note.ts`
- **Result:** press Keep on any chart, table or diagram; drag, resize, edit and refresh it on a saved board. Diagrams have boxes you move and connect. Bots update a board by name.
- **Proof:** Playwright drags and resizes a tile, moves and links a node, restarts, and finds both unchanged; keyboard does the same; a routine refresh changes the data but not the layout; no network from the sandbox.

### Package 4. Sheets, documents, library (rows 5, 29, 30, 42)
- **Files:** `core/documents/`, new `core/sheets/`, `ui/fileview/`, new `ui/sheets/`, `ui/documents/`, `shared/documents.ts`, `shared/composer.ts`
- **Result:** open an Excel file, edit cells and formulas, drag columns, save it back; bots make real .xlsx files; one searchable library; a folder tree.
- **Note:** `core/documents/zip.ts` can carry xlsx. Unsupported parts (macros, pivots) must be kept or refused, never dropped silently. Check any library's licence first.
- **Proof:** round-trip tests on files saved by Excel and LibreOffice; formula tests; 50,000 rows stay smooth; a test that a file with unsupported parts is not damaged.

### Package 5. Chat essentials (rows 9, 10, 16, 21, 22, 23, 31, 36, 44, 51, 52)
- **Files:** `ui/chat/`, `ui/messages/`, `ui/ThreadList.tsx`, `ui/palette/`, `ui/keymap/`, `core/store/threads.ts`, `core/memory/session-search.ts`, `core/context/`, `shared/thread.ts`
- **Result:** find, rename, pin and delete chats; copy anything; plan first; ask on the side; pick model and thinking level; see how full the chat is.
- **Proof:** Playwright for each; delete removes files and search entries; plan mode with a fake engine proves no write tool ran before Approve. Split into 5a (chat list, copy, search, effort) and 5b (plan, side chat, context) if it runs long.

### Package 6. What models can do (rows 3, 7, 8, 24, 25, 26, 53, 54)
- **Files:** `core/engines/`, new `core/workspace-tools/`, new `core/research/`, `core/attachments/`, `core/voice/`, `ui/engines/`, `ui/voice/`, `ui/onboarding/`
- **Result:** any connected model can build files, see pictures, search the web with sources, make images and be heard. AI tools install with one press.
- **Order:** row 3 first, because packages 1 and 2 need it for API models; live talk last.
- **Proof:** contract tests per engine with recorded streams; path-escape tests for file tools; an API-model bot builds and runs a small page; a question about an attached picture gets the right answer.

### Package 7. Work and automations (rows 17, 18, 19, 20, 48, 49, 55, 56)
- **Files:** `core/routines/`, `core/foresight/`, `core/followups/`, new `core/tasks/`, `core/plugins/`, `ui/routines/`, `ui/jobs/`, new `ui/tasks/`, `ui/brief/`, `ui/offers/`, `main/wait-sources.ts`
- **Result:** a board where dragging a task to a bot starts it; a Today list; jobs that continue when a limit resets; triggers set up in Settings with no file editing.
- **Proof:** clock tests for resume after a restart; signed webhook accepted, bad signature refused; Playwright drags a task and sees the run.

### Package 8. Code workspace, T3 parity (rows 35, 37, 38, 39, 40, 41, 46, 57)
- **Files:** `core/coding/`, `core/browser/`, `ui/code/`, `ui/browser/`, `shared/worktree.ts`, `shared/terminal.ts`, `main/worktrees.ts`, `main/terminals.ts`, new `main/mcp-server.ts`
- **Result:** undo a reply's changes, comment on lines, point at the page, run the project with one press, review and merge PRs, and use Majarra from other tools.
- **Proof:** restore on a scratch repository including untracked files, without touching the person's own edits; Playwright picks an element and finds it in the draft; merge and push never run without a yes.

### Package 9. Your server and phone (rows 13, 14, 15, 45)
- **Files:** `apps/server/`, `core/machines/`, `core/own-server/`, `core/notify/`, `ui/connections/`, `ui/settings/MachinesSection.tsx`, `shared/own-server.ts`
- **Result:** close the laptop, the job goes on; the phone shows it, approves and stops it; one encrypted backup file.
- **Depends on:** package 1 (server scope). **Proof:** a job moved to a container finishes after the desktop quits and returns its files; signed-request, replay and unpair tests; phone page tested at 390 px.

**Order:** the contract commit; then 5, 6 (row 3 first), 3 and 4 side by side; then 1 and 2; then 7, 8, 9. If only one thing can be ready by morning: row 3 and package 1.
**Later, no package yet:** rows 43, 59, 60, 62, 63, 64, 65, 66, 67, the "here" parts of 61 and 69.

## 3. Refuse

| Feature | Why |
|---|---|
| Reading, copying or pooling vendor sign-in tokens; showing plan limits through private vendor endpoints (dusk's Antigravity limits are reported to work that way) | Breaks vendor terms and Majarra's own rule (`acp/agents.ts`, AC5). Start the vendor's tool and let it sign in. |
| Unattended runs (routines, overnight God mode) on Codex, Copilot, OpenCode, Devin, Antigravity, Grok Build or Cursor plans | `allowUnattended` is false for each: Google forbids it, the others are unconfirmed. Use Claude Code or an API key. Change only with a terms row. |
| Moving a subscription sign-in to a hosted server | OpenAI allows ChatGPT sign-in in local apps only (`docs/RESEARCH.md` 1.2). |
| Solving captchas, hiding automation, getting round site blocks | Breaks site terms. The person passes them. |
| Importing cookies from the person's Chrome | Takes live sessions for every site. Sign in once in the bot's browser. |
| Bots typing passwords or card numbers; storing raw cards | A leak cannot be undone. Vault, vendor fills and tokenised cards only. |
| Turning off security software; banking apps; trades, crypto and bets, even in God mode | Loss is large and final. God mode keeps these floors. |
| Full access as the silent default (dusk) | The person should choose it, with the warning. |
| Scripted swarms of hundreds of agents | Burns plan limits. Capped helpers do the job. |
| Constant screen journal; camera and location from devices | Records other people and private data all day, for little gain. |
| Hidden background model calls, streaks, telemetry on by default | Against the no-hidden-spend promise. Show cost, or leave it off. |
| Copying code from dusk bot (PolyForm Noncommercial) or nanoMuse (GPL-3.0) | Licences do not allow it in this product. Ideas only. OpenMausBot is Apache 2.0 except `enterprise/`; keep its notices if any code is used. |
| Resold AI credits | Clashes with bring-your-own-plan, and the terms rows do not cover it. |
