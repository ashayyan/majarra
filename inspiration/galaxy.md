# Galaxy

The solar idea stays: you are the sun, each bot is a planet with its own orbit, work moving between bots
is a comet. Today it is drawn in pixel art on Home (`renderer/src/galaxy/GalaxyHome.tsx`); the pixels
go, the system stays. These are the ways the references draw a sky.

## Ways to draw the system

### GA-01 Luminous: light and particles
Sources: free-astrology (`_taste/img/free-astrology-com.jpg`), presence.best, x-based.
A glowing sphere in rings of thousands of particles; points on the rings carry labels ("Your sky",
"The zodiac", "The elements"). Mono micro labels, corner reticles, a central "cross the threshold" button.
For Majarra: the sun glows at the centre, bots are labelled lights on tilted rings, the ring brightness
shows activity. Closest to the brief.

### GA-02 Instrument: diagrams and coordinates
Sources: observerly (corner crop marks, coordinates in mono), turionspace (orbital diagrams with mono
labels), convexity (a full-screen circle with a crosshair), free-astrology (reticles).
Thin lines, numbers, frames: an observatory control room. The galaxy as a precise chart, not a picture.
For Majarra: orbits as thin ellipses with readouts (tokens today, tasks done) written along them.

### GA-03 Stipple and print
Sources: exyte (stipple planets and rocket in one ecru ink), hermesagent (engraved sunburst),
`_taste/img/graphic-star-chart-guignol.jpg` (19th-century atlas plate).
The galaxy as an old astronomy plate. Calm, one colour, very arty.
For Majarra: Arab star names and an atlas-plate register (Suhail, the Pleiades as الثريا).

### GA-04 Star map and constellation lines
Sources: reflow (dotted node mesh), probably-dev (animated constellation), convexity (a gold constellation
line drawn as a growth curve), `_taste/img/graphic-star-map-neubad.jpg` (a star map with circled stars
and labels used as a poster), the Orion star finder (`graphic-star-finder-orion.jpg`, a rotating disc).
For Majarra: bots as stars, constellation lines between bots that worked together, the map as navigation.

### GA-05 Matter: textured planets
Sources: tirus (a real rock with data pixels), turionspace (a planet's limb in photography).
Each planet has a material (sand, stone, glass, ice) instead of a flat colour.

### GA-06 Calligraphy in orbit
Source: `_taste/img/graphic-arabic-boutros-orbits.jpg` (Arabic script over thin orbital circles).
The name مجرة written as the galaxy itself; the boldest brand option.

## Pieces of the system

### GA-07 The sun (you)
- A glowing sphere with a warm core (GA-01, x-based's golden sun).
- An engraved sunburst (hermesagent).
- A plain disc with a thin ring and a crosshair (convexity).

### GA-08 Planets (bots)
- Per-bot colour, face and glow (rakazo, see [characters.md](./characters.md) CH-01).
- Pastel bodies on a dark sky (Dribbble 27521700 palette, [colors.md](./colors.md) CO-04).
- Stippled bodies with rings of different density (exyte).
- Size or orbit distance carries meaning: closer orbit = more active today, larger = more work done.

### GA-09 Orbits
- Tilted ellipses with particles (free-astrology).
- Thin rings with readouts written on them (instrument register).
- CSS rotation of whole orbits, inner faster than outer (exyte `rotate` / `rotateReverse`).

### GA-10 Comets (work handed between bots)
- A drawn line that runs from one planet to another (tirus `line-run`).
- A constellation line that stays after the handover, so the sky records who worked with whom (GA-04).

### GA-11 The background
- Starfield with grain (observerly, exyte).
- A slow nebula or aurora (convexity, tobia-donadon `aurora-drift`).
- A glyph field that ripples (awwwards-booleansequence).
- Pure black with nothing (presence.best) so the bodies carry everything.

## Where the galaxy lives

| Place | Examples |
|---|---|
| Home hero, full width | free-astrology, x-based |
| A widget on the dashboard (one card) | the waffle and radar ideas in [visualization.md](./visualization.md) |
| Navigation (click a planet to open its bot) | the Orion star finder disc |
| Onboarding scene (the first planet appears) | presence.best, the sai-work playground |
| App mark only | Suhail in the corner |

Constraint from the current brand docs worth keeping: no starfield behind dense working screens; the sky
belongs to Home, onboarding and empty states.
