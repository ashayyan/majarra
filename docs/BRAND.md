# Majarra (مجرة) Brand v0.2

> Historical proposal. For the desktop redesign use the [Ember identity](../design-redesign/brand/ember.md) and [design decisions](../design-redesign/research/design-interview.md). The palette, mark and pixel typography below are not the current desktop specification.

Status: proposed 2026-12-14, replaces v0.1 (2026-12-10). Owner: Frontend.
Why v0.2: the owner's review of the running app (2026-12-14) found "too much detail everywhere, huge buttons and
huge settings", and the pixel treatment reads as "AI slop". Pixel art stays our idea; it moves from the whole
interface to a few brand moments. Tokens live in [STYLE.md](./STYLE.md); screen behaviour in [DESIGN.md](./DESIGN.md).
Visual reference: `docs/brand/brand-board.html` (still v0.1; redrawn in UX-8).
Code comments that cite "BRAND.md §N" point at v0.1's numbering, kept in [brand/BRAND-v0.1.md](./brand/BRAND-v0.1.md)
until UX-8 updates them.

## 1. Idea

You are the sun. Each bot is a planet with its own orbit. Work moving between bots is a comet.
Mood: a warm Arabian desert night. Calm, capable, quiet. The interface is a well-made tool; the pixel sky is
the one place it shows character.

## 2. What Majarra is not

- Not a neon or purple sci-fi app, not robots, not glowing gradients.
- Not a retro game UI: no pixel fonts in menus, no chunky borders on every box, no bevelled buttons.
- Not a dashboard of numbers: cost is visible when it matters, not shouted on every screen.

## 3. Suhail (سهيل)

- Canopus, the star people of the Peninsula navigate by. A guide, not a mascot.
- Appears in: the app mark, empty states, onboarding, the morning brief, and when something waits for the person.
  Never as decoration on a working screen.
- Voice: result first, then only what you need to trust it. Short sentences, no emoji, no exclamation marks,
  no corporate apology. Arabic follows [ARABIC.md](./ARABIC.md) (فصحى مبسطة, نحن, تعذّر + masdar).

## 4. Pixel art: where it lives

| Allowed | Not allowed |
|---|---|
| The app mark (Suhail as the sun) | Pixel fonts for labels, buttons, keycaps or header numbers |
| Planet avatars for bots (16 × 16 art, shown at 20 or 32 px) | Pixel square bullets before headings |
| The galaxy scene on Home (one per app, can be hidden) | Sadu strips across the header or between sections |
| Empty states and onboarding (Suhail, dunes, one comet) | 4px borders and hard drop shadows on cards |
| The comet when a task moves between bots | Stepped animation on buttons, menus or panels |
| The big number on the Usage tile (Jersey 10) | Starfield behind working screens |

Art rules from v0.1 stay for what remains: 1 art pixel = whole-number CSS scale, `image-rendering: pixelated`,
lit from the top-left, two-step dither, colours from the `--art-*` set, everything drawn from scratch.
Sadu is kept for onboarding and the website only, at low opacity.

## 5. Colour, in one paragraph

Warm night neutrals (no indigo), cream text, and **one gold accent** for the thing to do next and the thing
waiting for you. Oasis green means running, ember red means stop or failed, sky blue means information.
Planet colours (sky, oasis, rose, gold, ember) belong to the bots and are never reused as UI decoration.
Full values and contrast in STYLE.md §1.

## 6. Type, in one paragraph

IBM Plex Sans Arabic for everything you read and press; Readex Pro for titles; Pixelify Sans only in the
wordmark «مجرة MAJARRA»; Jersey 10 only for the hero number on Usage. Arabic is never set in a pixel font.
Western digits by default, Arabic-Indic as a setting. Sizes in STYLE.md §2.

## 7. Logo

Pixel Suhail as the sun with a dotted orbit and one sky moon. Wordmark «مجرة» in Readex Pro 700, "MAJARRA" in
Pixelify Sans gold, used together only on the welcome screen, About and the website. Inside the app the mark
alone sits at the top of the sidebar.

## 8. Verified / not verified

- Verified 2026-12-14: contrast of every STYLE.md text token on bg, surface and raised, both themes
  (script in the same session as `docs/brand/contrast.py`'s formula).
- Carried from v0.1: font tests for Jersey 10 at 24 px and up on Windows (docs/brand/font-test/).
- Not verified: the redrawn brand board, a screen-reader pass, a usability test with five people (DESIGN.md §7).
