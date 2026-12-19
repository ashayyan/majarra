# Shapes and surfaces

**Owner's picks:** SH-01 Square-shouldered print-like · SH-02 Tool-like small
radii · SH-05 Hairlines only · SH-07 One-ink soft shadows · SH-08 Inset
highlight on buttons · SH-15 Hatching instead of colour · SH-17 Folder card.

## Proposed decisions (shown in the prototype)

- **Sheets:** small radius (`--radius: 10px`, CH pick SH-02; print-ish edges
  per SH-01) separated by **1 px hairlines** (`--rule`), not card shadows
  (SH-05). Panels sit on the page field with a hairline, nothing floats.
- **Shadow is for overlays only** (SH-07): a single soft one-ink shadow under
  the dialog and the floating dock — the only two floating objects.
- **Inset highlight on interactive tops** (SH-08): pills and the dock's active
  segment carry a faint top inset highlight — the "single light object"
  reading (with UI-09).
- **Hatching replaces colour** (SH-15) inside the art and heatmaps: sky
  engraving, contribution heatmap uses stepped ink levels, spark bars are
  solid gold with the current day marked.
- **Folder silhouette reserved** (SH-17): the folder/tab card shape is saved
  for the GitHub repo surface — a repo "file" identity — not used for generic
  cards.
- **Pills** for controls only (SH-02): Review, Pause, dock items. Content
  never gets pill shells.

## Not for

- Glass, blur, nested cards, elevation systems with >1 level.
- Rounded "friendly" radii > 12 px on surfaces.
