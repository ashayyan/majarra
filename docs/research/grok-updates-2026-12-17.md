# Grok updates, 2026-12-01 to 2026-12-17, and what Majarra takes

The owner asked on 2026-12-17: "from Grok, if they have new updates or something, build it; don't wait for me."
This pass reads xAI's own release notes for Grok Bot, Grok Build (terminal), Grok Build Desktop and the xAI API
for releases from 2026-12-01 to today, and maps each new feature to Majarra. It adds to R10 (110 Grok Bot features,
PR 86, `docs/ROADMAP.md` R10) and does not repeat what R10 already covers.

## Sources (opened 2026-12-17)

| Source | What it covers | Link |
| --- | --- | --- |
| Grok Bot changelog (official) | Grok Bot 1.6.0 (Dec 1) to 1.11.3 (Dec 14); no release after 1.11.3 is listed | https://grok.com/product/bot/changelog |
| Grok release notes (official, all products) | Headlines for Grok Bot, Grok Build and Grok Build Desktop, Dec 1 to Dec 14 | https://grok.com/product/changelog |
| Grok Build changelog (official) | Grok Build 2.0.6 (Dec 1) to 2.0.13 (Dec 5); Grok Build Desktop 3.33 (Dec 9) and 3.34 (Dec 10) | https://grok.com/product/build/changelog |
| xAI API release notes (official) | One entry in range: ramp limits, HTTP 429 `slow_down` (Dec 14) | https://docs.grok.com/developers/release-notes |
| TeslaNorth, 2026-12-16 | Ticket buying and phone calls in Canada and the UK, from Grok Bot's post on X that day (not yet in the changelog) | https://teslanorth.com/2026/12/16/grok-bot-tickets-phone-calls/ |
| TeslaNorth, 2026-12-11 | Detail on Point and Chat (macOS), purchase auto-approve, Slides | https://teslanorth.com/2026/12/11/grok-bot-1-11-1-mac-point-chat-maps-google-slides/ |
| Releasebot feed | Cross-check: no Grok Bot release dated Dec 15 to 17 | https://releasebot.io/updates/xai/grok-bot |

The changelog pages list about 300 bullets for Grok Bot alone; most are fixes. The table keeps the new features.

## Verdicts

"Has" means Majarra already does it on main (task row in brackets). Build now = small and safe, built in this pass.
Later = worth doing, too big for this pass or waiting on something; a TASKS row is added (GU-*). Skip = not for Majarra.

| Date, release | Grok added | Majarra has it? | Verdict |
| --- | --- | --- | --- |
| Dec 14, Bot 1.11.3 | Routines back off after website blocks | No: a routine kept firing into a site that stopped it every time | **Build now** (GU-1): three runs in a row stopped at a human check pause the routine and say why |
| Dec 9, Bot 1.10.0 | Hidden Bots: drag a bot onto Hidden Bots to tuck it away, drag back to restore | No | **Build now** (GU-2) |
| Dec 11, Bot 1.11.1; Dec 1, Bot 1.6.0 | Routine setup checks the apps it needs before saving; a Gmail-trigger routine with no mail access asks to connect or switch to a schedule | Partly: connect from the question (P12-K4) works when a job runs, not when a routine is saved | Later (GU-3) |
| Dec 14, Bot 1.11.2 | Say yes in chat to approve the single open approval card | No: approvals are pressed on the card | Later (GU-4): only for one open card that is not a payment, password or delete, and never from a queued message; needs a careful design |
| Dec 14, Bot 1.11.3 | Meeting chat commands `/bot list`, `/bot help`, `/bot kick`; bots in one meeting share one tile | No (meeting chat answers are P12-J2, todo) | Later with P12-J2 |
| Dec 14, Bot 1.11.3 | Build and publish web apps from chat (Publish card, App secrets card, Apps in Library) | No | Later (GU-5), cloud tier; publishing is a public post and asks |
| Dec 14, Bot 1.11.3 | Outlook new-mail routine trigger; OneNote connector | No (event triggers have Gmail, P12-S6; Microsoft connectors wait on P12-I2/K1) | Later (GU-6) |
| Dec 14, Bot 1.11.3 | Personal bots learn and keep their own skills | Yes (learning loop, P8-B2/P8-F1) | Has |
| Dec 14, Bot 1.11.3 | Saved logins fill in on sign-in pages; routines use saved logins (Dec 3) | Sessions yes (P12-M1); passwords never stored by design; 1Password fills (P12-K6) | Skip storing passwords |
| Dec 14, Bot 1.11.2 | Tasks that need a code repository ask to connect one, then resume | Yes (P12-K4 connect from the question) | Has |
| Dec 14, Bot 1.11.2 | Download attachments from Outlook mail and Greenhouse | No | Later with GU-6 |
| Dec 14, Bot 1.11.2; Dec 10, Bot 1.10.2; Dec 9, Bot 1.10.0 | Team bots: reactions, bots messaging bots on other teams, share with the whole organisation, transfer ownership, admins turn off invite links, team-wide private inference | No (team tier, P12-T0 todo) | Later with P12-T0 |
| Dec 11, Bot 1.11.1 | Point and Chat on macOS from the menu bar; works during voice calls | Windows Point at it (P12-B1..Q1); macOS build only (P12-P1) | Later with P12-P1 |
| Dec 11, Bot 1.11.1 | Purchase auto-approve toggled in chat | Opt-in saved card and batch approval still use the card (P12-L7, L8) | Skip: Majarra's rule is that every spend waits for a press |
| Dec 11, Bot 1.11.1 | Audit log records when a rule blocks or pauses an action | Yes: tool calls and approval decisions are in the audit log (P1-B6, P12-L3) | Has |
| Dec 11, Bot 1.11.1; Dec 3, Bot 1.7.0 | Pages: comments on a part, batch edits, live app data, run routines, maps, D3 and three.js | No (P12-O2 todo, cloud) | Later with P12-O2 |
| Dec 11, Bot 1.11.1 | Edit a named Google Slides deck; style from an existing deck; PDF copy of new decks | Documents as files (P12-O1); no Slides editing | Later (GU-7) |
| Dec 10, Bot 1.10.2 | Standing instructions for a bot's self-started messages | Offers and follow-ups exist (P12-G1, G2) without per-bot instructions | Later (GU-8) |
| Dec 10, Bot 1.10.2 | Progress updates for background helpers | Handoffs show in both threads (P12-H1) | Has |
| Dec 10, Bot 1.10.2 | Checks for an existing account before a sign-up | Sign-up is the person's step | Skip |
| Dec 10, Bot 1.10.2 | Settings redesigned into fewer, larger pages | Settings tidy-up is on the UX list (UX-11..14) | Later with UX |
| Dec 9, Bot 1.10.0 | Animated custom bot pictures | Planets already move; no custom pictures | Later (GU-9), fits the owner's "things that move" |
| Dec 9, Bot 1.10.0 | Do Not Call numbers respected | No phone calls yet (P12-I4 spike) | Later with P12-I4 |
| Dec 8, Bot 1.9.0 | In-chat cart with checkout; Dec 16: ticket buying | Payments wait on an outside party (P11-B4) | Later with P11-B4 |
| Dec 8, Bot 1.9.0 | Changelog in the account menu | No releases yet (v0.1.0 waits on the owner) | Later (GU-10), after the first release |
| Dec 8, Bot 1.9.0 | Trusted CA certificates managed in Settings | Custom CA per network rules file (P12-E2) | Later (GU-11): a Settings view for it |
| Dec 8, Bot 1.9.0 | Save an Outlook message as .eml | No | Later with GU-6 |
| Dec 16, X post | Phone calls in Canada and the UK, live transcript, take over | No (P12-I4 spike) | Later with P12-I4 |
| Dec 14, Bot 1.11.3 | Check-ins hourly in the first week; X Premium bot computer allowance | n/a | Skip |
| Dec 10, Build Desktop 3.34 | Emoji reactions by agents and people | No | Later (GU-12) |
| Dec 10, Build Desktop 3.34 | Pasted links become chips; pull request links show title and state | No | Later (GU-12) |
| Dec 10, Build Desktop 3.34 | Computer Use preview floats in a window corner | The bots' browser shows in place | Later (GU-12) |
| Dec 10, Build Desktop 3.34 | Terminals restore output after reopening | Terminal panel is being built elsewhere | Later with that work |
| Dec 10, Build Desktop 3.34 | MCP may not reach sign-in data or load images from unapproved sites; ask before external links act | Pages, mail and tool output are data; links never act on their own (P12-I5) | Has |
| Dec 9, Build Desktop 3.33 | Chat search; chats synced across computers; more UI languages | Sync waits on the cloud tier; Arabic and English only by choice | Later / skip |
| Dec 3 and 5, Build 2.0.9 and 2.0.13 | `grok about` (version, account, system); `/context` lists loaded AGENTS.md and rules files; `grok mcp doctor` | No | Later (GU-13): an About line for support and a "what this chat loaded" view |
| Dec 1 and 2, Build 2.0.6 and 2.0.7 | Session pickers show open sessions; headless start without waiting for MCP | n/a for Majarra's engines | Skip |
| Dec 14, xAI API | Ramp limits: sudden spikes get HTTP 429 `slow_down` | Majarra drives Grok Build through ACP (P3-B8), not the API | Skip; note for a future xAI API engine |

## What was built in this pass

- **GU-1, routines back off after site blocks.** When the bots' browser meets a human check while a routine's run
  holds it, that run counts as blocked. Three blocked runs in a row pause the routine (it is turned off, as if the
  person had turned it off) and the notice says why, even for a routine whose notices are off. A run that gets
  through resets the count. The count lives in memory, so a restart starts it again at zero. Nothing is loosened:
  a paused routine only does less.
- **GU-2, hidden bots.** "Hide from the galaxy" in a bot's editor takes its planet out of the rail; a quiet
  "Hidden bots (N)" button under the list unfolds them, each with Show. It is a view choice kept on this PC: the bot
  still answers in its rooms, runs its routines and shows in the palette, and nothing about it changes in main.
