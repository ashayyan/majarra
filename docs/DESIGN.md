# Design

How the app is laid out and how it behaves. Values and parts: [STYLE.md](./STYLE.md). Identity: [BRAND.md](./BRAND.md).
The approved spec is `docs/superpowers/specs/2026-12-24-living-planets-design.md`, from the prototype in
`docs/design/v3-prototype/`. This page says what holds for every screen after it.

## 1. Who and what for

Someone who pays for one or more AI tools and is not a developer. They say what they want, see that it is happening,
approve the risky step and get the result. At any moment they can see who is working, who needs them and what came out.

## 2. Principles

1. **One thing to do next.** At most one primary button in a view.
2. **Show the next step, fold the rest.** Defaults that work; rare choices under "More options", one fold deep.
3. **Quiet around, clear inside.** Space and lightness before borders.
4. **State in words, next to the thing.** On the bot, the row or the step, not in a panel of its own.
5. **Same thing, same place, same name.**
6. **Nothing is lost.** A control that moves stays reachable, by pointer and by keyboard.

## 3. Layout

| Window | Sidebar | Work panel |
|---|---|---|
| from 1100px | 268px column | beside the chat, 440px, from 360 to 720 |
| 760 to 1099px | gives its place to an open panel | in the sidebar's place |
| under 760px | a drawer | covers the screen |

Everything works at 360px and at 200 percent zoom.

- **Sidebar:** search, New chat, *Needs you* when something does, bots, rooms, recent chats, then the other places and
  Settings. Last, the plan most in use and when it resets.
- **Title bar:** the bot's planet, the chat, its state, the panel switch. Stop all shows while something runs;
  `Ctrl+Shift+.` always works. The window's own title bar stays, made dark by Windows.
- **Work panel:** Plan, Browser, Files, Changes, Terminal. A tab shows only when it has something in it.
- **Composer:** one component on Home, in chats and rooms, and in the ask bar.
- **Ask bar:** a window of its own, as tall as what is in it: words, then an item, files or an answer.

## 4. Approvals

- An approval is docked to the composer, never a dialog. It names the bot and shows the exact command, amount or recipient.
- The button says what happens. The keyboard starts on Deny, and `Enter` never decides, so a key still held from typing
  approves nothing.
- "Always allow" appears only for low-risk actions. The main process decides what is low risk; the page only asks.

## 5. Limits and money

Runs on a plan show how much of the plan is left and when it resets. Only engines on an API key show money.
A daily cap stops the run, and the words say which cap it was.

## 6. Settings

- A setting exists only if a real person would change it. Otherwise it is a good default.
- A choice made while working, such as the model or when to ask, sits with the work and not in Settings.
- If it needs a paragraph, it is renamed or split until a label and one line are enough.
- Delete comes last in its group and asks once.

## 7. Every screen has these states

Loading, empty, a lot, very long names, failed with a way to try again, offline or missing in an older main. An empty
screen says what will be here and offers the one step that fills it.

## 8. Accessibility

- WCAG 2.2 AA. Text 4.5:1, control edges 3:1, targets 24px or more, focus always visible.
- Everything works from the keyboard. No single key sends, pays or approves by accident.
- Every icon button has a name. State changes are announced politely, approvals at once.
- Forced colours and reduced motion are supported, not just tolerated.
- `pnpm smoke` runs axe on the main views. That is not a test with people; one with five is still to be done.
