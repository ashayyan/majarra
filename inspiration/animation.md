# Animation

Set pieces: scenes, generative fields, reveals, living characters. Interface timing and easing are in
[motion.md](./motion.md).

## Living backgrounds

### AN-01 Constellation field
Sources: probably-dev (a whole-page animated constellation on canvas, nodes blinking and pinging), reflow
(a dotted node mesh across the hero, a shimmer pass).
For Majarra: the background of Home as a quiet star field, where the stars are your bots and their links.

### AN-02 Particle rings around a planet
Source: free-astrology (`_taste/img/free-astrology-com.jpg`). Thousands of particles in tilted rings around a
lit sphere, labelled points travelling on the orbits.
For Majarra: the Home hero. The sun is you, labelled points on the rings are bots.

### AN-03 Particle spiral galaxy
Source: presence.best (`_taste/img/presence-best.jpg`). A slowly turning blue-white spiral on black.
For Majarra: an onboarding or splash scene; too busy behind working screens.

### AN-04 Aurora drift
Source: tobia-donadon (`aurora-drift-a/b/c/d`: soft colour blobs drifting slowly).
For Majarra: a warm nebula behind the dashboard that moves slower than you notice.

### AN-05 Glyph wave
Source: awwwards-booleansequence. A grid of glyphs runs as an automaton; clicking sends a wave that flips
cells between two alphabets.
For Majarra: a field of Arabic letters or dots that ripples when a bot finishes a task.

### AN-06 ASCII texture
Sources: openclaw (an ASCII claw behind the hero), sai-work (an ASCII butterfly floating, `bfFloat`).

## Hero objects

### AN-07 Orbiting bodies
Source: exyte (CSS `rotate` and `rotateReverse` on planets and moons around the rocket).
Pure CSS orbits; cheap and calm.

### AN-08 Object entrance
Source: tirus (`rock-in`: the planet-rock rises into place; then data pixels appear on it).

### AN-09 Golden sun with orbit rings
Source: x-based (`_taste/img/x-based-com.jpg`). A glowing sun with three tilted ring ellipses over a dark
landscape, a beam of light from above.

### AN-10 Engraved sunburst
Source: hermesagent. Fine radiating rays behind a figure, drawn on WebGL in the hero.
For Majarra: rays that grow when the user (the sun) approves something.

## Product that demonstrates itself

### AN-11 The playground hero
Source: sai-work (`stepIn`, `checkPop`, `tokGrow`, `trendReveal`, `liveMove`, `liveClickPulse`, `appIn`).
The hero is a small looping film of the agent working: steps check in, tokens grow, a cursor moves and clicks.
For Majarra: an onboarding preview that shows a bot doing a first task before the user sets anything up.

### AN-12 A living logo
Source: rakazo (`blink`, `breathe`, `read`, `write`, `think`, `computer`, `type-left/right`).
A character on the smallest surface acts out the current state.

### AN-13 Interactive hero
Source: tirus (Rive state machine with a "Tap to try" ring).

### AN-14 Phone slab that cycles states
Source: ctrl-xyz (a huge product mockup steps through screens).

## Type as animation

### AN-15 Blur-to-focus headline
Source: leeholmes (the headline duplicated under 0.65–5 px blur layers).
Animated, it reads like a star coming into focus through a telescope.

### AN-16 Word rise
Source: tirus (`word-rise`). See MO-03.

## Ticker strips

### AN-17 Marquees
Sources: agenta (`ag-marquee`, `ag-marquee-rev`), openclaw (`scroll-left`, `scroll-right`), tirus (a purple
"NOW ON THE APP STORE" ticker), leeholmes (`translateX`).
For Majarra: a thin live strip of what bots just did. In RTL the strip runs left to right.

## Cost notes for a desktop app

- CSS-only set pieces (AN-04, AN-07, AN-16, AN-17): cheap, safe to leave running.
- Canvas particle scenes (AN-01, AN-02, AN-03): need a frame budget, pausing when the window is hidden, and
  a static frame under reduced motion.
- Rive and WebGL (AN-10, AN-13): a new dependency each; only worth it for a signature moment.
