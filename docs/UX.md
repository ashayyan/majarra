# UX.md — Majarra app experience v1

Owner: Frontend (design lead). Status: accepted 2026-12-11 (Ahmad delegated design calls overnight). Brand source of truth:
[`BRAND.md`](./BRAND.md) + `docs/brand/brand-board.html`. This doc turns the brand into screens and behaviour.

> **2026-12-14:** design v2 is proposed in [`DESIGN.md`](./DESIGN.md) and [`STYLE.md`](./STYLE.md). It replaces §2 (app shell),
> the header KPI and the three-column layout below; §1 principles 5–7 and §4 states stay.

**Problem (screenshot 2026-12-11):** the app shell is plain cards, a textarea and a list. None of the brand's character
(Suhail, planets, orbits, comet, Sadu, pixel KPIs) is in the product. It reads as a generic AI chat. Goal: someone who
sees one screenshot knows it is Majarra.

---

## 1. Principles

1. **Speed you can feel.** First feedback under 100 ms for every action. Streaming text paints as it arrives with a
   pixel caret. A run shows its live state (thinking → tool → waiting for you → done) without a spinner.
2. **Cost is always visible, never shouty.** Each reply carries a small cost chip (tokens · $). Totals live in the
   header tile. Caps show as a pixel progress bar that turns ember near the cap.
3. **The galaxy is the navigation.** You are the Sun; bots are planets; rooms are constellations. Not decoration: the
   orbit is the bot list, a planet's pulse is "working", a comet is a hand-off.
4. **Suhail is the voice of the app**, not a chatbot. Empty states, errors, onboarding, approvals and summaries speak in
   Suhail's voice: result first, short, no emoji, no exclamation marks. Bots speak in their own tone.
5. **Safe looks calm.** Approvals are a clear card with the exact command, risk in words, Deny focused. The kill switch
   ("Stop all bots" / «أوقف كل البوتات») is always one click/hotkey away in the header.
6. **Bilingual, mirrored.** Every layout is logical-property CSS; Arabic RTL and English LTR are both first-class (D21).
   Comet and orbit directions follow reading direction.
7. **Keyboard first.** `Ctrl+K` command palette, `Ctrl+1..9` threads, `Ctrl+Tab`/`Ctrl+Shift+Tab` next/previous chat, `Ctrl+N` new chat, `Ctrl+L` message box, `Ctrl+Shift+G` changes (chats with a git copy), `Ctrl+/` shortcuts sheet, `Esc` cancels a run, `Ctrl+Shift+.` stops all. Keys match the physical key (`event.code`), so the Arabic layout works the same; no key sends, pays or approves.

## 2. App shell (≥ 1024 px)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Suhail mark] مجرة MAJARRA   │ today: 12.4K tokens · $0.31 [▮▮▮▯▯]  │ ⌘K │ ■ Stop all │
├───────────────┬──────────────────────────────────────────────┬───────────────┤
│ GALAXY RAIL   │  THREAD                                       │ RUN PANEL     │
│ (sun + orbit) │  header: planet + bot name + engine + model   │ (collapsible) │
│  ◉ you        │  messages (virtualized)                       │ live steps    │
│  ● Researcher │   bot reply · cost chip · latency chip        │ tool calls    │
│  ● Operator   │   approval card inline                        │ approvals     │
│  ✦ Room: Ops  │  composer: @mention, model/effort chips,      │ usage of run  │
│ threads list  │   send, Esc to stop                           │               │
└───────────────┴──────────────────────────────────────────────┴───────────────┘
```

- **Galaxy rail** (inline-start side): the user's Sun at the top, bots as 16×16 pixel planets on a stepped orbit
  line, each with name and state dot (idle / thinking pulse / waiting-for-you gold ring / error ember). Rooms as small
  constellations (2–6 star dots). Below: threads for the selected bot/room, searchable.
- **Thread:** messages with the bot's planet as avatar, the user's messages plain. Each finished bot message has a chip
  row: `1.2K tok · $0.004 · 0.6 s` (Plex tabular 12 px). Tool calls collapse to one line with an expand handle.
- **Run panel:** opens while a run is active or on demand. Live step list (Activity view): each tool call, file, command,
  approval, with time. This is the "see everything the bot did" answer to dots' Activity View.
- **Header KPI:** today's tokens and cost in Jersey 10 (24 px), budget bar, `Ctrl+K`, Stop all (ember ghost button).
- **< 1024 px:** rail collapses to planets only; run panel becomes a drawer. **360 px:** single column, rail as a
  top strip of planets.

## 3. Key screens

| Screen | What it must do | Character moment |
|---|---|---|
| First run / connect engine | Detect CLIs, show 4 states, copyable sign-in command, never a password field | Suhail rises over the horizon (stepped), one sentence per step |
| Home (no thread selected) | Today at a glance: active bots, waiting approvals, cost today, last routines | Full galaxy: orbits turning slowly (24 s, 48 steps), comet when a hand-off happens |
| Thread | Streaming, approvals inline, cost/latency chips, stop | Planet pulse while thinking; pixel caret while streaming |
| Approval | Exact command (LTR block), risk in words, Approve / Deny, Deny focused, "always for this bot" option later | Gold ring around the planet = waiting for you |
| Usage | KPI tiles, pixel bar chart, per bot/engine/day, numbers table | Jersey 10 numbers, gold bar for today |
| Bot editor (Phase 2) | Name, planet colour, role, engine, model, tone, budget, approval level | Planet preview spins once on save |
| Command palette | Jump to thread/bot, new thread, switch model, toggle language/theme, stop all | Pixel frame, instant (no animation) |

## 4. Empty, loading and error states (Suhail's voice)

| State | English | Arabic |
|---|---|---|
| No threads | Nothing here yet. Write the first message below. | ما فيه محادثات بعد. اكتب أول رسالة تحت. |
| No bots | You have no bots yet. Suhail can make a starter team for you. | ما عندك بوتات بعد. سهيل يقدر يجهز لك فريق بداية. |
| Engine not signed in | Claude Code is installed but not signed in. Run this in a terminal, then come back. | Claude Code مثبت بس ما سجلت دخول. شغّل هذا الأمر في الطرفية وارجع. |
| Run failed | The bot stopped: the engine ran out of quota. Try again after 14:00 or switch engine. | البوت وقف: خلصت حصة المحرك. جرّب بعد ٢:٠٠ أو غيّر المحرك. |
| Cap reached | Researcher hit today's cap ($2.00). It will resume tomorrow, or raise the cap. | الباحث وصل حد اليوم (٢٫٠٠$). يرجع بكرة، أو ارفع الحد. |

Loading never shows a spinner: a skeleton row with a stepped shimmer (4 frames), and the planet pulse.

## 5. Motion and performance budgets

- Brand motion only (BRAND §6), all `steps()`; nothing animates paint-heavy properties (only `transform`/`opacity`).
- At most one orbit layer animating per screen; all motion off under `prefers-reduced-motion` and the in-app setting.
- Input to first visual response < 100 ms; thread switch < 100 ms for 2,000 messages (virtualized, P1.5-F2);
  streamed text paints within one frame of arrival (P1.5-F1).

## 6. Build order (Frontend tasks, against typed mocks first; wiring follows backend)

1. **UX-1 Shell + galaxy rail + header KPI + stop-all button** (mock bots from mockBridge; real data in Phase 2).
2. **UX-2 Pixel sprite kit**: Suhail (idle/thinking), 5 planets, comet, Sadu tile, starfield as inline SVG/CSS
   components, all crisp at whole-number scales, reduced-motion aware.
3. **UX-3 Thread polish**: message chips (tokens, cost, latency), pixel caret, collapsed tool rows, run state line.
4. **UX-4 Run panel / Activity view** from `run.event` stream.
5. **UX-5 Command palette** (`Ctrl+K`) + keymap.
6. **UX-6 Empty/error states** in Suhail's voice, both languages.
7. **UX-7 Visual snapshot refresh** (P0-Q3 baselines updated deliberately, both themes, 360 + 1280, both languages).

Skills: `frontend-design` + BRAND.md for app screens; `design-taste-frontend` (taste-skill, anti-slop) for the landing page
(P5-F3) and as a review lens; `web-design-guidelines` and `accessibility` to review every UX PR.

Each task: Vitest + Playwright, lint rules (no inline literals, no physical left/right), contrast from BRAND §3.
