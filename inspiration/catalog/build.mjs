// Builds catalog/data.js from the topic markdown files in inspiration/ and mirrors
// the images used into research/refs/ (flat basenames; originals untouched).
// Dependency free: node inspiration/catalog/build.mjs

import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const insp = join(here, '..');            // inspiration/
const root = join(insp, '..');            // repo root
const refsDir = join(root, 'research', 'refs');
const imgDirs = [join(insp, '_taste', 'img'), join(insp, '_sources', 'img')];

const topics = ['galaxy', 'colors', 'fonts', 'shapes', 'characters', 'motion', 'animation',
  'dashboard', 'visualization', 'ui', 'ux', 'onboarding', 'github'];

// --- explicit image mapping, one entry per ### heading in file order (null = designed figure) ---
const images = {
  galaxy: [
    'free-astrology-com.jpg',          // GA-01 luminous particles
    'turionspace-com.jpg',             // GA-02 instrument diagrams
    'exyte-1.jpg',                     // GA-03 stipple and print
    'graphic-star-map-neubad.jpg',     // GA-04 star map + constellation lines
    'tirus-1.jpg',                     // GA-05 textured matter
    'graphic-arabic-boutros-orbits.jpg', // GA-06 calligraphy in orbit
    'x-based-com.jpg',                 // GA-07 the sun
    'rakazo-2.jpg',                    // GA-08 planets (per-bot identities)
    'free-astrology-com.jpg',          // GA-09 orbits
    'tirus-2.jpg',                     // GA-10 comets (drawn line)
    'observerly-com.jpg',              // GA-11 background
  ],
  colors: new Array(21).fill(null),    // every CO plate is a swatch panel, not a photo
  fonts: [
    'agenta-1.jpg',                    // FO-01 serif display system
    'openclaw-1.jpg',                  // FO-02 serif-italic word
    'probably-dev-1.jpg',              // FO-03 mono display
    'hermesagent-1.jpg',               // FO-04 ultra-thin condensed
    'ctrl-xyz-1.jpg',                  // FO-05 headline as hero
    'tobia-donadon-construct-2.jpg',   // FO-06 numbered words
    'dribbble-saas-admin-27539233-shot.png', // FO-07 pixel accent
    'leeholmes-1.jpg',                 // FO-08 type as texture
    'hermesagent-2.jpg',               // FO-09 one family, several widths
    'graphic-arabic-eltouni.webp',     // FO-10 bold Arabic lettering
    'graphic-arabic-boutros-orbits.jpg', // FO-11 calligraphy over orbits
    'graphic-arabic-blue-on-black.jpg', // FO-12 thin script on black
  ],
  shapes: [
    'hermesagent-2.jpg',               // SH-01 square shoulders
    'agenta-2.jpg',                    // SH-02 tool-like radii
    'rakazo-2.jpg',                    // SH-03 friendly medium
    'tirus-3.jpg',                     // SH-04 very round
    'dribbble-saas-crm-27470211-shot.png', // SH-05 hairlines only
    'awenetwork-ai.jpg',               // SH-06 translucency and glow
    'reflow-2.jpg',                    // SH-07 one-ink shadows
    'agenta-1.jpg',                    // SH-08 inset highlight buttons
    'openclaw-2.jpg',                  // SH-09 accent as an edge
    'dribbble-saas-dash-27521700-shot.png', // SH-10 dashed dividers
    'exyte-1.jpg',                     // SH-11 stipple and grain
    'awwwards-booleansequence-2.jpg',  // SH-12 glyph fields
    'leeholmes-3.jpg',                 // SH-13 generative ornaments
    'reflow-1.jpg',                    // SH-14 constellation mesh
    'dribbble-crm-25742359-shot.png',  // SH-15 hatching
    'convexity-space.jpg',             // SH-16 circle and crosshair
    'exyte-2.jpg',                     // SH-17 folder card
    'dribbble-saas-admin-27539233-shot.png', // SH-18 stadium KPI
    'woday-1.jpg',                     // SH-19 card inside a sheet
    'rakazo-2.jpg',                    // SH-20 avatar with halo
  ],
  characters: [
    'rakazo-2.jpg',                    // CH-01 colour+face+glow cast
    'rakazo-1.jpg',                    // CH-02 thinking logo
    'rakazo-1.jpg',                    // CH-03 bot's computer
    'woday-3.jpg',                     // CH-04 tactile mascot
    'openclaw-1.jpg',                  // CH-05 tiny mascot
    'sai-work-1.jpg',                  // CH-06 organic/rendered twins
    'agenta-2.jpg',                    // CH-07 no mascot
    'hermesagent-1.jpg',               // CH-08 engraving
    'exyte-1.jpg',                     // CH-09 stipple hardware
    'tirus-1.jpg',                     // CH-10 photographed matter
    'free-astrology-com.jpg',          // CH-11 particle bodies
    'graphic-star-chart-guignol.jpg',  // CH-12 vintage star chart
    'ctrl-xyz-2.jpg',                  // CH-13 thick-outline stickers
  ],
  motion: [
    'sai-work-1.jpg',                  // MO-01 fast feedback, slower colour
    'tobia-donadon-construct-1.jpg',   // MO-02 short decelerating default
    'tirus-1.jpg',                     // MO-03 word rise
    'sai-work-2.jpg',                  // MO-04 steps that check in
    'probably-dev-2.jpg',              // MO-05 view transitions
    'agenta-3.jpg',                    // MO-06 mega-menu children
    'openclaw-2.jpg',                  // MO-07 drawers and dropdowns
    'probably-dev-2.jpg',              // MO-08 pulse for live
    'sai-work-2.jpg',                  // MO-09 numbers that grow
    'tirus-2.jpg',                     // MO-10 drawn connector lines
    'exyte-3.jpg',                     // MO-11 blinking cursor
    'uxis-company-2.jpg',              // MO-12 library inventory
    null, null, null,                  // MO-13/14/15 rules -> inline examples
  ],
  animation: [
    'probably-dev-1.jpg',              // AN-01 constellation field
    'free-astrology-com.jpg',          // AN-02 particle rings
    'presence-best.jpg',               // AN-03 spiral galaxy
    'tobia-donadon-construct-1.jpg',   // AN-04 aurora/nebula drift
    'awwwards-booleansequence-1.jpg',  // AN-05 glyph wave
    'openclaw-1.jpg',                  // AN-06 ASCII texture
    'exyte-1.jpg',                     // AN-07 orbiting bodies (demo)
    'tirus-1.jpg',                     // AN-08 object entrance
    'x-based-com.jpg',                 // AN-09 golden sun + rings
    'hermesagent-1.jpg',               // AN-10 engraved sunburst
    'sai-work-1.jpg',                  // AN-11 playground hero
    'rakazo-1.jpg',                    // AN-12 living logo
    'tirus-2.jpg',                     // AN-13 interactive hero
    'ctrl-xyz-3.jpg',                  // AN-14 phone slab cycling
    'leeholmes-1.jpg',                 // AN-15 blur-to-focus (demo)
    'tirus-1.jpg',                     // AN-16 word rise
    'tirus-1.jpg',                     // AN-17 marquees (ticker strip)
  ],
  dashboard: [
    'dribbble-saas-dash-27521700-shot.png', // DA-01 KPI row + chart + board
    'rakazo-1.jpg',                    // DA-02 three panes
    'free-astrology-com.jpg',          // DA-03 galaxy hero
    'flow-exa-usage-spend.jpg',        // DA-04 big number hero
    'flow-elevenlabs-usage.jpg',       // DA-05 KPI tabs
    'flow-agents-chat-drawer.jpg',     // DA-06 agents grid + drawer
    'flow-taskade-agents.jpg',         // DA-07 setup checklist
    'dribbble-saas-crm-27470211-shot.png', // DA-08 number + delta
    'dribbble-saas-admin-27539233-shot.png', // DA-09 stadium KPI
    'agenta-3.jpg',                    // DA-10 approval card
    'rakazo-1.jpg',                    // DA-11 verb+count activity
    'dribbble-saas-admin-27539233-shot.png', // DA-12 alert card
    'reflow-1.jpg',                    // DA-13 insight on chart
    'dribbble-crm-25742359-shot.png',  // DA-14 board columns + counts
    'dribbble-saas-crm-27813493-shot.png', // DA-15 card meta row
    'rakazo-2.jpg',                    // DA-16 trigger chips
    'agenta-2.jpg',                    // DA-17 instruction timeline
    'flow-exa-usage-spend.jpg',        // DA-18 rate limits + sparklines
    'uxis-company-1.jpg',              // DA-19 live clock
    'woday-1.jpg',                     // DA-20 app inside a frame
  ],
  visualization: [
    'dribbble-saas-admin-27539233-shot.png', // VI-01 waffle dots
    'dribbble-saas-crm-27813493-shot.png',   // VI-02 funnel stream
    'dribbble-crm-25742359-shot.png',  // VI-03 arc gauge
    'dribbble-crm-25742359-shot.png',  // VI-04 hatched bars
    'dribbble-saas-dash-27521700-shot.png', // VI-05 pastel stacked bars
    'dribbble-saas-admin-27539233-shot.png', // VI-06 one highlighted bar
    'dribbble-saas-crm-27470211-shot.png',   // VI-07 calendar heatmap
    'dribbble-saas-crm-27470211-shot.png',   // VI-08 stacked area
    'uxis-company-1.jpg',              // VI-09 radar
    'reflow-1.jpg',                    // VI-10 diverging lines
    'sai-work-2.jpg',                  // VI-11 bars vs benchmark
    'flow-exa-usage-spend.jpg',        // VI-12 spend + legend table
    'flow-elevenlabs-usage.jpg',       // VI-13 multi-series + toggles
    'flow-exa-usage-spend.jpg',        // VI-14 sparklines in a table
    'dribbble-saas-crm-27813493-shot.png', // VI-15 progress bars
    'free-astrology-com.jpg',          // VI-16 orbits as charts
    'convexity-space.jpg',             // VI-17 constellation line chart
    'graphic-star-map-neubad.jpg',     // VI-18 circled star map
    'graphic-star-finder-orion.jpg',   // VI-19 rotating disc
    'awwwards-booleansequence-1.jpg',  // VI-20 generative field
  ],
  ui: [
    'tirus-1.jpg',                     // UI-01 floating pill nav
    'readymag-tiktok-1.jpg',           // UI-02 nav as separate pills
    'exyte-3.jpg',                     // UI-03 terminal bottom bar
    'dribbble-saas-crm-27470211-shot.png', // UI-04 sidebar groups
    'rakazo-1.jpg',                    // UI-05 bot roster
    'ctrl-xyz-2.jpg',                  // UI-06 shaped active tab
    'ctrl-xyz-1.jpg',                  // UI-07 logo inside button
    'agenta-1.jpg',                    // UI-08 inset-highlight chips
    'dribbble-saas-dash-27521700-shot.png', // UI-09 single white pill
    'probably-dev-1.jpg',              // UI-10 checklist instead of CTA
    'leeholmes-1.jpg',                 // UI-11 eyebrow marks
    'dribbble-saas-crm-27470211-shot.png', // UI-12 status pills
    'uxis-company-2.jpg',              // UI-13 capability tags
    'hermesagent-2.jpg',               // UI-14 tier chips
    'tirus-2.jpg',                     // UI-15 mood chip
    'dribbble-saas-crm-27470211-shot.png', // UI-16 delta chips
    'agenta-2.jpg',                    // UI-17 real UI as illustration
    'reflow-3.jpg',                    // UI-18 dark/light twin cards
    'dribbble-crm-25742359-shot.png',  // UI-19 selected card inverts
    'tobia-donadon-construct-2.jpg',   // UI-20 callout rule + label
    'flow-agents-chat-drawer.jpg',     // UI-21 docked drawer
    'flow-exa-usage-spend.jpg',        // UI-22 details drawer
    'rakazo-1.jpg',                    // UI-23 live screen pane
    'flow-quin-coachmark.jpg',         // UI-24 coachmark
  ],
  ux: [
    'agenta-3.jpg',                    // UX-01 what needs me first
    'free-astrology-com.jpg',          // UX-02 space as navigation
    'woday-1.jpg',                     // UX-03 one thing per screen
    'agenta-3.jpg',                    // UX-04 ask before acting
    'rakazo-1.jpg',                    // UX-05 watch + take control
    'agenta-2.jpg',                    // UX-06 show what it learned
    'tirus-2.jpg',                     // UX-07 show the source
    'flow-github-connect-modal.jpg',   // UX-08 promises before permission
    'sai-work-2.jpg',                  // UX-09 cost proven
    'rakazo-2.jpg',                    // UX-10 agent as a role
    'tirus-1.jpg',                     // UX-11 full-stop headlines
    'tobia-donadon-construct-2.jpg',   // UX-12 numbered steps
    'openclaw-1.jpg',                  // UX-13 task-first hero
  ],
  onboarding: [
    'flow-heidi-learn-basics.jpg',     // ON-01 learn by doing
    'flow-anam-make-it-yours.jpg',     // ON-02 two ways to start
    'flow-scenario-workspace-ready.jpg', // ON-03 questions then ready
    'flow-quin-coachmark.jpg',         // ON-04 coachmarks
    'flow-taskade-agents.jpg',         // ON-05 checklist stays
    'flow-agents-chat-drawer.jpg',     // ON-06 conversational builder
    'sai-work-1.jpg',                  // ON-07 product shows itself
    'presence-best.jpg',               // ON-08 sky fills as you set up
    'graphic-arabic-sarkis.webp',      // ON-09 calligraphic welcome
    'tobia-donadon-construct-1.jpg',   // ON-10 ordinal headings
  ],
  github: [
    'flow-github-connect-modal.jpg',   // GH-01 three promises
    'flow-netlify-import-git.jpg',     // GH-02 stepper + waiting
    'flow-gitbook-git-sync.jpg',       // GH-03 provider cards
    null,                              // GH-04 plain settings -> inline example
    'dribbble-saas-crm-27470211-shot.png', // GH-05 heatmap
    'free-astrology-com.jpg',          // GH-06 repos as planets
    'rakazo-1.jpg',                    // GH-07 verb+count activity
    'rakazo-2.jpg',                    // GH-08 trigger chip
    null,                              // GH-09 run status -> illustrative table
    'agenta-3.jpg',                    // GH-10 approval card
  ],
};

const fileIndex = new Map();
for (const dir of imgDirs)
  for (const f of readdirSync(dir)) if (!fileIndex.has(f)) fileIndex.set(f, dir);

function imagePath(basename) {
  const dir = fileIndex.get(basename);
  return dir ? join(dir, basename) : null;
}

// --- parse options out of each topic markdown ---
const options = [];
for (const topic of topics) {
  const md = readFileSync(join(insp, `${topic}.md`), 'utf8').replace(/\r\n/g, '\n');
  const headings = [...md.matchAll(/^### ([A-Z]{2}-\d{2}) (.+)$/gm)];
  const map = images[topic];
  if (map.length !== headings.length)
    throw new Error(`${topic}: ${headings.length} headings but ${map.length} image mappings`);
  headings.forEach((h, i) => {
    const start = h.index + h[0].length;
    const rest = md.slice(start);
    const next = rest.search(/^#{2,3} /m);
    const body = (next === -1 ? rest : rest.slice(0, next)).trim();
    const img = map[i];
    if (img && !imagePath(img)) throw new Error(`${topic} ${h[1]}: missing image ${img}`);
    const colors = [...new Set((body.match(/#[0-9a-fA-F]{3,8}\b/g) || [])
      .map(c => c.toUpperCase()).filter(c => c.length === 4 || c.length === 7))];
    options.push({ id: h[1], topic, title: h[2].trim(), body, image: img, colors });
  });
}

// --- parse sources.md tables ---
const srcMd = readFileSync(join(insp, 'sources.md'), 'utf8').replace(/\r\n/g, '\n');
const sources = [];

const supplied = [...srcMd.matchAll(/^\| \[([^\]]+)\]\((https?:[^)]+)\) \| `([a-z0-9-]+)` \| (.+?) \|$/gm)];
for (const [, name, url, slug, takeaway] of supplied) {
  const imgs = readdirSync(join(insp, '_sources', 'img'))
    .filter(f => f.startsWith(`${slug}-`) && /\.(jpg|png)$/.test(f))
    .sort((a, b) => (a.includes('shot') ? 1 : 0) - (b.includes('shot') ? 1 : 0));
  sources.push({
    name, url, images: imgs, takeaway,
    group: 'Supplied sites',
    partial: slug === 'awwwards-booleansequence' || undefined,
  });
}

const tasteSites = [...srcMd.matchAll(/^\| \[([^\]]+)\]\((https?:[^)]+)\) \| `([a-z0-9-]+\.(?:jpg|webp|png))` \| (.+?) \|$/gm)];
for (const [, name, url, img, takeaway] of tasteSites)
  sources.push({ name, url, images: [img], takeaway, group: 'Space & agent sites' });

const flowsSection = srcMd.split(/^Web app screens.*$/m)[1] || '';
const flows = [...flowsSection.matchAll(/^\| ([^|`][^|]*?) \| `([a-z0-9-]+\.(?:jpg|webp|png))` \| (.+?) \|$/gm)];
for (const [, name, img, takeaway] of flows)
  sources.push({ name: name.trim(), url: null, images: [img], takeaway, group: 'Flow captures' });

// graphic pieces — credit mapping recovered by hash match
const graphics = {
  'graphic-star-chart-guignol.jpg': ['Guignol star atlas poster', 'http://guignol.jp/event/2015tentai/',
    'A 19th-century star atlas plate — the vintage astronomy register behind GA-03 and CH-12.'],
  'graphic-star-map-neubad.jpg': ['Neubad star map poster', 'https://www.typographicposters.com/neubad/6015d30d5193dd8eaef849c3',
    'A star map with circled, labelled stars used as an event poster (GA-04, VI-18).'],
  'graphic-star-finder-orion.jpg': ['Orion star-finder card', 'http://www.fubiz.net/2015/07/11/astronomy-inspired-paper-sample-kit-with-star-filled-pages/orionpapersample-3/',
    'A rotating disc that turns to show the sky by date (GA-04, VI-19).'],
  'graphic-arabic-eltouni.webp': ['Helmi El-Touni lettering', 'https://www.itsnicethat.com/articles/the-view-from-cairo-helmi-eltouni-graphic-design-290524',
    'Heavy, rhythmic Arabic display lettering that carries a whole poster (FO-10).'],
  'graphic-arabic-sarkis.webp': ['Kristyan Sarkis type poster', 'https://wepresent.wetransfer.com/stories/kristyan-sarkis-arabic-type-design',
    'Bold contemporary Arabic display type (FO-10, ON-09).'],
  'graphic-arabic-blue-on-black.jpg': ['Blue-on-black calligraphy', 'https://www.instagram.com/p/DRbx2FGDYvO/?hl=en&img_index=1',
    'Thin Arabic script in one cool colour on black (FO-12).'],
  'graphic-arabic-boutros-orbits.jpg': ['Julia Boutros lettering over orbits', null,
    'Calligraphy laid over thin orbit circles — the calligraphy and galaxy ideas in one image (FO-11, GA-06, ON-09).'],
};
for (const [img, [name, url, takeaway]] of Object.entries(graphics))
  sources.push({ name, url, images: [img], takeaway, group: 'Graphic pieces' });

for (const s of sources)
  for (const img of s.images)
    if (!imagePath(img)) throw new Error(`source ${s.name}: missing image ${img}`);

// --- mirror every referenced image into research/refs/ ---
mkdirSync(refsDir, { recursive: true });
const used = new Set([...options.map(o => o.image).filter(Boolean),
  ...sources.flatMap(s => s.images)]);
let copied = 0;
for (const img of used) {
  copyFileSync(imagePath(img), join(refsDir, img));
  copied++;
}

writeFileSync(join(here, 'data.js'),
  `// Generated by build.mjs\nwindow.catalog = ${JSON.stringify({ topics, options, sources })};\n`);

console.log(`${options.length} options, ${sources.length} sources, ${copied} images -> research/refs/`);
