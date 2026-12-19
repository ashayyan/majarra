# Majarra / Living sky

> Archived concept, with simulated activity. The [Ember redesign](../design-redesign/README.md) supersedes the palette, logo, illustration and analytics treatments here. The study is preserved for comparison.

> **Work leaves a trace. The sky rests when the team rests.**

A design concept for Majarra: your team of AI bots rendered as a small solar
system — an astronomical observatory meets an editorial productivity app.
Calm, luminous, accumulated. The sun is you; each bot is a planet with its own
texture, orbit and trail of engraved pips marking completed work.

## Review it

Open the offline prototype — no server, no build:

- **Prototype:** [`../.planning/sketches/001-living-sky/index.html`](../.planning/sketches/001-living-sky/index.html)
  (double-click; runs over `file://`, defaults to Arabic + dark, `?lang=en&theme=light` supported).
  The sky moves on its own — rotating rays, breathing corona, planets
  wandering their orbits, per-state cues (Atlas' thinking beads, Noura's
  strokes); **Next event** plays the hand-off chain. The masthead motion
  control pauses/resumes it and honors `prefers-reduced-motion`.

Screenshots (captured from the prototype, Chromium):

| | |
|---|---|
| ![Sky — dark](preview/sky-dark.png) | Sky, dark, English |
| ![Sky — light](preview/sky-light.png) | Sky, day atlas, English |
| ![Sky — Arabic](preview/sky-ar.png) | Sky, dark, Arabic RTL |
| ![Focus](preview/focus.png) | Focus — roster / thread / live screen |
| ![Usage](preview/usage.png) | Usage — indexed 7-day lines + cap |
| ![GitHub](preview/github.png) | GitHub — contribution grid + PR states |
| ![Hand-off](preview/handoff.png) | Mid hand-off — comet trail between planets |
| ![Mobile](preview/mobile.png) | Mobile, Arabic RTL (full page) |
| ▶ [`living-sky.mp4`](preview/living-sky.mp4) | ~11 s screen recording — ambient motion + one full event chain |

## Reading the docs

Every topic doc separates two kinds of statement:

- **Owner's picks** — the 56 reference IDs explicitly selected from the design
  research (see [sources.md](sources.md)). These are decisions.
- **Proposed decisions** — how this concept combines them: palettes, type
  choices, motion rules, layout contracts. These are proposals for review,
  not yet ratified.

The prototype demonstrates the proposed decisions; the docs also cover picks
the prototype does not show yet, marked as *guidance*.
