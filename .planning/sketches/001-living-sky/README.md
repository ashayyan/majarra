# 001 — Living sky

An offline interactive design concept for Majarra: the team of bots rendered as
a small solar system around a sun that is you. Astronomical-observatory art
direction meets an editorial productivity app.

**Open `index.html` in a browser.** Everything runs from `file://`; nothing is
fetched. Defaults to Arabic + dark. Query params for direct states:
`?lang=en&theme=light`, `?motion=off`.

## Views (no winner chosen)

- **A · Sky** — the planet field. Four bots on tilted engraved orbits around
  the sun, live state under each name, a right-hand feed ("Needs you" +
  "Recent activity", rows link into Focus), a slim three-stage **workflow
  tracker** (Research → Write → Review, gold progress line, steps link into
  Focus) and a KPI band (done, tokens, cost vs daily cap, 7-day bars + real
  sparklines, GitHub mini). Every band cell is a button into the matching
  detail view.
- **B · Focus** — three panes per bot: roster, work thread (task source,
  instructions, controls), and a simulated live work screen. Growth note shows
  completed tasks and engraved trail pips.
- **Usage** — 7-day comparative lines (tasks *or* tokens vs cost via a
  Tasks/Tokens segment, each indexed to day one = 100), annotated, per-bot
  breakdown, daily cap.
- **GitHub** — simulated repo card, 12-week contribution heatmap, PR list.

## Ambient motion (no input needed)

The scene is alive by default: sun rays rotate one turn per ~60 s, the broad
corona breathes (~7 s), short glints ride two orbit lines, and each planet
wanders a few degrees along its real tilted orbit on a shared ~30 fps clock.
Working bots wander more; awaiting-approval and paused bots stay anchored.
Per-state loops inside each planet: Atlas thinks (three orbiting beads),
Noura writes (staggered strokes), reading sweeps a scan line, running shows a
periodic tick. Pointing at or focusing a planet/label freezes only that body;
the whole layer parks when the scene is offscreen, on another view, behind
the dialog, on a hidden tab, during an event chain, or with motion off — the
rAF loop stops entirely once everything settles home. The masthead control
says "Pause motion" / "Resume motion" (localized) and reports a system-level
reduced-motion preference.

## Interaction contract

- **Next event** runs a deterministic hand-off chain: Atlas finishes research →
  Noura writes → Sahil checks. Each step plays a short activity cue (~350 ms:
  scan sweep / growing strokes / landing tick), then a hand-off comet with a
  fading tapered trail (~620 ms) and a finite ripple (~380 ms); each counted
  step lands a feed row with its own task number and a ~240 ms number
  transition — then back to the ambient baseline. Each completed step also
  advances the workflow tracker (`#<task> · n/3`) and gives the receiving
  planet a small forward settle. A paused bot **stops the chain at its own
  step** (feed note, nothing counted, tracker frozen with a warn mark); the
  next trigger resumes from there — steps are never skipped or
  double-counted.
- **Review** opens a native `<dialog>`: source, action, scope, reversible demo
  approve/decline. Escape leaves the request undecided; declining marks the PR
  "not opened" (it never existed — never "closed"); the gate cannot be
  bypassed by "Pause work" (Mira shows Review, not Pause, while pending).
- **Pause work** (Take control) freezes the selected bot — see chain stop
  above.
- One `aria-live="polite"` status line announces outcomes. Motion toggle
  (`data-motion="off"`, kills all CSS animation) and `prefers-reduced-motion`
  settle every step instantly with no travel; a hidden tab settles the
  in-flight step and stops the chain — no burst on return.
- Theme / language / motion persist via `localStorage` (`majarra.livingsky.v1`).

## Sample data

All numbers are fixtures (4 bots, 24 tasks today, 126,000 tokens, $4.20 of a
$10.00 cap, six days of history). Nothing calls an API; GitHub data is a local
simulation and marked as such.

## Captures

Rendered screenshots live in [`../../../our-brand/preview/`](../../../our-brand/preview/)
— `sky-dark`, `sky-light`, `sky-ar`, `focus`, `usage`, `github`, `handoff`
(mid-transfer comet) and `mobile`. `living-sky.mp4` is an ~11 s recording of
the real prototype: ambient motion, then a full event chain.
