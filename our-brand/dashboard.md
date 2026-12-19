# Dashboard

**Owner's picks:** DA-01 KPI row, one big chart, board below · DA-02 Three
panes: roster, thread, live screen · DA-08 KPI card: number plus signed delta
· DA-09 Stadium KPI · DA-13 Insight on the chart.

## Proposed decisions (shown in the prototype)

### Sky view = DA-01, adapted

One big visual (the sky scene) + a slim **workflow tracker** + an
always-visible analytics **band** below it, instead of a KPI row above.
Five cells separated by hairlines — each a real button that routes to its
detail view:

| Cell | Content | Click |
|---|---|---|
| Completed today | big condensed numeral + signed delta vs yesterday, same time (DA-08) + gold sparkline of the real 7-day history with endpoint | → Usage, tasks metric |
| Tokens today | numeral + signed delta, comparable window + turquoise sparkline | → Usage, tokens metric |
| Cost today | arc gauge with ticks vs the $10.00 daily cap (VI-03) — the DA-09 "stadium" pill is held as future guidance for this cell, not what is built | → Usage |
| 7 days | mini bar spark of completed tasks with the day values printed under | → Usage, tasks metric |
| GitHub | mini heatmap + repo + pending PR line | → GitHub |

- **Workflow tracker** (slim, ~90 px): a three-node horizontal digest —
  Research → Write → Review with the actor's planet colour, name and stage —
  and a thin gold progress line that fills with *completed* steps only
  (`n/3`). The active stage is outlined; a chain stopped on a paused bot
  shows a warn "waiting on you" mark and freezes mid-way. Steps are buttons
  into that bot's Focus.
- **Comparable windows for all deltas** (DA-08): every delta says "vs
  yesterday, same time" — never vs an unstated window.
- **Usage metric toggle:** the big chart carries a localized Tasks/Tokens
  segment — two indexed lines vs cost with correct units, annotation and
  sr-table per metric. Band cells preselect the matching metric.
- **Cost is specific** (UX-09): real `$4.20 / $10.00`, 42 % of cap, cents —
  never vague "low usage".
- **Fresh vs stale:** all fixtures are marked "Sample data" in the masthead;
  a real build must show sync time and a dimmed stale state — the prototype
  keeps the honest discriminator rather than faking live.

### Focus view = DA-02

Three panes: **roster** (each bot pinned with identity + live state) ·
**work thread** (task source, instructions you set, controls, growth note) ·
**live screen** (simulated output with cursor). Evidence sits next to
decisions: the Review button lives beside the thread that justifies it.

### DA-13 insight on the chart

Usage view annotates the comparative lines (guidance: index-to-100 note +
peak annotation) instead of a separate callout card.

## Hierarchy

`what needs you (feed top) → the sky (what is happening) → the band (how much)
→ dock (where to go)`. Nothing else competes.
