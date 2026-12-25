# Brand

Living planets, approved by the owner on 2026-12-24. Values: [STYLE.md](./STYLE.md). Screens: [DESIGN.md](./DESIGN.md).
The two earlier looks, pixel art and a warm orange one, are gone: both decorated the interface.
`docs/brand/` keeps the first one for the record.

## 1. Idea

You are the sun. Each bot is a living planet around you, and how the planet moves says what the bot is doing.
The interface around them is quiet and grey, so the colour you see is always a bot.

## 2. What Majarra is not

- Not a sci-fi app: no neon, no robots, no glowing gradients, no starfield behind the work.
- Not a game: no pixel art, no streaks, no countdowns.
- Not a dashboard: numbers show where they help a decision, and nowhere else.

## 3. Colour

- Four greys carry the interface.
- A planet's colour belongs to its bot. It tints that bot's own chat and nothing else.
- Sun yellow means "this needs you". It is never decoration, a highlight or a button.
- There is one theme, and it is dark.

## 4. The mark

A sun low on the left, one ice blue planet on its orbit, on a night tile so it reads on light and dark taskbars.

- It is drawn by code in `apps/desktop/main/src/icon-art.ts`, with its own places for 16, 20, 24 and 32 px.
  `node apps/desktop/main/scripts/make-icons.mjs` writes `apps/desktop/main/build/` and `site/assets/logo.svg`;
  a test fails when those files and the code differ. Nobody edits the pictures by hand.
- Its colours come from `apps/desktop/main/src/look.ts`, which a test holds to the app's tokens.
- The name is set in Mona Sans, "Majarra", never in capitals.

The tray wears the mark in four shapes, so the state does not rest on colour. The tooltip says it in words.

| Tray | Shape | Tooltip |
|---|---|---|
| Nothing runs | sun, orbit, planet | Majarra is open in the background |
| Something runs | the sun moves to the middle and the planet leaves a broad, bright trail most of the way round it | Majarra is working |
| Routines are paused | two bars | Majarra, routines are paused |
| A question waits | an eclipse: a dark planet in a yellow ring | Majarra needs you |

When several are true, the one that needs you wins, then working, then paused.

## 5. Voice

- Result first, then only what the person needs to trust it.
- Plain words, short sentences, sentence case. No emoji, exclamation marks, middle dots or em dashes.
- A button says what happens: "Run command", not "OK". An error says what happened and what to do.
- One word for each thing: bot, planet, room, routine, daily cap.
