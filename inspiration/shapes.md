# Shapes and surfaces

Corners, borders, shadows, texture and recurring geometry.

## Corner radius families

### SH-01 Square-shouldered, print-like (0–5 px)
Sources: hermesagent (0–5.3 px), exyte (2–3 px, 12 px occasionally), leeholmes (2–4 px).
Feels like an instrument, a printed chart, a spec sheet. Pairs with engraving and stipple art.

### SH-02 Tool-like small radii (4–12 px, pills for chips)
Sources: agenta (2–12 px, 999 px pills), reflow (4–12 px), openclaw (8 px), probably-dev (8 and 16 px).
The middle ground most product UIs use. Today's app is in this family.

### SH-03 Friendly medium radii (12–20 px)
Sources: rakazo (8–20 px), the Dribbble dashboards (10–16 px cards), sai-work (12–26 px).
Softer cards for a dashboard full of widgets.

### SH-04 Very round (24–60 px, everything a capsule)
Sources: uxis-company (34–43 px cards), tirus (24–40 px cards, a 322 px blob), ctrl-xyz (26–53 px cards,
~88 px phone slab), woday (30–60 px sheet corners), tobia-donadon (every nav item a pill).
Playful and soft. Works for marketing; heavy for a dense desktop tool.

## Edges and depth

### SH-05 Hairlines only, no shadows
Sources: all five Dribbble shots, ctrl-xyz, exyte (1 px `#2D2C29`).
Depth comes from tonal steps between sidebar, panel and card (Dribbble 27521700: sidebar darker, panels
lighter, cards lighter still).

### SH-06 Translucency and glow instead of shadow
Sources: probably-dev (translucent dark cards over black, white hairlines), awenetwork (glass cards with faint
gradient borders and backdrop blur), uxis-company (10–16 px backdrop blur on the floating nav).
On a space background this reads as looking through glass at the sky.

### SH-07 One-ink soft shadows
Sources: reflow (every shadow is the same ink colour at different alphas), tirus
(`rgba(22,22,22,.14) 0 10px 28px` plus a 1 px hairline ring, inset white highlight on buttons).

### SH-08 Inset highlight on buttons
Source: agenta (`rgba(255,255,255,.7) 0 2px 0 inset` plus a 1–3 px outer ring).
A slightly physical chip. A hint of skeuomorphism without bevels.

### SH-09 Accent as an edge
Sources: openclaw (coral inset top border on the selected card), tobia-donadon (callouts with a thin left
rule and a micro label; a short clay underline under pull quotes).
For Majarra: in RTL the "left rule" becomes an inline-start rule (on the right).

### SH-10 Dashed dividers between columns
Source: Dribbble 27521700 (dashed vertical lines instead of walls between board columns).

## Texture

### SH-11 Stipple and grain
Source: exyte (rocket, planets and moons drawn as dense dot clouds, a film-grain feel).
Cheap to draw, works in one colour, and gives planets volume without gradients.

### SH-12 Glyph fields
Sources: awwwards-booleansequence (a grid of `<` `>` `+` `-` glyphs flipping state), openclaw (an ASCII
claw tiled faintly behind the hero), sai-work (an ASCII butterfly).
For Majarra: Arabic letters or dots as the "stars" of a field.

### SH-13 Generative line ornaments
Source: leeholmes (faint fractal labyrinth drawings across light and dark sections).
Could become orbit paths or constellation lines.

### SH-14 Constellation mesh
Sources: reflow (dotted node network across the hero), probably-dev (animated constellation background).

### SH-15 Hatching instead of colour
Source: Dribbble 25742359 (bars alternate solid and striped black).
Also an accessibility win: series can be told apart without relying on hue.

## Geometry motifs

### SH-16 The circle and crosshair
Sources: convexity.space (a thin full-screen circle split by a crosshair), free-astrology (corner reticles,
orbit ellipses), observerly (corner crop marks, `+` registration marks).
Instrument geometry: frames, crop marks, coordinates. Ties the UI to an observatory.

### SH-17 Folder card
Source: exyte (a dotted-border card with a tab cut out of the top edge, a particle planet inside).

### SH-18 Stadium KPI cards
Source: Dribbble 27539233 (the two key stats live in black full-pill containers).

### SH-19 Card inside a sheet
Sources: woday (the whole page is one white sheet floating in a black frame), Dribbble 27813493 (the app sits
in a large rounded panel on a coloured field).
For the desktop window: the work area as one sheet inside a dark "sky" frame.

### SH-20 Rounded-square avatar with a halo
Source: rakazo (bot avatars are rounded squares with a small face and a coloured glow).
See also [characters.md](./characters.md) and [galaxy.md](./galaxy.md).
