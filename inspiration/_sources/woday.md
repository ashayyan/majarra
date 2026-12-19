# Woday — All-in-One Calendar, Tasks & Notes App for Mac

- URL: https://www.woday.app/
- What it is: marketing site for a Mac daily-planner app (calendar + tasks + notes)
- Capture status: ok (Playwright, 1440x900, 3 screenshots)

## Typography
- `"Inter Display"` 600/700 for headlines (h2 at 60px/700, tight −0.8px on h1 wordmark), `"Inter"` 400/700 for UI — from @font-face.
- Headlines sentence-case with period ("Your day, beautifully connected.", "To-dos that do so much more.").
- Body 16px/400 lh 24px; eyebrow labels small grey ("Tasks & Habits"); microcopy row under CTA ("One-time payment · Local and privacy · macOS Tahoe 26.0 or later").
- No Arabic font observed.

## Colours
- Page background: **black** `rgb(0,0,0)`; all content lives inside one huge white rounded sheet — a black frame/letterbox around a #FFF canvas (from CSS).
- Text black/greys `rgb(117,117,117)` #757575, `rgb(102,102,102)` #666.
- Single brand accent: **red** (mascot, logo — sampled ≈ #F23B2E / crimson-red; links `rgb(0,0,238)` default blue unused for branding).
- Inside product screenshots: pale tag chips — mint "Health", light-blue "Work", lavender "Ideas", red "Today" label; dark sidebar #1E1E1E-ish.
- Star rating amber (sampled ≈ #FFB800).

## Shapes & surfaces
- The page IS one card: white sheet with ~30–60px top corners floating on black.
- App screenshots presented as a giant rounded slab (dark bezel, ~30px radius, no shadow — flat).
- Feature pills: light grey chips 10–20px radii (List view / Board view / Habits / Set reminder / Subtasks / Due date…).
- Black pill CTAs (  Download) — full 120px/999px roundness.
- Inside app UI: checkbox circles, small coloured tag pills, hairline separators.

## Layout
- Nav inside the white sheet: mascot+Woday left, centered links (Features, FAQ, Updates, Pricing), black "  Download" pill right.
- Hero: app-icon-sized mascot render, one-line kicker, giant centred headline, 3-line body, 5 amber stars + "Used by 2400+ mac users", black pill CTA, triplet of reassurance microcopy.
- Sections: eyebrow + headline + paragraph + feature-pill row + huge app screenshot; mascot reappears as a large 3D render in section corners.
- Integration strip: row of app icons (Todoist etc.) under a 2-line statement.

## Motion & animation
- Framer site (Framer Motion runtime detected; `__framer-editorbar` keyframes).
- Motion observed indirectly (scroll-in of sections typical of Framer defaults); no marquee/WebGL.

## Characters & illustration
- **Mascot: a fluffy red "W" creature** — 3D-rendered fur, two eyes, little motion marks; appears as app icon, hero logo, and a large leaning render in feature sections. Friendly, tactile, memorable.
- Otherwise only real product screenshots + small app-icon row — no illustration elsewhere.

## Data visualisation & dashboard parts
- Excellent dense-app reference in the screenshots: dark collapsible sidebar (notes/Tasks/Events, Favorites, Recent, Folders, Tags with + buttons), day-grouped task lists ("Today Oct 29", "Friday Oct 30") with checkbox circles, time tags and coloured category chips, right-hand inbox list, command bar "Search, or create anything…  ⌘K", tabbed "List view / Board view" — a serious productivity UI.
- Task rows: checkbox + title + due-time + tag chip; kanban columns visible lower.

## Copy & voice
- "Your day, beautifully connected."
- "Meet Woday, your all-in-one planner for Mac. Bring your calendar, tasks, reminders and notes together in one beautifully simple workspace."
- "To-dos that do so much more." / "One app. Endless possibilities." / "One price. Lifetime access."
- Tone: warm, unhurried, adjective-light Apple-style copy.

## Standout details
- Black frame → white sheet inversion: the whole site reads as an app window.
- The furry W mascot is the entire brand — soft 3D creature in a software context (a bot "planet" character could play this role).
- Feature-pill rows list capabilities like tags — scannable spec strip under each headline.
- App screenshots are huge and unadorned — no mockup chrome beyond a dark bezel.
- Dark sidebar + light content columns inside the product = good split-surface reference for Majarra's bot/room panes.

## Screenshots
- img/woday-1.jpg — hero (mascot, stars, CTA on white sheet)
- img/woday-2.jpg — full app window screenshot + integrations row
- img/woday-3.jpg — "To-dos" section (feature pills + big mascot render)
