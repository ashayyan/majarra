# Characters

**Owner's picks:** CH-02 A logo that thinks · CH-08 Engraving and woodcut ·
CH-11 Luminous particle bodies.

Bots are celestial bodies, not mascots. Identity comes from a fixed planet
rendering + name + role — never a face, emoji or generic blob.

## Proposed decisions (shown in the prototype)

| Bot | Arabic | Role | Planet | Cue colour (dot) |
|---|---|---|---|---|
| Atlas | أطلس | Research | turquoise stipple | muted turquoise |
| Mira | ميرا | Code | apricot, banded, ringed | ochre |
| Noura | نورا | Writing | terracotta stone | terracotta |
| Sahil | ساحل | Review | blue lunar | lunar blue |

- The same planet colour is the bot's dot everywhere: feed rows, roster,
  needs-card, miniatures. Colour + name always appear together — never colour
  alone (non-colour fallback is the written state word).
- "A logo that thinks" applies to the whole mark: the engraved sun is the
  Majarra mark; its rays are the only decorative identity element.
- Engraving/woodcut is the rendering register for all bodies: curved latitude
  hatching, stipple, terminator shading — dimensionality through line, not
  gradients or gloss.

## State cues on a planet

*Shown* = implemented in the prototype; *proposed* = documented direction not
yet built.

| State | Local cue | Duration | Fallback | Status |
|---|---|---|---|---|
| idle | pips visible; muted dot; very slow wander | — | label "idle" | shown |
| reading | fine scan line sweeping the planet, plus a one-shot sweep when work starts | ~2.8 s loop / ~350 ms cue | label "reading" | shown |
| writing | three short strokes drawing in a staggered rhythm beneath the planet | ~2.4 s loop / ~350 ms cue | label "writing" | shown |
| checking | a small tick lands beside the planet | ~350 ms, once | label state word | shown |
| thinking | three staggered luminous beads orbiting slowly just outside the pips | ~4.8 s loop | label state word | shown |
| running | periodic tick beside the planet; cursor live in Focus | ~2.6 s loop | label "running" | shown |
| handing off | comet head with a fading tapered trail travels the drawn arc to the receiving planet; finite ripple at target | ~620 ms + ~380 ms | feed row + aria-live text | shown |
| awaiting approval | thin dashed warm ring around planet, steady (no flash); Needs-you card; no Pause pill in Focus — the gate cannot be bypassed | until resolved | label "awaiting approval" | shown |
| completed | +1 engraved pip in the trail, counters tick once | ~240 ms | count + feed row | shown |
| paused | planet dims to ~45% opacity; chain stops at its step | until resumed | label "paused" + feed note | shown |
| error / offline | dashed ring in warn/ink + state word; no shake | until resolved | label | proposed |

## Guidance

- Bots never nag. An awaiting-approval bot holds its ring and its card; it
  does not pulse, bounce or message repeatedly.
- Handoff is the only long-distance body movement; everyday motion is a
  bounded few-degree wander along the planet's own orbit (working bodies
  wander more than resting ones; awaiting and paused stay anchored). Planets
  never chase, celebrate or cover their labels.
- "Particle bodies" (CH-11) is reserved for a future birth/dissolve moment
  (first bot added, bot removed) — guidance only, not in the prototype.
