# Motion

**Owner's picks:** MO-04 Steps that check themselves in · MO-09 Numbers that
grow · MO-10 Drawn connector lines · MO-11 Blinking cursor.

Movement is evidence, not decoration. The scene breathes quietly on its own —
a living plate, not a screensaver — and gets louder only when work completes,
hands off, or asks for you. At most one or two things move at once above the
ambient baseline.

## Proposed decisions (shown in the prototype)

### Ambient layer (no input needed)

The sky is alive from the first second, all bounded and slow:

| Element | Motion | Period |
|---|---|---|
| Sun rays | one full rotation, hairline group only | ~60 s |
| Broad corona | gentle breathe — opacity .78→1, scale .97→1.05 | ~7 s |
| Orbit glints | one short bright segment travelling along two ellipse paths | ~14 s and ~19 s |
| Planets | bounded wander along their real tilted orbits (≈3–9° of arc), one shared rAF clock at ~30 fps | 13–21 s each |
| Per-state cues | thinking = three staggered beads orbiting the planet (~4.8 s); reading = fine scan sweep (~2.8 s); writing = short strokes drawing rhythm (~2.4 s); running/handoff = periodic tick; awaiting approval = steady dashed ring, anchored (no spin, no nagging) | — |
| Receiving a hand-off | a few-px drift toward the sun + one finite expansion (~700 ms) | once |

- Working bots wander more than resting ones; awaiting-approval and paused
  bots stay anchored — no nagging.
- Pointing at or focusing a planet/label freezes only that body (targets
  never run from under the pointer); labels and the mobile key never move.
- Everything freezes during an event chain so comets land exactly, and the
  whole ambient layer parks when the scene is offscreen, on another view,
  behind the modal, on a hidden tab, or with motion off — and the rAF loop
  fully stops once settled (no idle frames).
- Hatches, text, the starfield and the counters never animate; no data moves
  on timers.

### Event choreography ("Next event")

One event = one salient move + one number settle, then rest:

| Step | What moves | Duration | Numbers |
|---|---|---|---|
| Activity cue (read / write / check) | one short local mark on the planet — scan sweep (Atlas), growing strokes (Noura), landing tick (Sahil) | ~350 ms | — |
| Hand-off (Atlas → Noura, Noura → Sahil) | glowing comet head on a drawn curved trail + finite ripple at target | comet ~620 ms, ripple ~380 ms | — |
| Completion (each step end) | +1 pip, state word changes | ~150 ms | done / tokens / cost tween ~240 ms |
| Gap between steps | nothing | ~220 ms | — |

- Steps check themselves in (MO-04): each counted step lands as a feed row
  with bot, action and token/cost delta at the same instant the number moves.
- Numbers grow (MO-09): counters tween to the new value once (~240 ms) — they
  never run continuously and never re-roll.
- Drawn connector lines (MO-10): the comet path is the orbit-thread motif
  reused as an action trail; it is drawn once per hand-off, then gone.
- Blinking cursor (MO-11): the live work screen ends on a block cursor
  (1.1 s stepped blink) — the only looping element in the product, and only
  while a bot is actually active.

### Global motion rules

| Rule | Implementation |
|---|---|
| Reduced motion / Motion toggle off | `data-motion="off"` kills every CSS animation/transition and the chain finalises each step instantly — same feed rows, task numbers and totals, no travel, no tweens. In-flight rAF travel is cancelled when the toggle flips; the drift loop stops scheduling frames once bodies have eased home. The control states "Pause motion" / "Resume motion" (AR: إيقاف/استئناف الحركة) and visibly reports a system-level reduced preference instead. |
| Hidden tab / offscreen / other view / modal | `visibilitychange` settles the in-flight step instantly and stops the remaining chain — no burst on return, no double counting. The ambient layer parks via `sky-paused` (all scene loops freeze) and resumes gracefully on return. The reduced-motion media query is also watched live. |
| Loops | Ambient loops are only the six above plus the work-screen cursor blink (1.1 s, only while the selected bot is active — never on paused, idle or awaiting-approval). No starfield twinkle, marquee or auto-advance. |
| Interruption | A paused bot **stops the chain at its own step**: a feed note is written, nothing is counted, and downstream steps wait — the next "Next event" resumes from the stopped step, so prerequisites are never skipped or double-counted. |
| Bursts | Real events arriving together are combined into one move + one settle (guidance; prototype simulates one at a time). |

## Durations

`activity cue ~350 ms` · `comet ~620 ms` · `ripple ~380 ms` ·
`number tween 240 ms` · `state/opacity changes 150–300 ms` · `step gap 220 ms`
· `receive settle ~700 ms`.
A full three-step chain settles in ~3.5 s; the longest single move is ~1 s.
Ambient periods: rays 60 s · corona 7 s · glints 14 s/19 s · wander 13–21 s ·
thinking beads 4.8 s · scan 2.8 s · write strokes 2.4 s · work cursor 1.1 s.
