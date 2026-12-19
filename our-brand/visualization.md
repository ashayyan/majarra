# Visualisation

**Owner's picks:** VI-01 Waffle dot chart · VI-03 Arc gauge with ticks ·
VI-04 Hatched bars · VI-05 Stacked bars in pastels · VI-10 Diverging lines
with an annotation · VI-15 Progress bars on cards · VI-20 Generative field as
a status display.

## Proposed decisions (shown in the prototype)

| Where | Grammar | Pick |
|---|---|---|
| Cost vs daily cap | **Arc gauge with tick marks**; fill in gold, value `$x.xx / $10.00` printed inside | VI-03 / DA-09 |
| 7-day completed | small solid bars + printed day values (units always written) | VI-15 |
| Usage view | **Two comparative lines** (tasks *or* tokens — via localized segment — vs cost) each **indexed to day 1 = 100**, annotated last point, with a sr-only data table as text alternative | VI-10 |
| Band sparklines | real 7-point area-fade lines (gold tasks, turquoise tokens; 6 days + today) with endpoint dot, next to the delta — never decorative-only | — |
| Per-bot breakdown | horizontal bars (ink, gold for the selected bot) with exact numbers | VI-04/15 |
| Contribution grid | stepped ink-level heatmap (GH-05) | VI-01-adjacent |
| The sky itself | **generative field as status** — the scene is the status display | VI-20 |

## Rules

- **Indexed comparatives:** different units (tasks / cents) are only ever
  compared indexed to 100 or on clearly separated scales, with units and a
  text alternative. The band shows 7-day mini bars; the GitHub view shows the
  full 12-week grid — two different windows, each labelled.
- Annotation > legend (VI-10/DA-13): mark the interesting day on the chart.
- Exact values accompany every visual — a chart is evidence, not a vibe.
- Not for: donut charts, 3-D, animated chart entrances, sparklines without
  units.

## Picks held as guidance (not yet built)

VI-01 waffle for per-bot share-of-tokens; VI-05 pastel stacked bars for
cost-per-bot over time — only if the Usage view needs a second depth.
