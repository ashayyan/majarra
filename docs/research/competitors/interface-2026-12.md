# Interface note for the Majarra redesign, December 2026

For the designer rebuilding Majarra: dark theme only, English only, desktop first, minimum width 360px.

## How to read this note

**Products covered:** Grok Bot, Grok Build Desktop (the renamed Cursor desktop app), Claude Code desktop, Claude Cowork (now merged into Claude), the Codex app, T3 Code, Cursor (Agents Window) and Manus.
Grok Build and Cursor are the same product line, before and after the 30 November 2026 rename [GB1]. Where both do something, count it once.

**How good the evidence is:**

| Level | Products | What it means |
|---|---|---|
| Strong | T3 Code | Source code and user docs read at commit 322e1412 (2026-12-23). The app was not run. |
| Good | Claude Code, Cowork | Official docs and changelogs, up to 2026-12-22. No official sizes, colours or timings exist. |
| Weak | Grok Bot, Grok Build, Codex, Cursor, Manus | Mostly search summaries of official pages, forums and reviews. Their sites did not open from the research session. Codex GitHub issues are the exception. |

The research records no screenshots or hands-on use, so nothing here describes appearance first-hand.

**Not covered:** OpenClaw and Hermes Agent are on the owner's study list, but one of the three research results came back empty and neither appears in the other two. Older notes exist in `docs/research/competitors/openclaw.md` and `hermes.md`; they were not used here.

**Citations:** a tag with a number, such as [T4], points to one page in section 7. The research listed sources per product, not per fact, so numbered tags were matched by page topic; check the page before quoting it. A tag without a number, such as [CX], means the research credited that product's source list but did not say which page. Lines marked **For Majarra** are recommendations, not findings.

---

## 1. What the leaders do the same

"Everyone" is used only where all eight products are reported to do it.

| # | Pattern people now expect | Who does it | Notes |
|---|---|---|---|
| 1 | **List on the left, chat in the middle, work on the right.** | Everyone [G] [GB] [C1] [W] [CX] [T] [CU] [M10] | The right side usually opens on demand. |
| 2 | **One right-hand area for several kinds of work** (changes, files, browser, terminal). | Grok Build, Claude Code, Cowork, T3 Code, Cursor. Codex has a right review panel; its other tools are placed less clearly. | Grok Bot's right side shows only the computer [G7]. |
| 3 | **One message box that holds everything.** `@` for people or files, `/` for commands or skills, and a button for attachments or more options. | `@`: Grok Bot, Grok Build, Claude Code, Codex, T3 Code. `/`: Grok Bot, Claude Code, Codex, T3 Code, Cursor, Manus. `+`: Claude Code, Cowork, Codex, Manus | T3 Code uses an attach button. |
| 4 | **You can type while it works.** The message either steers the current run or waits its turn. | Grok Bot, Grok Build, Claude Code, Codex, T3 Code, Cursor. Manus queues. Cowork lets you redirect. | Codex and T3 Code let you choose the default [CX] [T10]. |
| 5 | **Permission requests are cards in the conversation**, with yes once, a remembered yes, and no. | Grok Bot, Grok Build, Claude Code, Cowork, T3 Code, Manus | Codex's card covers the conversation, and people complain [CX7]. Cursor's is unconfirmed. |
| 6 | **Named permission modes**, from "ask me" to "full access". | Claude Code, Cowork, Codex, T3 Code, Manus (near the message box). Grok Build, Cursor (Cursor keeps them in settings). | Grok Bot has a separate rule for running on your own computer [G8]. |
| 7 | **An automatic reviewer** that clears safe actions so people see fewer cards. | Grok Build, Cursor ("Auto-review"), Claude ("Auto"), Codex ("Approve for me") | T3 Code has an Auto mode; the research does not say how it decides. |
| 8 | **Steps are folded into one line** that opens on click. | Claude Code, Cowork, T3 Code | Sources disagree on whether Grok Bot shows steps at all [G] [G14]. |
| 9 | **A visible checklist** for longer work. | Cowork, T3 Code, Grok Build, Cursor, Manus. Claude Code has a Plan pane. | None found in Grok Bot. |
| 10 | **The list tells you who needs you.** | Grok Bot, Codex, T3 Code, Cowork. Grok Build and Claude Code filter or group by status. | |
| 11 | **Changes reviewed file by file**, in a panel beside the chat. | Grok Build, Claude Code, Codex, T3 Code, Cursor | Line comments: Claude Code, Codex, T3 Code. |
| 12 | **Point at something on a page and comment on it.** | Grok Build, Claude Code, Codex, T3 Code, Cursor | Grok Bot has "Point and Chat" for the whole screen on macOS. |
| 13 | **A clear take-over and hand-back** for the browser or computer. | Grok Bot, Codex Cloud, T3 Code, Manus | Claude's docs describe no explicit take-over control. |
| 14 | **Side questions** that do not disturb the main work. | Claude Code, T3 Code, Cursor, Grok Build | |
| 15 | **Scheduled work has its own place.** | Claude Code, Cowork, Codex, Grok Build, Cursor | Grok Bot calls these routines; editing them fully needs the desktop app [G9]. |
| 16 | **Sub-agents can be opened and read separately.** | Claude Code, Codex, T3 Code | |

**For Majarra:** rows 1, 3, 4, 5, 8, 10 and 13 are the minimum. Missing any of them will feel like a gap to someone coming from these apps.

---

## 2. Where they differ, and what suits a team of named bots

Of the eight, only Grok Bot is built around named bots [G5]. It is the best model for identity. The coding apps are better models for showing work.

| Question | The choices | Choose for Majarra | Why |
|---|---|---|---|
| **What is a row in the sidebar?** | A bot (Grok Bot). A chat or session (Claude Code, Cowork, T3 Code). A project with chats under it (Codex). | **A bot, with its recent chats nested under it.** Rooms get their own section. | People think "ask the Researcher", not "find Tuesday's chat". Nesting keeps the chat history that Grok Bot's single thread hides. |
| **How many chats per bot?** | One endless thread (Grok Bot). Many (the rest). | **Many. Clicking a bot opens its latest chat.** | People report that one thread makes it unclear where a task is split or compacted [G]. |
| **How is status shown?** | Through the avatar's motion, with the action on hover (Grok Bot). In words with a timer (T3 Code). | **Both: the moving avatar plus a short word that is always visible.** | Grok Bot users asked for a signal that does not need hovering [G16]. Words also work with reduced motion. |
| **How much work is shown?** | Little (Grok Bot, per one reviewer). Three levels (Claude Code). One status row (Cowork). A folded duration row (T3 Code). | **One live line per bot that opens to every step.** Offer "Show all steps" as a setting. | Hidden steps make it hard to check what a bot did [G14]. Several bots at once would flood an unfolded chat. |
| **Where do approvals appear in group chats?** | Not in group chats at all (Grok Bot) [G]. In the parent thread, with the helper's name (T3 Code) [T9]. | **In the room, naming the bot that asks, and also on that bot's sidebar row.** | In a team the first question is "who is asking?". Leaving cards out of rooms stops work without explaining why. |
| **Which button is safest to reach?** | Deny comes first in Tab order on website cards, and Enter alone no longer answers most cards (Claude Code) [C2]. Number keys choose rows (Codex). | **No single-key approval. Ctrl+Enter allows once; Esc declines.** | Codex number keys can land on a different option when the rows change [CX10]. |
| **Is "always allow" visible?** | On the card (Grok Bot, Manus). Behind "..." (T3 Code). | **Visible for low-risk actions; missing for payments, sending and deleting.** | Grok Bot also drops the option when no rule can be saved [G]. |
| **Where does the permission mode live?** | Beside the message box (Claude Code, Codex). Inside the model menu (T3 Code). In settings (Cursor). | **Beside the message box, preset from the bot's own level.** | Each bot already has an approval level. The person must see what applies before pressing Send. |
| **What happens to a message sent mid-run?** | Redirects at once (Grok Bot). Queues (Manus). User picks (Codex, T3 Code). | **Queue by default, with "Send now" on each queued message.** | An accidental redirect can ruin long goal work. Codex lets people edit, reorder, send or delete queued messages [CX]. |
| **How does something new start?** | Create a bot: name, shape, colour (Grok Bot). An empty draft (T3 Code, Claude Code). | **Two separate actions: "New chat" (daily) and "New bot" (rare).** | Making a bot for every task would fill the roster. |
| **Where does the browser show?** | Side panel (most). Small floating view first (T3 Code; Claude can minimise to one). | **Floating view while a bot browses on its own; side panel when you open it.** | With several bots working, no single browser should take over the layout. |
| **How is the layout arranged?** | Free panes (Claude Code). Tiled agents (Cursor). Fixed three columns (Codex, T3 Code). | **Fixed three columns, one right panel with tabs.** | Cursor users complain about layouts that move or reset [CU]. |
| **How busy is it?** | Sparse, like a messaging app (Grok Bot). Dense (T3 Code). | **Sparse by default, details one click away.** | T3 Code is called overwhelming for newcomers [T]. Majarra's goals include bookings and shopping, so its users are not all developers. |

### Suggested shape

- **Sidebar, top to bottom:** New chat and search; "Needs you" (hidden when empty); Bots with recent chats nested; Rooms; Scheduled; a footer with plan usage and Settings.
- **"Needs you"** gathers every waiting approval, question and sign-in across all bots.
- **Widths** follow the only sourced numbers, from T3 Code:

| Part | T3 Code value [T] |
|---|---|
| Sidebar | 256px, minimum 208px |
| Chat column | 736px maximum (46rem) |
| Right panel | 540px, minimum 360px, at most 70% of the width; the chat keeps at least 360px |
| Right panel stops sitting beside the chat | below 980px |
| Top bar | 52px |
| Buttons | 32px high; 28px small |
| Corners | 8px controls, 12px cards, 16px message box and user bubble |
| User message | filled bubble, at most 80% wide; replies have no box |

- **Dark values in T3 Code, for reference only:** background `#000`, borders white at 8%, inputs white at 11% [T2]. Majarra should keep its own palette.
- **Text size, for Majarra:** T3 Code goes down to 10 and 11px. Do not follow it below 12px.

### Narrow windows

- Grok Build opens the side panel full screen when the window is narrow, so it does not squeeze the chat [GB].
- **For Majarra, below 980px:** the right panel opens over the chat, full screen.
- **For Majarra, at 360px:** one column; the sidebar is a drawer; the message box keeps attach, mode and send, with the rest under "+"; approval buttons stack at full width; nothing scrolls sideways.
- Test approval cards at 360px and at 200% zoom. Claude and Codex have both had cards cut off [W4] [CX9].

---

## 3. The flows

Each table gives the best sourced pattern, then what to build. Button labels under "Build this" are suggestions.

### Start a chat

| Step | What the leaders do | Build this |
|---|---|---|
| Open | Ctrl+N or "+ New" (Claude Code [C1]); Ctrl+N makes a new bot in Grok Bot [G]. | Ctrl+N opens an empty chat with the last-used bot. |
| Empty screen | T3 Code: centred headline, 24 to 30px, with the project name as a switcher; the message box sits in the middle [T]. | "What should {bot} work on?" The bot's name and avatar switch bots. |
| Suggestions | Grok Bot's starter bots show what to ask for [G1]. Claude Code shows a grey suggestion you accept with Tab [C1]. | Three examples that fit that bot's role. |
| Send | T3 Code moves the box from the middle to the bottom (view transition on mobile) [T]. | The same move, on every size. |
| New bot | Name, shape, colour, Create; its chat opens [G5]. | Those three fields, plus role. Everything else has a default. |
| New room | Add 2 to 6 bots in a "To:" field [G6]. | The same field, plus which bot leads. |

### Attach

| Step | What the leaders do | Build this |
|---|---|---|
| Add | "+" holds files, commands, skills, connectors, plugins and folders (Claude Code [C1]). Paste text, links, images (Grok Bot [G6]). | One "+" menu, plus paste and drag and drop. |
| Mention | `@` for a bot, group, routine or app (Grok Bot [G6]); `@` for files (Claude Code, T3 Code). | One `@` list with headings: Bots, Files, Apps. |
| Large paste | Pastes of 32 KiB or more become a file (T3 Code [T10]). | The same, with a chip that opens it. |
| Links | Pasted links become chips; pull requests show title and state (Grok Build [GB2]). | Chips for links, with a remove button. |
| Part of a file | Selecting lines leaves a comment that becomes a chip in the message box (T3 Code [T8]). | The same for files, documents and pages. |

### Choose model and mode

| Step | What the leaders do | Build this |
|---|---|---|
| Model | One button that also holds effort, speed and permissions (T3 Code [T10]). Model at the right, effort under it (Claude Code [C1]). | One button showing the model; effort inside. Starts from the bot's own setting. |
| Permission mode | Separate control by the box: Manual, Accept edits, Plan, Auto, Bypass (Claude Code [C1]). | A separate control with at most four modes, one plain sentence each. |
| Before the first message | Local, Worktree or Cloud, chosen before you send (Codex [CX]). | A small "Works on" row under the box: this PC or a machine. |
| Plan first | Clarifying questions, then an editable plan you approve (Grok Build, Cursor [CU5]). | "Plan first" as a mode; the plan is an editable card with Approve. |
| New chats | Inherit the last model and mode (T3 Code [T]). | Inherit from the **bot**, never from another bot's chat. |

### Approve

| Step | What the leaders do | Build this |
|---|---|---|
| Card | In the timeline: amber shield, 14px title, exact command in its own box, 12px padding (T3 Code [T3]). | Avatar and "{Bot} wants to ...", then the exact command, address, amount or recipient. |
| Buttons | Allow once, Always allow, Deny (Grok Bot, labels from third-party guides [G13]). Approve and Decline, more under "..." (T3 Code [T4]). | Deny, Allow once, and "Always allow {this}" when low risk. |
| Edit first | You can edit a command before it runs (Grok Build [GB]). | Edit, for commands and messages only. |
| Keys | Ctrl+Enter allows once, Esc declines; if focus is elsewhere, the first press only moves focus to the button (Claude Code [C2]). | Exactly this. |
| Say no with a reason | "No, tell Codex what to do differently" (Codex [CX]). | Deny opens an optional one-line reply. |
| After no | The bot does not try again until you send another message (Grok Bot [G]). | The same. Leave a line saying it was declined. |
| Emails | Held as a draft under "Needs approval" (Grok Bot [G]). | An editable draft in the card, with Send. |
| Undo a rule | An "Always allowed" panel on each scheduled task (Claude Code [C3]). | The same list on each bot's page. |
| Expiry | Reported to expire after 30 minutes (Grok Bot [G]). | If a request expires, keep the card and offer "Ask again". |

### Watch work

| Step | What the leaders do | Build this |
|---|---|---|
| In the sidebar | Working, Pending Approval, Awaiting Input, Failed, Done, with colour and elapsed time (T3 Code [T6]). | Avatar, one word, elapsed time. Use the list below. |
| In the chat | One status row that opens on click (Cowork [W4]). "Working for {time}" (T3 Code [T]). | "{Bot} is reading 3 files, 1m 20s". Opens to the steps. |
| When silent | "Nothing new from Claude for 2 minutes", counting up (Cowork [W4]). | The same after 2 minutes, with Stop. |
| When blocked | The step says "Blocked", the header counts them, and the step says why (Cowork [W4]). | The same. |
| Long replies | The view stays at your message; a round button jumps to the latest (Cowork [W4]). | The same. Never pull someone down while they read. |
| After | Steps fold behind the total time (T3 Code [T]). | "Worked for 6m, 14 steps", plus the results as cards. |
| Stop | Send becomes a round red stop button (T3 Code [T]); Esc also stops (Claude Code [C1]). | Both. Esc closes an open panel first, then stops, as in Cowork [W4]. |

**One status list for avatar, sidebar and chat (For Majarra):** Idle, Working, Needs you, Waiting, Limit reached, Failed, Done. It combines Grok Bot's six states with T3 Code's words. Always show the word with the colour.

### Open and edit a file

| Step | What the leaders do | Build this |
|---|---|---|
| Open | A link opens a dialog so the panel keeps its content; "Open in panel" moves it (T3 Code [T]). | Open in the right panel as a tab. Use a dialog only when that panel is busy. |
| Results | "View all files in this task" at the top right (Manus [M]). | A Files tab per chat, newest first. |
| Kinds | Code, Markdown, HTML and CSV rendered or raw, PDF, ZIP (T3 Code [T]). | The same, with a Rendered / Raw switch. |
| Edit | Autosaves; if the agent changed it too, both versions are kept and you are asked (T3 Code [T]). | The same. Name the bot that changed it. |
| See changes | Click "+12 -1" to open the diff (Claude Code [C1]). Choose turn, uncommitted, branch or commits (T3 Code [T8]). | The same count on each result card. Default to this turn. |
| Comment | Hover a line, press +, write; Ctrl+Enter sends all comments together (Claude Code [C1]). | The same for code and documents. |
| Undo | Revert at whole, file or section level (Codex [CX1]). | Revert per file first, sections later. |

### Hand over the browser

| Step | What the leaders do | Build this |
|---|---|---|
| Watch | Agent tabs float over the chat as a small player (T3 Code [T7]). The side panel shows clicks and typing live (Grok Bot [G7]). | Small player with the bot's avatar; click to open the panel. |
| Ask for help | Manus prompts you to "Take Over" for a CAPTCHA, SMS code or multi-factor check [M3]. | A card: "{Bot} needs you to sign in to {site}", with "Take control". |
| Take over | "Take control" before you can interact (T3 Code [T7]). Full screen in Grok Bot [G7]. | The page takes no input until you press it. Then a border and a bar say "You are in control". |
| Hand back | "Return control" (Codex Cloud [CX]). Grok Bot also makes you tell the bot to continue [G7]. | "Hand back" resumes the work by itself. |
| Leave | Closing the preview does not stop work (Grok Bot [G7]). | The same, and say so in the tooltip. |
| Point and comment | Annotate, click or drag, write (Codex [CX2], Grok Build [GB6]). | One "Point" button that adds a chip to the message box. |

### Sub-agents and goals

| Step | What the leaders do | Build this |
|---|---|---|
| Show them | "N active agents" count (T3 Code [T]). An expandable panel with "stop all" (Codex [CX4]). | One row under the parent bot: "4 helpers working". Opens to a list. |
| Open one | A right-panel tab with its own timeline; does not reopen after you close it (T3 Code [T9]). | The same. |
| Stop | Stopping the parent stops delegated children (T3 Code [T9]). A stopped helper stays stopped (Grok Bot [G]). | Both rules, plus Stop on each helper. |
| Approvals | Shown in the parent chat with the helper's name (T3 Code [T9]). | The same: "Researcher, helper 2 wants to ...". |
| Goal progress | "Tasks" with n/total; when collapsed, only the current step on one 24px line (T3 Code [T]). A ticking plan (Cowork [W]). | A goal bar pinned above the message box: current step, n/total. Opens to the task tree. |
| Proof | Not found in any product researched. | Each ticked step links to its evidence. This is Majarra's own. |
| Keep open work | People asked for open tasks to persist between sessions (Cowork [W6]). | The goal stays until it is reached or cancelled. |
| Schedules | Run now, Active/Paused, history with the reason a run was skipped (Claude Code [C3]). | The same page, listed by bot. |

### Usage limits

The research is thin here. None of the sources describe a full limits screen.

| Step | What the leaders do | Build this |
|---|---|---|
| At a glance | Plan-usage ring by the user's name at the bottom of the sidebar (Claude Code [C1]). A Usage icon in the sidebar footer (T3 Code [T]). | A small ring in the sidebar footer. It opens a list of plans with percent used and reset time. |
| Money | Credits running out on failed work is the main Manus complaint [M]. | Show plan limits, not money, as the owner decided. |
| Limit reached | "Limited" as a sidebar status (T3 Code [T]). | "Limit reached, resets at 14:00" on the bot, with "Switch account" when there is one. |
| Conversation size | A context meter under the box opens a breakdown (Claude Code [C1]). | Keep it separate from the plan ring, with a different name. People confuse the two. |
| Failed runs | "Last run failed, will try again" (Cowork [W4]). | Use wording this exact. Say whether it retries. |

The line about people confusing the two meters is a design judgement, not a finding.

---

## 4. Motion worth matching

Only T3 Code has sourced timings [T2]. No durations or easing were found for any other product.

| Moment | T3 Code | For Majarra |
|---|---|---|
| Panels opening | Instant by default; optional 0 to 400ms ease-out | 200ms, `cubic-bezier(0.32, 0.72, 0, 1)` |
| Drawer curve | `cubic-bezier(0.32, 0.72, 0, 1)` | Use for panels, drawers and the browser player |
| Sidebar rows moving | 150ms ease-out | Same |
| Opening and closing sections | 200ms | Same |
| Dialogs | 200ms ease-in-out, scale 0.98 to 1, with a fade | Same |
| Button press | Scale 0.97 | Same |
| New step appears | 180ms, rises 4px and fades in | Same |
| Tick drawn | 200ms | Same, for goal steps |
| Status ping | 520ms | Once, when a bot starts to need you |
| Working pulse | 2s, in steps | Same |
| Live-line shimmer | 2.2s, 30 steps, 72px soft mask | On the one live line only |
| Loading placeholder | 2.4s, in steps | Same |
| Browser loading bar | 5.3s, `cubic-bezier(0.1, 0.5, 0.2, 1)`, stops at 90% | Same |

**Seen elsewhere, without timings:**

- **Avatar states.** Grok Bot's shapes and expressions morph from one state into the next, and a blocked bot changes its motion to ask for help [G1]. This is the most useful idea for a team of bots.
- **Small live view.** Claude can shrink its browser or terminal to a corner view [W4].

**Rules for Majarra:**

- Animate `transform` and `opacity`. T3 Code uses stepped opacity to limit repaints [T2].
- With reduced motion, remove movement and keep the status word. T3 Code also turns its panel animation off [T].
- Only a bot that is working or needs you moves. Idle bots stay still.
- Motion must never delay a click, a keypress or an approval.

---

## 5. Complaints to avoid

| Complaint | Product | Rule for Majarra |
|---|---|---|
| You cannot tell what the bot did | Grok Bot [G14] | Every run opens to its full steps. |
| Working or done is visible only on hover | Grok Bot [G16] | Status is always visible in words. |
| One endless thread | Grok Bot [G] | Many chats per bot. |
| Blank chat after switching bots; scroll jumps (Windows) | Grok Bot [G17] | Test switching bots on Windows. Keep each chat's scroll position. |
| Too many approval cards | Grok Bot [G] | Automatic review for low-risk actions. Group similar requests from one bot. |
| Cards that abort, vanish or show no command | Grok Bot [G], Grok Build [GB17], Codex [CX8] | A waiting request always has a visible card, a command and a sidebar mark. |
| The card covers the conversation | Codex [CX7] | Inline, never modal. |
| The card runs off the window | Codex, Windows [CX9] | The card scrolls inside; its buttons stay visible. |
| A remembered yes does not stick | Codex [CX10], Grok Build [GB18] | Confirm the saved rule, and list it on the bot's page. |
| Chats, projects or sidebar sections disappear after an update | Codex [CX12], Grok Build [GB], Claude Code [C6], Cowork [W] | Moving the sidebar must not lose anything. Show old chats on first run. |
| Layout keeps changing or resetting | Cursor [CU], Claude Code [C8] | Remember widths, tabs and open sections. |
| Missing "+" or no way to start a chat in a project | Grok Build [GB15] [GB16] | New chat is always in the same place, on every bot row. |
| The sidebar opens when you reach for the scrollbar | Cursor [CU] | No hover-to-open near a scrollbar. |
| Slow typing; freezes in long sessions | Codex [CX13], Claude Code [C7] | Long chats load in pages. Typing never waits for the chat. |
| Finished helpers still show as working | Codex, Windows [CX11] | A helper's status comes from the engine, not from the interface. |
| Too many buttons and bars | T3 Code [T] | One main action per area. |
| Marked done when it was not | Manus [M] | "Done" needs evidence. |
| Raw commands put off non-technical people | Manus [M] | Plain sentence first, command one click below. Approval cards still show the exact command. |

Some of these may be fixed by now. The research did not check.

---

## 6. Not verified

**Gaps in the research**

- OpenClaw and Hermes Agent: no December findings (see the top of this note).
- No official Grok, Codex, Cursor or Manus page was opened. To check them, the session's network settings must allow `grok.com`, `docs.grok.com`, `developers.openai.com`, `learn.chatgpt.com`, `openai.com`, `cursor.com` and `manus.im`.
- Sizes, colours, fonts, corner radii and timings for every product except T3 Code.
- Most mobile layouts, including approvals and take-over on a phone.

**Per product**

- **Grok Bot:** official button labels; whether tool steps appear in the chat; whether the sidebar now shows working status without hovering (the complaint dates from August 2026); the names of its three computer access levels; any file preview or diff view; what 1.13.1 changed. One loved feature is dated to version 1.29.0 while the changelog reaches about 1.13.1, so one of the numbers may be wrong or belong to the iOS app.
- **Grok Build:** where controls sit in the message box; how steps fold; how sub-agents and queued messages look; whether forum labels such as Skip, Run and "Always run" are current.
- **Claude Code and Cowork:** exact sidebar order; how question cards look; how a sign-in is handed over; whether the Progress, Artifacts and Context column survived the merge.
- **Codex:** empty state; context meter; how a plan is drawn; the default permission mode and terminal shortcut (sources disagree).
- **T3 Code:** the rendered look, chat header and default row contents. User opinion comes from a few posts and blogs.
- **Cursor:** the approval prompt; sidebar order; any "take control" button. Some version numbers and dates conflict.
- **Manus:** the home screen, Stop control and sidebar; whether the three-pane layout survived version 2.0. A design system found on GitHub is a third-party guess and was not used for any value here.

---

## 7. Sources

All addresses come from the research. They were not opened again for this note.

**Grok Bot [G]**
- G1 https://grok.com/news/designing-grok-bot
- G2 https://grok.com/guides/bot/designing-grok-bot-with-grok-bot
- G3 https://grok.com/guides/bot/giving-grok-bot-a-voice
- G4 https://grok.com/product/bot/changelog
- G5 https://docs.grok.com/grok-bot/bots
- G6 https://docs.grok.com/grok-bot/chat-and-collaboration
- G7 https://docs.grok.com/grok-bot/computer-and-apps
- G8 https://docs.grok.com/grok-bot/approvals-security-and-privacy
- G9 https://docs.grok.com/grok-bot/mobile
- G10 https://prod.cursor.com/docs/grok-bot/work
- G11 https://cursor.com/docs/grok-bot/settings
- G12 https://flaviocopes.com/grok-bot/
- G13 https://gaodong.ai/en/grok-bot/3-workflow/01-approvals
- G14 https://x.com/brian_lovin/status/2087917528001794393
- G15 https://www.lennysnewsletter.com/p/how-i-ai-grok-bot-grok-46whats-great
- G16 https://forum.cursor.com/t/grok-bot-no-glanceable-working-finishing-signal-unless-the-pointer-is-on-the-bot-icon/168456
- G17 https://forum.cursor.com/t/grok-bot-desktop-chat-pane-goes-blank-on-every-bot-switch-plus-failed-conversation-loads-and-scroll-jumps-windows/176146
- G18 https://teslanorth.com/2026/12/09/grok-bot-1-10-0-animated-profiles-inbox-cleanup/

**Grok Build Desktop [GB]** (also the repository note `docs/research/grok-updates-2026-12-17.md`)
- GB1 https://grok.com/news/cursor-is-now-grok-build
- GB2 https://grok.com/product/build/changelog
- GB3 https://grok.com/product/changelog
- GB4 https://docs.grok.com/build
- GB5 https://docs.grok.com/build/agents-window/agent/agents-window
- GB6 https://docs.grok.com/build/agents-window/agent/design-mode
- GB7 https://docs.grok.com/build/agents-window/reference/keyboard-shortcuts
- GB8 https://docs.grok.com/build/agents-window/agent/security/run-modes
- GB9 https://docs.grok.com/build/agents-window/guides/code-review
- GB10 https://docs.grok.com/build/agents-window/help/ai-features/agent
- GB11 https://flaviocopes.com/grok-build/
- GB12 https://www.testingcatalog.com/cursor-becomes-grok-build-with-a-rewritten-agents-window/
- GB13 https://kingy.ai/blog/cursor-grok-build-agents-window-test/
- GB14 https://forum.cursor.com/t/agents-window-feedback/160057
- GB15 https://forum.cursor.com/t/agents-window-no-repo-sidebar-row-is-missing-the-to-start-a-new-agent/180625
- GB16 https://forum.cursor.com/t/cant-create-a-new-chat-inside-a-project-anymore-grok-build-3-33-23/180133
- GB17 https://forum.cursor.com/t/regression-since-grok-build-transition-manual-approval-prompts-immediately-abort-on-windows-v3-33-38/180534
- GB18 https://forum.cursor.com/t/ask-mode-prompts-for-every-shell-command-and-allow-all-does-not-stick-windows-3-35-11/181224

**Claude Code desktop [C]**
- C1 https://code.claude.com/docs/en/desktop
- C2 https://code.claude.com/docs/en/desktop-changelog.md
- C3 https://code.claude.com/docs/en/desktop-scheduled-tasks.md
- C4 https://claude.com/blog/claude-code-desktop-redesign
- C5 https://claude.com/docs/cowork/changelog
- C6 https://github.com/anthropics/claude-code/issues/102142
- C7 https://github.com/anthropics/claude-code/issues/107848
- C8 https://claudeissues.com/issue/102305-code-tab-update-please-restore-group-by-folder-and-always-visible-context
- C9 https://dev.to/devtoolpicks/claude-code-just-redesigned-its-desktop-app-for-parallel-sessions-what-changed-and-is-it-worth-it-22d0

**Claude Cowork [W]**
- W1 https://claude.com/blog/cowork-is-now-claude
- W2 https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude
- W3 https://support.claude.com/en/articles/13345190-get-started-with-cowork
- W4 https://claude.com/docs/cowork/changelog
- W5 https://simonwillison.net/2026/jan/12/claude-cowork (search summary only)
- W6 https://claudeissues.com/issue/93910-feature-cowork-persist-a-chats-open-tasks-in-the-progress-panel-across-sessions (search summary only)

**Codex app [CX]**
- CX1 https://developers.openai.com/codex/app/review
- CX2 https://learn.chatgpt.com/docs/browser
- CX3 https://learn.chatgpt.com/docs/sandboxing
- CX4 https://learn.chatgpt.com/docs/agent-configuration/subagents.md
- CX5 https://learn.chatgpt.com/docs/changelog
- CX6 https://openai.com/index/introducing-the-codex-app/
- CX7 https://github.com/openai/codex/issues/64177
- CX8 https://github.com/openai/codex/issues/48930
- CX9 https://github.com/openai/codex/issues/62781
- CX10 https://github.com/openai/codex/issues/39016
- CX11 https://github.com/openai/codex/issues/39814
- CX12 https://community.openai.com/t/desktop-app-redesign-removed-chat-history-from-the-sidebar-please-bring-it-back/1386361
- CX13 https://community.openai.com/t/the-new-codex-app-ui-redesign-is-insanely-laggy/1401335
- CX14 https://9to5mac.com/2026/07/17/openai-fixes-chat-access-in-the-chatgpt-app-for-mac/
- CX15 https://alternativeto.net/news/2026/5/codex-launches-animated-pets/

**T3 Code [T]**
- T1 https://github.com/pingdotgg/t3code
- T2 https://github.com/pingdotgg/t3code/blob/main/apps/web/src/index.css
- T3 https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/chat/TimelinePendingApprovalRow.tsx
- T4 https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/chat/ComposerPendingApprovalActions.tsx
- T5 https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/threadSidebarWidth.ts
- T6 https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md
- T7 https://github.com/pingdotgg/t3code/blob/main/docs/user/browser.md
- T8 https://github.com/pingdotgg/t3code/blob/main/docs/user/diffs.md
- T9 https://github.com/pingdotgg/t3code/blob/main/docs/user/subagents.md
- T10 https://github.com/pingdotgg/t3code/blob/main/docs/user/composer.md
- T11 https://x.com/theo/status/2124367849741545509
- T12 https://x.com/krika2810/status/2132380174373273997
- T13 https://www.cloudroom.dev/blog/t3-code-review
- T14 https://leonardmartinis.com/blog/t3-code-review/

**Cursor [CU]**
- CU1 https://cursor.com/changelog/3-0
- CU2 https://cursor.com/changelog/3-1
- CU3 https://cursor.com/changelog/05-20-26
- CU4 https://cursor.com/docs/agent/design-mode
- CU5 https://cursor.com/blog/plan-mode
- CU6 https://cursor.com/docs/agent/overview
- CU7 https://cursor.com/changelog/1-2
- CU8 https://forum.cursor.com/t/cursor-3-agents-window/156509
- CU9 https://forum.cursor.com/t/agents-window-is-not-good/157226
- CU10 https://forum.cursor.com/t/feedback-agents-window-editor-panel-collapse-behavior/160235
- CU11 https://forum.cursor.com/t/diff-iculty-seeing-whats-changing-agent-window/157588
- CU12 https://forum.cursor.com/t/change-branch-in-agents-window/166283
- CU13 https://forum.cursor.com/t/multitask-in-agents-window/158955
- CU14 https://dev.to/thegdsks/cursor-3-ships-parallel-ai-agents-here-is-the-multi-agent-workflow-that-actually-works-2bk8
- CU15 https://www.digitalapplied.com/blog/cursor-3-11-side-chats-agent-transcript-search-2026

**Manus [M]**
- M1 https://manus.im/blog/manus-my-computer-desktop
- M2 https://manus.im/docs/features/desktop
- M3 https://manus.im/docs/features/cloud-browser
- M4 https://manus.im/docs/integrations/manus-browser-operator
- M5 https://manus.im/docs/features/parallel-tasks
- M6 https://manus.im/blog/manus-sandbox
- M7 https://help.manus.im/en/articles/17768086-what-are-the-differences-between-chat-mode-and-agent-mode
- M8 https://x.com/ManusAI/status/2066899447225999515
- M9 https://manus.im/blog/manus-max-release
- M10 https://dl.acm.org/doi/10.1145/3786335.3813140
- M11 https://evomap.ai/blog/manus-studio-desktop-workspace
- M12 https://www.nextfor.ai/news/manus-2-0-release
- M13 https://gist.github.com/shrisukhani/8be582bd748acf79de9c814bb557d950 (third-party design guess, not used)
- M14 https://officialairankings.com/reviews/2026-06-26-manus-review-the-autonomous-agent-that-s-impressive-unreliable-and-genuinely-har/
- M15 https://www.trustpilot.com/review/manus.im
