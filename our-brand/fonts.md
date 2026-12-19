# Fonts

**Owner's picks:** FO-01 Serif display, sans UI, mono labels · FO-04
Ultra-thin condensed display.

## Proposed decisions (shown in the prototype)

| Slot | Face | Use |
|---|---|---|
| Arabic UI & display | **Readex Pro** (variable, bundled `site/fonts/`), fallback IBM Plex Sans Arabic / system | headings, labels, Arabic body |
| Arabic body fallback | system Naskh only where it stays legible | — |
| Latin display | **Georgia** serif | "Your sky" ~42–48 px, brand wordmark |
| UI text | **IBM Plex Sans Arabic** (400/700, bundled) | labels, buttons, feed |
| Metrics / time | mono (UI Monospace stack) | numbers, token counts, timestamps, live screen |

- **FO-04 applied as a treatment, not a face:** only the large KPI numerals
  are condensed (`font-stretch`/scaleX on the number element). No thin
  condensed face is shipped; large numbers only — never body text.
- **No tracking on Arabic**, ever; Latin small labels may track slightly.
- Western digits everywhere (per docs/ARABIC.md); numerals wrapped so they do
  not inherit RTL ordering issues.
- Sizes: display 42–48 px; section labels ~13 px; body ~14 px; mono metrics
  12–14 px. No uppercase labels — case stays natural.

## Not for

- Editorial serif for Arabic body — Readex carries both roles in Arabic.
- Any webfont fetch: all faces are local files.
