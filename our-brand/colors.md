# Colours

> These colors apply only to the historical Living Sky study. Use [Ember](../design-redesign/brand/ember.md) in the app.

**Owner's pick:** CO-07 Ivory and gold on near-black.

Two paired palettes, one ink logic: warm ivory + restrained gold over a
blue-black sky at night, and an ochre-etched day atlas on pale paper. Light
mode is authored, not an inversion.

## Tokens (prototype — `../.planning/sketches/themes/default.css`)

| Token | Night sky | Day atlas | Use |
|---|---|---|---|
| `--bg` | `#06070B` | `#F6F3EA` | page field |
| `--panel` | `#101217` | `#FFFDF8` | sheets, live screen |
| `--ink` | `#ECE6D8` | `#222321` | text, labels |
| `--muted` | `#A39F94` | `#635F55` | secondary text |
| `--gold` | `#C9B48A` | `#805B22` | sun, pips, accents, fills |
| `--rule` | `#303139` | `#D6D0C3` | hairlines |
| `--ok` | `#8EC9B4` | `#216955` | success / open PR |
| `--warn` | `#EEA789` | `#A2442C` | awaiting / declined |
| radius | `10px` | `10px` | sheets |

## Planet palette (fixed identities)

turquoise `#8EC9B4`-family · apricot/ochre (ringed) · terracotta · lunar blue —
muted, never saturated; they must survive both themes.

## Proposed decisions

- **One accent discipline:** gold is the only warm accent — the sun, pips,
  active nav, chart fills. Warn is reserved for "needs you" states only.
- **Aurora washes** (teal `#2E5F5A`, violet `#5A3E74` at ≤ 16 % opacity) live
  only inside the sky scene, never under UI.
- **No gradient chrome:** gradients are allowed only to model light in the
  cosmos (sun, planet shade, atmosphere). UI surfaces are flat ink + hairline.
- Contrast: body text ≥ 4.5:1 on `--bg`/`--panel` in both themes; large
  display numerals ≥ 3:1.
