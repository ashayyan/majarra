# Animation

**Owner's picks:** AN-01 Constellation field · AN-04 Aurora drift ·
AN-05 Glyph wave · AN-07 Orbiting bodies · AN-10 Engraved sunburst.

Animation ≠ motion. Motion moves state; animation is the ambient illustration
register. The sky carries a small set of **slow, bounded ambient loops** —
enough to feel alive from the first second, quiet enough to forget.

| Pick | How it is used | Animated? |
|---|---|---|
| AN-01 Constellation field | Dotted constellation threads + four-point stars painted once into the sky | No — still field, never twinkles |
| AN-04 Aurora drift | Two low-opacity washes (teal, violet) behind the scene | No — painted gradients, no drift |
| AN-05 Glyph wave | (Guidance) reserved for text-level detail moments — e.g. brand wordmark shimmer in a future loading/empty state | Not in prototype |
| AN-07 Orbiting bodies | Bodies wander a few degrees along their own ellipse (13–21 s cycles); short glints ride two orbit lines; a hand-off is the only long travel | Yes — bounded ambient wander |
| AN-10 Engraved sunburst | The sun: ~124 engraved rays rotate one turn per ~60 s; broad corona breathes opacity .78→1 / scale .97→1.05 over ~7 s | Yes — slow, soft |

## Proposed decisions

- **Living celestial plate:** the art still reads "engraved astronomy print",
  so ambient motion stays inside the engraving — thin lines rotating, a glow
  breathing, bodies sliding along their own orbit lines. Shimmer, hatch
  movement and text animation would break the print; those stay still.
- **Ambient discipline:** loops are few and slow (60 s rays, 7 s corona,
  13–21 s wander); nothing pulses fast, nothing covers labels, and pointing at
  a body or hiding the scene freezes it. All ambient loops pause together via
  `.sky-paused`, and the rAF drift loop stops scheduling entirely once bodies
  have settled home — reduced motion means *static, no frames*.
- **One-time intro:** on first paint the scene may draw itself in briefly
  (guidance: ≤ 600 ms, once per load, skipped under reduced motion).
- **Event cues remain finite:** the hand-off comet (glowing head, fading
  tapered trail, ~620 ms), ~350 ms activity cues, ~380 ms ripple — then back
  to the quiet baseline; see [motion.md](motion.md).
- **Where animation could return later (guidance, not built):**
  a dawn/dusk transition when switching themes; AN-05 glyph wave confined to
  a loading wordmark.
- Never: twinkling starfield, pulsing halos at attention speed, particle
  storms, parallax on scroll — they contradict "the sky rests".
