# DESIGN.md — how Majarra looks and behaves, v2

> For the current desktop direction, start with the [Ember brief](../design-redesign/README.md) and [screen map](../design-redesign/audit/screen-inventory.md). The observations below describe the earlier renderer.

Status: proposed 2026-12-14. Owner: Frontend. Replaces UX.md §2 (app shell) and the component parts of BRAND v0.1.
Tokens: [STYLE.md](./STYLE.md). Identity: [BRAND.md](./BRAND.md). Arabic copy: [ARABIC.md](./ARABIC.md).

Method: the running renderer (Vite dev page with the typed mock, `?bots=full`) was captured in Arabic and English at
1280 and 390 px: Home, a chat with tool calls, an approval, the palette, Settings, Usage, Connected apps, the bot
editor and the memory panel. It was reviewed against Taste Skill 2.5's rules that apply to an app (one system, plain
copy, one action per screen, no templated tics), the `interface-design` review questions (WCAG 2.2 AA, Nielsen) and
this repo's own docs. Taste Skill's website-only rules (one section per screen, photographs, hero entrances) do not
apply to a desktop tool and were not used.

## 1. Who and what for

- **Person:** someone who pays for two or more AI tools, works in Arabic or English, and is not a developer.
- **Main job:** say what they want, see that it is happening, approve the risky step, get the result.
- **Second jobs:** add or tune a bot, check what it cost, connect an app, change a setting.
- Every screen is judged by whether the main job gets shorter or clearer.

## 2. What we found (ranked by impact)

| # | Where | Finding | Change |
|---|---|---|---|
| F1 | Settings, Usage, Connected apps | Opening the view focuses its title by script, and the title shows a big gold box. It looks broken on every visit | Focus ring on `:focus-visible` only; headings focused by script get no ring |
| F2 | Home, 1280 and 390 | The morning brief opens as a floating panel over the galaxy and the message box | The brief becomes the first card on Home, in the page flow, and folds to one line once read |
| F3 | Header | Seven groups: two wordmarks, a KPI tile with three numbers and a bar, theme, language, Commands, Stop all. At 390 px it stacks into four rows (~230 px) before any content | Three things: view title, today's cost (opens Usage), Stop all. Theme and language move to Settings and the palette |
| F4 | Everywhere | Every control is a boxed button with a 2px border and hard shadow (112 two-pixel borders, 61 shadows in the CSS). New chat, Start a job, Attach files and Edit weigh as much as Send | Four button kinds (STYLE §6); one gold primary per view; secondaries are borderless |
| F5 | Chat | Cost and tokens appear three times: header tile, under each reply, and six boxes in Activity | Today's total in the header; per-reply chip under the reply; the breakdown lives in Usage |
| F6 | Chat, Settings, Usage | A third column is always there: Activity during a chat (repeating the tool rows already shown in the thread), and an empty column with one star elsewhere | Two columns. Activity is a drawer, closed by default, opened from the run line in the thread |
| F7 | Home composer | Before the first word: label, text box, Mode select, Model select, cost estimate, key hint, Attach, Send | Text box, attach icon, Send, and one chip "Ask for risky steps · Default" that opens both choices |
| F8 | Everywhere | Pixel treatment on everything: square bullets before headings, a Sadu strip under the header, pixel keycaps, pixel numbers in the header, indigo-purple surfaces | Pixel art only in brand moments (BRAND §4); neutral warm night surfaces (STYLE §1) |
| F9 | Connected apps | The first thing is a form asking for "App's server address https://mcp…" | The list of apps and a search come first; "Add by address" is the last row |
| F10 | Sidebar, bot editor | "Your sky holds 8 planets, the most it can…" shows in the sidebar and again as a red box in the editor | One message, only when the person tries to add a ninth bot |
| F11 | Sidebar | Each bot row has two targets (row and a chat icon) and two lines; Bots, Rooms, Routines and Chats stack into one long scroll | One target per row; status as a dot plus word on hover/focus and when not idle; sections fold |
| F12 | Type | Titles at 36 px with a pixel shadow next to 12 px hints; five sizes on one screen | Six sizes in total (STYLE §2), at most three on a screen |
| F13 | Settings (main) | One long page of checkboxes with a paragraph under most of them | Four tabs (PR #220), rows with switches, one short hint only when the label is not enough |
| F14 | Memory | Three bordered buttons under every fact (Always read, Edit, Forget) and a full-width Import button | Fact row with one visible action (Edit); Always read as a pin icon; Import in the panel's menu |

What already works and stays: Deny is focused on approvals; status is a word plus colour; the kill switch is
always reachable; RTL and LTR are mirrored with logical properties; the palette is fast and grouped.

## 3. Principles

1. **One job per view, one primary action.** If two buttons compete, one becomes secondary or moves into a menu.
2. **Show the next step, fold the rest.** Defaults that work; choices appear where they are used; rare settings
   live behind "More options" or in the bot editor.
3. **Quiet chrome, clear content.** Borders only where two surfaces meet; no boxes around boxes (two levels deep at most).
4. **Status in words, next to the thing.** "Working", "Waiting for you", "Failed: quota" sit on the bot or the run line,
   not in a separate panel.
5. **Character in moments.** Suhail, planets and the comet appear when they mean something (empty, waiting, hand-off).
6. **Same thing, same place, same name.** One term per concept (ARABIC.md); a control that does the same job looks the same.

## 4. Layout

```
┌ sidebar 264 ────────────┬ main ────────────────────────────────────────────────┐
│ ✦  Search or command ⌘K │ Writer ● Working              $0.09 today  ■ Stop all │
│ ＋ New chat              │                                                      │
│ Bots            ▾       │      thread or view, max 760 px                       │
│  ● General              │                                                      │
│  ● Writer   Working     │      ▸ Running · 3 steps   (opens Activity drawer)    │
│ Rooms           ▸       │                                                      │
│ Chats                   │      ┌ message box ─────────────────────────────┐    │
│  Plan the launch        │      │                                          │    │
│  Fix CI                 │      └ 📎  Ask for risky steps · Default   Send ┘    │
│ ──────────              │                                                      │
│ Usage  Apps  Settings   │                                                      │
└─────────────────────────┴──────────────────────────────────────────────────────┘
```

- **Sidebar (start side):** the mark, search/command field (opens the palette), New chat, then Bots, Rooms, Routines
  and Chats as foldable sections; Usage, Connected apps and Settings pinned at the bottom.
- **Title bar:** view title with the bot's planet and status, today's cost as a quiet chip, Stop all. Stop all is a
  quiet ember text button when nothing runs and turns into an ember outline while any bot runs; `Ctrl+Shift+.` always works.
- **Main:** one column, centred, 760 px for reading and forms, 1040 px for tables.
- **Activity drawer (end side):** 360 px, opens from the run line or `Ctrl+Shift+A`, remembers open/closed per chat.
- **Below 720 px:** the sidebar becomes a drawer behind a menu button; the title bar stays one row; Stop all stays visible.

## 5. Screens

| Screen | Keep | Change |
|---|---|---|
| Home | The galaxy scene (the one big brand moment), starters | Brief as the first card (F2); galaxy 240 px tall with a Hide option; composer as in §4 |
| Chat | Inline tool rows, streaming caret, reply chip | Activity drawer closed (F6); header actions in the More menu (PR #232); no "Your message" label, placeholder instead |
| Approval | Deny focused, exact command, risk in words | Card on `--surface` with a 1px gold edge; the two buttons as primary (Allow) and outline (Deny), same height |
| Bot editor | Planet choice, live preview | Three short groups: Name and planet · What it does · Runs on; budget, backups and tone under "More options" |
| Settings | Four tabs (PR #220) | Rows with switches; hints only where needed; theme and language in General |
| Connected apps | Tabs (PR #221) | Catalog and search first; custom address last (F9); setup steps folded once done |
| Usage | Tabs (PR #224), numbers table | One hero number (spent today, Jersey 10), chart, per-bot table; cap as a thin bar |
| Memory | Remembered / Skills tabs (PR #228) | One visible action per fact (F14) |
| Palette | Groups, keyboard | Keycaps in the UI font |
| Empty and error states | Suhail's voice | Display type without pixel shadow; one action button |

## 6. Settings and disclosure rules

- A setting exists only if a real person would change it. Otherwise it is a sensible default.
- A choice used while working (mode, model) lives where the work is (the composer chip, the chat header), not in Settings.
- A setting that needs a paragraph to explain is split or renamed until a label and one hint line are enough.
- Advanced and rarely used items go under one "More options" fold per group, never more than one fold deep.
- Destructive actions sit last in their group, below a divider, and ask once.

## 7. Accessibility floor and checks

- WCAG 2.2 AA in both themes: text 4.5:1, control edges 3:1 (STYLE §1), targets ≥ 24 px (we use 32), focus visible
  and never hidden, reflow at 320 px, text at 200%.
- Keyboard: every action reachable; the palette reaches every view; no key sends, pays or approves.
- Screen reader: every icon button named; status changes announced politely; approvals announced assertively.
- Reduced motion: everything rests (STYLE §5).
- Checks per UI PR: the UX-7 visual snapshots updated on purpose, the renderer smoke, and an axe pass on the main
  views (added in UX-14). Counts of visible controls per view are compared before and after (header 7 → 3,
  composer before the first word 8 → 4, buttons per memory fact 3 → 1).
- Model judgment is not user research: UX-14 runs a five-person task test (start a job, approve a step, change
  a bot's model) before v2 is called done.

## 8. Rollout

The tidy-up PRs #220–#236 land first, so v2 does not fight them. Then, one PR each, in this order
(rows UX-8 to UX-14 in TASKS.md): tokens and pixel chrome removal → shell → chat and composer → buttons and rows →
Settings and Connected apps → bot editor → usability test and axe.
