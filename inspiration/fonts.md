# Fonts

What the references do with type, and what an Arabic-first app could borrow. Latin and Arabic are separate
problems: most of the moves below (uppercase, tracking, mono) have no Arabic equivalent, so each observation
says how it would translate.

Today's app: IBM Plex Sans Arabic for UI, Readex Pro for headings, Pixelify Sans and Jersey 10 for the
pixel brand (both would go with the pixel idea). All bundled fonts are SIL OFL and load offline.

## Patterns seen across the references

### FO-01 Serif display, sans UI, mono labels
Sources: agenta (GT Alpina + Inter/Geist + Geist Mono), reflow (Season Serif + DM Mono + Fragment Mono),
sai-work (Adamina + Manrope + JetBrains Mono), orbis-nova (Instrument Serif + sans), openclaw (Sentient).
What it is: the most common system among the agent products. A literary serif carries headlines and makes
the product feel calm and credible; a plain sans does the work; a small mono marks data and labels.
For Majarra: the Arabic version is Naskh for display (calligraphic, the "serif" of Arabic), a clean
sans for UI, and Latin mono only for numbers, IDs and code.

### FO-02 One serif-italic word inside a sans headline
Source: openclaw ("The AI that *really* does things", *really* in Sentient italic, coral).
What it is: a single word switches face and colour for emphasis. Cheap and repeatable.
For Majarra: Arabic has no italic. The same move works by switching one word to a Naskh or Ruqaa face,
or to the accent colour, inside a sans headline.

### FO-03 Mono as the display face
Source: probably-dev (system monospace at 60 px / 700, letter-spacing −3 px; body Space Grotesk).
What it is: headlines in tight mono read as an engineering terminal.
For Majarra: a Latin-only move. Useful for numbers on the dashboard (token counts, costs, durations), not
for Arabic text.

### FO-04 Ultra-thin condensed display
Source: hermesagent (Oswald weight 200, 120 px, −3.6 px tracking; body Mona Sans with its Condensed and
Extended widths used as one system).
What it is: fragile, architectural, oversized type, a very different voice from bold grotesks.
For Majarra: the Arabic equivalent is a light weight of a wide-range family (Alexandria runs 100–900,
Readex Pro is variable). Arabic thin weights lose legibility under ~28 px, so this belongs only to big numbers
and titles.

### FO-05 A headline so big it is the hero
Sources: ctrl-xyz (Tomato Grotesk ~158 px, logo set inside the word "Ctrl"), woday (Inter Display), tirus
(DM Sans 80 px, two measured lines ending in full stops).
For Majarra: on the dashboard, one huge number or one short sentence ("3 بوتات تعمل الآن") can be the
hero instead of an illustration.

### FO-06 Numbered words as headings
Source: tobia-donadon-construct (Host Grotesk 300, "One. The terminal", "Four. The step everybody skips").
For Majarra: fits onboarding steps and docs. Arabic ordinals read well ("الخطوة الأولى").

### FO-07 Pixel or bitmap face kept as a small accent
Sources: agenta (PP Mondwest for small accents), Dribbble 27539233 (a pixel arrow on an alert card).
What it is: a hint of pixel heritage without a pixel interface.
For Majarra: the owner is dropping pixels. This is listed only as the gentlest possible leftover; skipping it
entirely is the default.

### FO-08 Texture made with type
Source: leeholmes (custom serif ASModule, the headline duplicated under blur steps of 0.65–5 px; Xanh Mono at
line-height 1.0).
For Majarra: a CSS-only way to give one title a printed, atmospheric feel (a star seen through haze).

### FO-09 One family at several widths
Source: hermesagent (Mona Sans, Mona Sans Condensed, Mona Sans Extended).
For Majarra: a single variable Arabic family with a wide weight range gives the same "one voice, many
registers" without loading many fonts.

## Arabic lettering references (`_taste/img/graphic-arabic-*`)

### FO-10 Bold display lettering, black and white
Sources: Helmi El-Touni lettering (`graphic-arabic-eltouni.webp`), Kristyan Sarkis type poster
(`graphic-arabic-sarkis.webp`).
What it is: heavy, rhythmic Arabic display type that carries a whole composition without imagery.
For Majarra: the register for onboarding titles, empty states and the app mark.

### FO-11 Calligraphy over orbits
Source: Julia Boutros lettering poster (`graphic-arabic-boutros-orbits.jpg`).
What it is: flowing script laid over thin orbital circles. It joins the calligraphy and galaxy ideas in one image.
For Majarra: a strong candidate for the brand image (Majarra = galaxy).

### FO-12 Thin script in one cool colour on black
Source: `graphic-arabic-blue-on-black.jpg`.
For Majarra: shows Arabic script on a dark "night" palette with a single cool accent.

## Font inventory from the references

Licence notes matter: the desktop app bundles fonts offline, so only OFL (or similarly free) fonts can ship.

| Font | Seen at | Role there | Licence |
|---|---|---|---|
| GT Alpina | agenta | serif display | commercial |
| Season Serif | reflow | serif display | commercial (site uses a trial) |
| Adamina | sai-work | serif display | OFL |
| Instrument Serif | orbis-nova | serif display | OFL |
| Sentient | openclaw | serif italic accent | free (Fontshare) |
| Switzer | openclaw | sans UI | free (Fontshare) |
| Oswald | hermesagent | thin condensed display | OFL |
| Mona Sans | hermesagent | sans, three widths | OFL |
| Space Grotesk | probably-dev | body | OFL |
| DM Sans / DM Mono | tirus / reflow | sans / mono | OFL |
| Host Grotesk | tobia-donadon | sans | OFL |
| Manrope | sai-work | body | OFL |
| Inter / Inter Display | woday, agenta | UI | OFL |
| Geist / Geist Mono | agenta, rakazo | UI / mono | OFL |
| JetBrains Mono | sai-work, observerly | mono labels | OFL |
| IBM Plex Mono | exyte | mono labels | OFL |
| Fragment Mono | reflow | mono labels | OFL |
| Xanh Mono | leeholmes | mono | OFL |
| Chakra Petch | exyte | squared techno sans | OFL |
| Tomato Grotesk | ctrl-xyz | display | commercial |
| Aeonik | rakazo | display | commercial |
| Averta CY | uxis-company | everything | commercial |
| PP Mondwest | agenta | bitmap accent | commercial |

## Arabic fonts that could fill the same roles (all OFL, Google Fonts)

| Role in the references | Arabic candidates |
|---|---|
| Serif display (FO-01) | Amiri, Noto Naskh Arabic |
| Geometric or kufi display (FO-05) | Reem Kufi, Kufam, Noto Kufi Arabic, El Messiri |
| Thin, wide-range display (FO-04, FO-09) | Alexandria (100–900), Readex Pro (variable) |
| UI sans | IBM Plex Sans Arabic (current), Vazirmatn, Tajawal, Rubik |
| Accent script (FO-02, FO-11) | Aref Ruqaa, Marhey |
| Heavy poster display (FO-10) | Lalezar, Changa |

## Rules every option has to respect

- Never letter-space or uppercase Arabic: tracking breaks the joins. The tight-tracking moves above apply to
  Latin only.
- Arabic needs about 1.1× the Latin size and more line height for the same apparent size.
- Digits stay Western (0–9) per `docs/ARABIC.md`; tabular figures for anything that updates live.
