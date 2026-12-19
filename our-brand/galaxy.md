# Galaxy

**Owner's picks:** GA-01 Luminous: light and particles · GA-03 Stipple and
print · GA-04 Star map and constellation lines · GA-09 Orbits.
Supporting animation picks: AN-01 Constellation field · AN-04 Aurora drift ·
AN-07 Orbiting bodies · AN-10 Engraved sunburst.

The sky is the home view and the brand image. It is an engraved astronomical
plate that *lives*: the sun slowly turns, planets wander a few degrees along
their orbits, and working bodies carry small per-state cues — closer to a
star atlas with a heartbeat than to a screensaver.

## Proposed decisions (shown in the prototype)

- **The sun is you.** A luminous gold engraved disc (core r ≈ 44, engraved rays
  to ~84 on the 860×430 stage) — always the largest, brightest body. ~100
  hairline rays of varied length plus a faint double corona.
- **Four planets, four fixed textures** — muted turquoise stipple (Atlas),
  apricot banded ochre with a true near/far-arc Saturn ring (Mira), warm
  terracotta stone (Noura), blue lunar (Sahil). All shading faces the sun;
  lit/terminator split is drawn, not a flat fill.
- **Orbits are the grid.** Thin tilted ellipses (rx 165/260/350/407, tilt −12°),
  centred on the sun. Bodies wander a few degrees along their own ellipse from
  a fixed home angle — bounded, slow, never chasing the pointer. One or two
  short glints ride the orbit lines (~14 s/19 s).
- **Dust follows orbits.** Seeded stipple particles denser near the orbit
  lines; a few constellation threads and four-point stars carry the field to
  the edges. Deterministic seed: the sky never re-randomises on redraw.
- **Light mode is a day atlas**, not an inversion: pale paper, ochre sun,
  ink-dark stars and paths, planets still dimensional.
- **Labels are buttons.** Each planet has a real, stable click target (name +
  state) that opens Focus. No floating tooltips, no faces, no emoji.

## Behaviour contract

| Rule | Decision |
|---|---|
| Idle sky | Quietly alive: rays rotate ~60 s, corona breathes ~7 s, planets wander bounded arcs, short glints ride two orbits. Working bots wander more; paused/awaiting stay anchored. No twinkle, no data on timers. |
| Work happens | One short activity cue per state (~350 ms), one hand-off comet with a fading trail (~620 ms) + ripple (~380 ms), one number transition (~240 ms) — then rest. |
| Growth | Engraved pips accrete around a planet **per completed unique task only** (cap 12 drawn; exact count shown in Focus). No growth inferred from spend, runtime or token volume. Long-term guidance: one enduring mark per completed milestone — stable targets, carried across days. The prototype's pips are a demo fixture and reset on reload. |
| Hidden tab | `visibilitychange` settles the in-flight step instantly and stops the chain — nothing accumulates or replays on return. |
| Reduced motion / motion off | Result state applies instantly — no travel, no ripple, identical feed rows and totals. Motion toggle flips `data-motion="off"`, which kills all CSS animation/transition too. |

## Not for

- Real-time status dashboards at a glance (the sky rewards attention, not
  scanning) — that is what the KPI band and feed are for.
- Many bots: the field is designed for ~4; beyond that use the roster, don't
  shrink the planets.
- Empty/zero state: a sky with no planets is the brand at rest — keep the sun,
  orbits and stars; add nothing.
