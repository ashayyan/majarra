# Motion

How the interface itself moves: timing, easing, feedback, state changes. Big set pieces (scenes, fields,
living logos) are in [animation.md](./animation.md). Today's app has motion tokens in `docs/STYLE.md` §5.

## Timing and easing found in the CSS

| Source | Where | Value |
|---|---|---|
| hermesagent | links, buttons | `0.15s cubic-bezier(0,0,0.2,1)` |
| tobia-donadon | colour changes | `0.15s cubic-bezier(0.4,0,0.2,1)` |
| openclaw | utilities | 0.15–0.25 s |
| reflow | utilities | 0.15–0.25 s |
| agenta | buttons | 0.2 s |
| ctrl-xyz | link background | `0.3s cubic-bezier(0.165,0.84,0.44,1)` (ease-out quint) |
| exyte | links | background, border, opacity 0.35 s |
| sai-work | buttons | `opacity 0.15s, color 0.6s cubic-bezier(0.16,1,0.3,1)` (ease-out expo) |

### MO-01 Fast feedback, slower colour
Source: sai-work. Opacity answers in 150 ms, colour settles over 600 ms on an expo-out curve.
The click feels instant and the change feels soft.

### MO-02 Short and decelerating by default
Sources: hermesagent, tobia-donadon, openclaw, reflow. 150–250 ms with an ease-out curve for hover, press
and toggles. The quiet baseline for a working tool.

## Entering and leaving

### MO-03 Word-by-word rise
Source: tirus (`word-rise`, `header-in`, `page-intro`, `page-arrive`, `page-leave`).
Headlines arrive one word at a time. In Arabic, words still rise in reading order (right to left).

### MO-04 Steps that check themselves in
Source: sai-work (`stepIn`, `rowIn`, `checkPop`, `dotPop`).
Rows slide in, then a check pops. Good for setup lists and bot activity feeds.

### MO-05 Page-level view transitions
Source: probably-dev (Astro view transitions: fade and slide between pages).
For Majarra: moving between Home, a planet and its room as one continuous space instead of hard cuts.

### MO-06 Mega-menu children follow their parent
Source: agenta (`agMegaIn`, then `agMegaKids` for the items).
A container opens and its contents stagger in after it.

### MO-07 Drawers and dropdowns with their own entrance
Source: openclaw (`drawer-enter`, `dropdown-enter`).

## Live state

### MO-08 Pulse for "live"
Sources: sai-work (`livePulse`, `liveClickPulse`, `liveTargetPulse`), probably-dev (`soft-pulse`, `ping`,
`blockPing`, `turnGreen`), tirus (`try-ring` on "Tap to try").
A ring or glow that breathes on what is running. In Majarra: a bot at work, a job running.

### MO-09 Numbers that grow
Source: sai-work (`tokGrow`, `trendReveal`).
Token counts and trend lines draw up to their value. Fits dashboard KPIs.

### MO-10 Drawn connector lines
Source: tirus (`line-wait`, `line-run`, `m-draw`, `m-point`): a line draws from a quote to the task taken from it.
For Majarra: a comet path from one bot to another when work is handed over.

### MO-11 Blinking cursor
Source: exyte (a `_` cursor blinking after the headline).
A terminal heartbeat; a tiny sign of life on an idle screen.

## Smooth scrolling and libraries

### MO-12 Library inventory
- GSAP and Lenis: uxis-company.
- Framer Motion: reflow, woday.
- Rive: tirus (interactive hero).
- WebGL canvas: agenta, hermesagent, leeholmes, reflow, tirus, probably-dev.
- Pure CSS keyframes and no library: exyte, ctrl-xyz, openclaw, sai-work, tobia-donadon.
For Majarra: most of the best-feeling references use only CSS keyframes and short transitions. A heavy
library is not required for a living feel.

## Rules from ui-ux-pro-max (`_taste/uupm-domains.txt`)

### MO-13 Animate one or two things per view
Don't animate everything that moves.

### MO-14 Honour reduced motion
Check `prefers-reduced-motion`. Under reduced motion, keep final states and drop travel.

### MO-15 Shared motion tokens
Use shared duration and easing tokens and test that feedback stays responsive, rather than one fixed
cutoff for every case.
