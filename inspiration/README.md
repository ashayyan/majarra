# Inspiration

This folder records what the reference sites and designs do. It is not Majarra's design. Every file
breaks one part of the work down (fonts, colours, motion and so on) into numbered observations taken from
real references. Each observation has a source and a note on what Majarra could take from it.

The [selected references](../our-brand/sources.md) informed the [desktop redesign](../design-redesign/README.md).
The public design notes identify sources by URL and observation ID. Third-party screenshots,
raw site captures, and the local gallery assembled from them are not application assets.

In the original research workspace, open `../references.html` by
double-clicking it (no server needed — plain `file://`), browse the numbered options by topic,
bookmark what fits, mark picks Keep or Avoid with notes, then **Export Markdown** to hand the picks to
whoever writes `our-brand/`. Picks persist in the browser's localStorage (`majarra.design-picks.v1`).
If the research markdown or images change, regenerate the catalog data with
`node inspiration/catalog/build.mjs` from the repo root — it rewrites `inspiration/catalog/data.js`
and re-mirrors the referenced images into `research/refs/`.

## The brief this research serves

- Redesign the whole app, from A to Z.
- Simple, arty, with a lot of visualisation.
- Good onboarding.
- Opening the app shows a dashboard of stats and the important things first.
- Connect GitHub and see what your repos are doing.
- Drop the pixel-art idea. Keep the solar idea: you are the sun, each bot is a planet, the galaxy is the team.
- Unchanged from the current app: Arabic first, right to left, a Windows desktop app (Electron), every
  visible string follows `docs/ARABIC.md`.

## Files

| File | What it covers |
|---|---|
| [sources.md](./sources.md) | Every reference, with the one thing worth taking from each |
| [fonts.md](./fonts.md) | Typefaces, pairings, scale, Arabic options |
| [colors.md](./colors.md) | Palettes, accent rules, dark and light surfaces |
| [shapes.md](./shapes.md) | Corners, borders, shadows, grain, grids, geometric motifs |
| [characters.md](./characters.md) | Mascots, bot identities, illustration styles |
| [motion.md](./motion.md) | How the interface moves: timing, easing, feedback, reduced motion |
| [animation.md](./animation.md) | Set pieces: hero scenes, generative fields, reveals, living logos |
| [galaxy.md](./galaxy.md) | The sun, planets and orbits as a visual system |
| [dashboard.md](./dashboard.md) | The home dashboard: layout, KPI cards, panels |
| [visualization.md](./visualization.md) | Charts and data drawings |
| [ui.md](./ui.md) | Components: nav, buttons, cards, chips, panels |
| [ux.md](./ux.md) | Information architecture, flows, trust and control |
| [onboarding.md](./onboarding.md) | First run and setup |
| [github.md](./github.md) | Connecting GitHub and showing repo activity |

## Raw material (local research workspace only)

- `_sources/` has one evidence file per URL the owner supplied (fonts and colours read from the live CSS
  where possible), screenshots in `_sources/img/`, and `_sources/INDEX.md`. The capture scripts are in
  `_sources/tools/` (`node capture.mjs [slug]`, Playwright).
- `_taste/` has extra references found with the Taste Engine (galaxy websites, agent-app screens,
  GitHub connection flows, onboarding flows, star charts, Arabic lettering), saved in `_taste/img/`, plus the
  ui-ux-pro-max output (`uupm-*.txt`).

## How to read an observation

```
### CO-04 Pastel planets on aubergine
Source: Dribbble 27521700 (FlowDesk) · image: _sources/img/dribbble-saas-dash-27521700-shot.png
What it is: ...
For Majarra: ...
```

The IDs (`FO-`, `CO-`, `SH-`, `CH-`, `MO-`, `AN-`, `GA-`, `DA-`, `VI-`, `UI-`, `UX-`, `ON-`, `GH-`) stay
stable so the catalog can refer to them ("I want CO-04 with MO-02").

Hex values marked *CSS* were read from the site's stylesheet. Values marked *sampled* were picked from a
screenshot and are approximate.
