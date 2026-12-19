# Visualisation

Charts and data drawings seen in the references, with the Majarra data each could carry. The owner asked
for "a lot of visualisation", so this file is deliberately broad.

## Charts from the references

### VI-01 Waffle dot chart
Source: Dribbble 27539233 (`_sources/img/dribbble-saas-admin-27539233-shot.png`). A grid of about
35 dots; the red bottom row shows "73 % successful deals".
For Majarra: one dot per task today, filled in each bot's colour. Bots as countable stars.

### VI-02 Funnel drawn as a stream
Source: Dribbble 27813493 (`_sources/img/dribbble-saas-crm-27813493-shot.png`). Layered blue bands narrow
from Registered to Converted, with percentage pills sitting on the stream.
For Majarra: tasks flowing from asked, to running, to waiting for you, to done.

### VI-03 Arc gauge with ticks
Source: Dribbble 25742359. A semicircular tick meter, "68 %" in the middle.
For Majarra: spend against the daily limit, as an instrument dial.

### VI-04 Hatched bars
Source: Dribbble 25742359 (solid and striped black bars alternate).
Series told apart by pattern, which also works without colour.

### VI-05 Stacked bars in pastels
Source: Dribbble 27521700 (monthly stacked bars with fat rounded ends and gaps; tooltip legend
"Search 12 / Social media 20 / Partnerships 5").
For Majarra: tokens per day, stacked by bot, each bot in its planet colour.

### VI-06 One highlighted bar
Source: Dribbble 27539233 (black bars, the current month in red).
Today stands out from the history.

### VI-07 Calendar heatmap
Source: Dribbble 27470211 (hour × day grid in blue and lime levels, "June 1–13", 2–7 PM).
For Majarra: when the bots work, by hour. Also GitHub's own contribution grid (see [github.md](./github.md)).

### VI-08 Stacked area
Source: Dribbble 27470211 (two series, blue and lime, legend in the tooltip).

### VI-09 Radar chart
Source: uxis-company (a radar chart is the only graphic in the hero, and animates in on scroll).
For Majarra: a bot's profile (speed, cost, tasks, approvals asked) as a shape. Each planet gets a
fingerprint.

### VI-10 Diverging lines with an annotation
Source: reflow (revenue up, headcount flat over 12 months; an opportunity card pinned to the chart).
For Majarra: work done rising while spend stays flat.

### VI-11 Bars against a dashed benchmark
Source: sai-work (green bars per run fall below a dashed "industry average" line; "−91 %").
For Majarra: cost per task against the user's own average.

### VI-12 Big spend figure over a bar chart with a legend table
Source: Exa (`_taste/img/flow-exa-usage-spend.jpg`): "$0.83 total spend", one bar per day, a table of
endpoints with coloured dots and amounts beside it.

### VI-13 Multi-series line with scale and unit toggles
Source: ElevenLabs usage (`_taste/img/flow-elevenlabs-usage.jpg`): Linear/Log, Credits/USD.

### VI-14 Sparklines in a table
Source: Exa rate limits (a trend line in each row, a small ring for "peak vs limit").

### VI-15 Progress bars on cards
Source: Dribbble 27813493 (thin bars with "Progress 20 %").

## Space-native drawings

### VI-16 Orbits as charts
Sources: free-astrology (labelled points on rings), probably-dev (a radial orbit diagram explaining roles).
For Majarra: distance from the sun = how recently a bot worked; orbit speed = how busy it is; planet size =
work done today. The galaxy is itself the main chart.

### VI-17 Constellation as a line chart
Source: convexity.space (a gold constellation drawn as a rising growth curve over the nebula).
For Majarra: a week of progress drawn as a constellation, each day a star.

### VI-18 Star map with circled points
Source: `_taste/img/graphic-star-map-neubad.jpg` (stars circled and labelled with names and times on a grid
with coordinates A–E, 1–7).
For Majarra: a map of the team where each circled star is a bot and its label is its current task.

### VI-19 Rotating disc
Source: the Orion star finder (`_taste/img/graphic-star-finder-orion.jpg`, a disc that turns to show the
sky by date).
For Majarra: a dial to scrub through the day or week and see what each bot did.

### VI-20 Generative field as a status display
Sources: awwwards-booleansequence (cells flip between two states), probably-dev (nodes ping and turn green).
For Majarra: a field where each cell is a task and the pattern shows the state of the whole team.

## Recommendations from ui-ux-pro-max (`_taste/uupm-domains.txt`)

- Real-time dashboards: bullet charts and gauges for "value against a target".
- Keep values readable without the chart (labels, a table fallback) for accessibility.
