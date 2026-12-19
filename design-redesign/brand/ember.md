# Ember

The printed hex labels in the owner's Polymet Ember reference are authoritative.
The compressed image shifts individual RGB samples slightly. Do not sample
them back from a screenshot or copy the Polymet mark.

![Three alternative sketches, with the selected jeem and ember at the right](directions.svg)

The compass reads as Suhail, the guide. The shared horizon reads as a generic
planet. The third sketch places an ember where the dot of a jeem belongs. The
arc can suggest the leftward sweep of Arabic writing without rotating a logo
whenever the locale changes. These are direction studies, not icon exports.

![Arabic and English horizontal brand signatures, dark and light](lockups.png)

The horizontal SVGs have transparent backgrounds and outlined lettering.
Use [Arabic](ar-night.svg) or [English](en-night.svg) on dark surfaces,
[Arabic](ar-day.svg) or [English](en-day.svg) on light surfaces.
Use the [one-ink mark](mono.svg) at small sizes without the name. The
[full-color symbol](../../apps/desktop/renderer/src/icons/jeem.svg) is the
renderer master. The letterforms use the bundled [Readex Pro](../../site/fonts/OFL-ReadexPro.txt).

| Purpose | Night | Day |
| --- | --- | --- |
| Workspace | `#140E0B` | `#FBF1E8` |
| Surface | `#221813` | `#FFFBF6` |
| Primary action | `#FF6A1A` | `#B33C00` |
| Emphasis | `#FFC46B` | `#8C4505` |
| Text | `#FBF1E8` | `#140E0B` |

The primary is a hot core; the accent is reflected light. Give the bright
surface to the next useful action, not every clickable target. The broad
background is warm carbon at night and paper in daylight. Use a concentrated
field of dots or fine hatching in illustrations, never behind body copy.
The renderer's `styles/tokens.css` owns the complete values.

## Contrast decisions

WCAG relative luminance, sRGB, opaque token pairs before compositing:

| Foreground / background | Contrast |
| --- | ---: |
| Text on night workspace | 17.18:1 |
| Text on night surface | 15.60:1 |
| Night ink on bright primary | 6.68:1 |
| Bright primary on paper | 2.57:1 |
| Darkened day primary on paper | 5.29:1 |
| Day action text on darkened day primary | 5.72:1 |

In particular, avoid white lettering on the saturated orange. Never use
orange alone to distinguish current, waiting or failed. Pair color with
shape, localized language and focus. These token checks are not a claim
of whole-screen conformance.

## Character and motion rules

An identifying contour should survive in monochrome. An idle glance belongs
to the character, not to its ledger. Waiting holds steady. Failure changes
expression without shaking the window. Motion may move the drawing, never
the destination under a pointer. A reduced-motion frame must communicate the
same state without travel. Keep reading surfaces, charts and control labels
quiet. Use the actual bot, room and thread IDs across views, not matching
display names. Do not introduce levels earned by spending.
