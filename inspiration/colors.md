# Colours

Palettes seen in the references, grouped by mood. *CSS* = read from the stylesheet, *sampled* = picked
from a screenshot.

Today's app: dark `#0D0E14` background, warm ivory text `#F3EEE2`, one gold accent `#E8B04B`, plus
oasis green, ember and sky for status.

## Night and space palettes

### CO-01 Observatory: ice blue on deep navy
Source: free-astrology (`_taste/img/free-astrology-com.jpg`).
Values: `#020608` background, `#DFEEF1` and `#85A5AC` text, `#B6DED1` and `#89D5E8` glow (Taste Engine
palette extraction).
For Majarra: the coolest, most "astronomy instrument" option. The sun reads as warm light against cold space.

### CO-02 Violet nebula with a gold line
Source: convexity.space (`_taste/img/convexity-space.jpg`).
Values: `#111528` night, gold `#AE9A6E`, white type.
For Majarra: keeps today's gold accent but moves the background from flat charcoal to a soft violet nebula.

### CO-03 Grey nebula with indigo action
Source: observerly (`_taste/img/observerly-com.jpg`).
Values: `#07090F` background, `#F3F5FB` text, `#7C8499` muted, `#9AA6FF` indigo buttons.
For Majarra: near-monochrome space where only the action colour is saturated.

### CO-04 Pastel planets on aubergine
Source: Dribbble 27521700, FlowDesk (`_sources/img/dribbble-saas-dash-27521700-shot.png`).
Values (sampled): base `#1A161F`, panels `#221D29`; pastels lavender `#8F8CE8`, mauve `#B07A9C`,
mustard `#C9A24B`, periwinkle `#8FA0F0`, pink `#F59AD5`, yellow `#F5D645`.
For Majarra: proves soft pastels hold up on a warm near-black. Each planet (bot) could take one pastel.

### CO-05 Ecru on black, one red-orange
Source: exyte (`_sources/img/exyte-1.jpg`).
Values (CSS): background `#0C0C0C`, surfaces `#191919` and `#2D2C29`, everything drawn in bone `#CEC0AD`,
red-orange accent for the cursor and links.
For Majarra: a single-ink space programme. Illustration and type share one warm colour; very calm.

### CO-06 Golden sun over dark forest green
Source: x-based (`_taste/img/x-based-com.jpg`).
Values: `#102820` and black, ivory `#F1EAD9`, gold `#D4A054`, sand `#CABA9C`.
For Majarra: a warmer, earthier night than navy or violet. Close to the old "desert night" brief.

### CO-07 Ivory and gold on near-black
Source: orbis-nova (`_taste/img/orbis-nova-com.jpg`).
Values: `#06070B`, ivory `#ECE6D8`, gold `#C9B48A`, stone `#A39F94`.
For Majarra: the most restrained luxury option; nearest to today's palette.

### CO-08 Coral on near-black
Source: openclaw.
Values (CSS): background ≈ `#1B1B1D` with stepped oklch surfaces at 17.8 / 20.5 / 26.9 % lightness; one
accent coral `#F5654A`, also used as an inset top-edge rule.
For Majarra: a hot single accent; reads as a red giant rather than a yellow sun.

### CO-09 Electric blue, two-tone
Source: hermesagent (`_sources/img/hermesagent-1.jpg`).
Values (CSS): page `#0000F2`, text `#F2F2F2`, sections inverted to white; accent `#F2F200` used sparingly.
For Majarra: bold and graphic. Everything reduced to blue and white, including the engraved sun art.

## Warm paper palettes (light mode candidates)

### CO-10 Ivory and espresso, green for data
Source: reflow. Values (CSS): `#FFFBF6` / `#FFF8ED` paper, espresso ink `#363532` (never pure black),
umber `rgb(140,84,20)`, clay wash `rgba(200,78,54,0.09)`, green `#449660` for positive data.
For Majarra: a daylight theme that still feels warm and printed.

### CO-11 Warm paper, navy ink, clay
Source: tobia-donadon-construct. Values (CSS): paper `#FAF8F2`, body text deep navy `rgb(11,31,58)` at
62–82 % opacity, clay `#CE4631`.
For Majarra: navy ink keeps the "night sky" even in light mode.

### CO-12 Stone and highlighter yellow
Source: agenta. Values (CSS): stone `#F1EEEC`, cards `#F6F5F3`, ink `#242424`, muted `#676770`,
accent `#F2F25C`.
For Majarra: highlighter yellow as "sun energy" in a light theme.

### CO-13 Cream and black only
Source: Dribbble 25742359, BizLink. Values (sampled): cream `#FBF9EC`, borders `#E8E6D8`, black; bars
alternate solid and hatched black.
For Majarra: shows differentiation with zero hue. Useful as a constraint exercise.

### CO-14 Off-white with lime and blue
Source: Dribbble 27470211, LeadNest. Values (sampled): `#F7F7F3` base, lime `#B7E04A`, blue `#4E6CF5`,
yellow `#F5C84C`.

### CO-15 Warm off-white, chocolate sidebar, blue
Source: Dribbble 27813493, Elevio. Values (sampled): sidebar `#2A1F1E`, cards `#F9F7F2` on `#F1EFE9`,
blue `#3D7BE9` in a deep-to-pale gradient.
For Majarra: a warm dark surface (brown rather than black) next to light content.

### CO-16 Cream with purple and terracotta
Source: tirus. Values (CSS): `#F8F6F0`, ink `#161616`, purple `#9B3AA8`, terracotta text accent.
The photographed red rock reads as a planet.

## Rules seen in the references

### CO-17 One accent, used for one meaning
Sources: openclaw (coral), observerly (indigo), exyte (red-orange), hermesagent (yellow only on blue).
Today's app already does this with gold.

### CO-18 Red kept for "act now"
Source: Dribbble 27539233 (signal red `#E22B2B` only on the alert card, the current month bar and repeat pills).
For Majarra: maps to "a bot is waiting for you".

### CO-19 Gradient kept for one state
Source: Dribbble 27521700 (the only gradient card is the "Priority" one).
For Majarra: a sun-coloured gradient could mean "needs you" and nothing else.

### CO-20 Per-bot colour
Source: rakazo (app dark `#0A0A0A` with surfaces `#151517` / `#1C1C1F` / `#232326`; each bot avatar has
its own hue: teal `rgb(62,197,168)`, purple `rgb(155,92,246)`, pink and more).
For Majarra: each planet gets its own hue, carried through avatar, orbit and charts.

### CO-21 One-ink shadows
Source: reflow (every shadow is the same ink rgba at different alphas).
For Majarra: shadows tinted by the theme colour instead of grey or black.

## The generated system from ui-ux-pro-max

`_taste/uupm-design-system.txt` suggested amber primaries (`#F59E0B`, `#FBBF24`) with a
blue `#2563EB` CTA on a light amber background, in a "vibrant, block-based" style. It is a generic
marketing-page recipe and the weakest fit here; it is kept for contrast only.
