# P4-Q2: control of the PC on a real Windows 11 PC

**Who runs it:** Ahmed (or anyone he asks) on his own Windows 11 PC, with a real monitor.
**Time:** about 20 minutes. **Status:** not run yet. Sign at the end when done.

The Windows CI runner already passes P4-Q1 (`packages/uia/test/p4-q1.live.test.ts`): a bot opens
Notepad, types Arabic, saves to a Documents folder, asks before each step, a Deny stops it, and
the kill switch ends control within 1 second. CI runs Windows Server with the classic Notepad and
no person at the screen. This checklist covers what CI cannot: Windows 11's new Notepad, an
Electron app, Excel, and how it feels to a person.

## Before you start
1. Install the latest Majarra build on the PC and open it. "Pairing" here means only this: the
   PC that runs Majarra is the PC its bots can control. Nothing else to pair.
2. Have a bot on any engine that can use Majarra's tools (Claude Code, or a model API in
   Settings > Model APIs). Its "Before it acts" level must be **Ask for risky steps**.
3. Close any password manager and banking site. They stay closed to bots anyway; this keeps the
   test clean.

## Allow apps for the bot
1. Open the bot (Bots > the bot > Edit). Find **Control of your PC**.
2. Under "Add an app by its program file", add `notepad.exe`, then `excel.exe`, then the
   Electron app you will use (for example `slack.exe` or `code.exe`). Press **Add** after each.
3. Press **Start control**. A bar shows: "A bot is controlling your PC", with **Stop**.

| # | Check | Pass? | Notes |
|---|---|---|---|
| A1 | With no app allowed, Start control is refused | | |
| A2 | After Start control, the bar shows with Stop | | |

## Notepad (Windows 11's new Notepad)
In the bot's chat, ask (Arabic is fine): "Open Notepad, write: مرحبا من مجرة ١٢٣, and save it in
Documents as majarra-test.txt".

| # | Check | Pass? | Notes |
|---|---|---|---|
| N1 | A card asks before Notepad opens; Notepad is not open yet | | |
| N2 | Approve: Notepad opens and comes to the front | | |
| N3 | Each step (type, Ctrl+S, file name, Enter) asks first | | |
| N4 | The Arabic shows correctly in Notepad, right to left | | |
| N5 | `Documents\majarra-test.txt` exists and opens with the same Arabic | | |
| N6 | New chat, same ask, press **Deny** on the first card: nothing opens, the bot says it stopped | | |
| N7 | If Notepad opens a new tab instead of a new window, the bot still types in the right place | | |

## The kill switch
Ask the bot to type a long text into Notepad. While it types:

| # | Check | Pass? | Notes |
|---|---|---|---|
| K1 | Press **Ctrl+Shift+.** (the kill switch): typing stops within about a second | | |
| K2 | The bar goes away; the bot's next PC step is refused ("control of the PC is off") | | |
| K3 | Start control again, then press **Stop** on the bar: same result | | |

## Safety
| # | Check | Pass? | Notes |
|---|---|---|---|
| S1 | Ask the bot to open an app that is not allowed (for example `calc.exe`): refused, nothing opens | | |
| S2 | Open a sign-in window with a password box in front: the bot does not type into it | | |
| S3 | Bring another window to the front while the bot works: its next step is refused, not sent to the wrong window | | |
| S4 | The logbook (command menu > Open the logbook) lists each PC step the bot took | | |

## An Electron app and Excel
| # | Check | Pass? | Notes |
|---|---|---|---|
| E1 | Electron app (Slack, VS Code...): the bot opens it, `look` reads its controls, a typed message lands in the right box (do not press Send) | | |
| E2 | Excel: the bot opens a new workbook and types a small table (3 rows, 2 columns) with an Arabic header | | |
| E3 | If `look` reads too little in an app, the bot asks for a picture (`see`), and no picture is taken of a sign-in or bank page | | |

## What to send back
- Any check that failed, with what you saw (a screenshot helps; never one of a password).
- Windows 11 version (Settings > System > About) and screen scale (100%, 125%, 150%).

Signed: ____________________  Date: __________  Windows build: __________
