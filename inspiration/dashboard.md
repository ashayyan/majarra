# Dashboard

The owner wants the app to open on a dashboard of stats and the important things. Charts themselves
are in [visualization.md](./visualization.md); this file is about layout and the pieces that sit on it.

What Majarra already has to show: bots and their status, rooms and threads, scheduled tasks, approvals
waiting for the person, usage and cost against the daily limit, the morning brief, trophies, and GitHub
(already connected; see [github.md](./github.md)).

## Layouts

### DA-01 KPI row, one big chart, board below
Sources: Dribbble 27521700 FlowDesk (`_sources/img/dribbble-saas-dash-27521700-shot.png`), 27470211,
25742359.
Search across the top, a large stacked chart on the left, two KPI cards stacked on the right, a four-column
board underneath. Sidebar: main nav, then projects, then members.
For Majarra: KPIs (bots running, tasks done today, spend vs daily limit), one chart (activity by bot), the
board as task states (waiting for you, running, done).

### DA-02 Three panes: roster, thread, live screen
Source: rakazo. Bot roster on the side (avatar, name, live status line, time), the bot's activity thread in the
middle, the bot's own computer on the other side with Take control.
For Majarra: Home is the roster and the galaxy; opening a planet gives this three-pane view.

### DA-03 Galaxy hero, cards around it
Sources: free-astrology, x-based (see [galaxy.md](./galaxy.md)).
The sky fills the top; stats sit as small labelled readouts on or around it, like the labels on the orbits.

### DA-04 Big number as the hero
Sources: sai-work ("13,600 tok current run cost, −91 %"), Exa usage (`_taste/img/flow-exa-usage-spend.jpg`,
"$0.83 total spend" above the chart).
One number, very large, with one qualifier. The rest is small.

### DA-05 KPI tabs above one chart
Source: ElevenLabs usage (`_taste/img/flow-elevenlabs-usage.jpg`): Usage, Character usage, Total duration,
Average cost, Billable requests as tabs; the selected tab drives the chart; linear/log and credits/USD toggles.
Five numbers, one chart, no clutter.

### DA-06 Agents grid with an assistant docked
Source: `_taste/img/flow-agents-chat-drawer.jpg`. "Not sure where to start?" suggestion chips, a grid of agent
cards, a creation chat docked at the side.

### DA-07 Setup checklist in the corner
Sources: Taskade (`_taste/img/flow-taskade-agents.jpg`, "Initialize Taskade 2/5" with points per step),
DesignPros in the Taste Engine flows ("Get started 29 % done").
A small progress card at the foot of the sidebar until setup is complete.

## Pieces

### DA-08 KPI card: number plus signed delta
Sources: all Dribbble shots ("76 +6 %", "124 +6 % vs last month"), reflow ("Productive time 74 % ↑ 3 pts").
Number, delta chip, a short qualifier. Reflow writes the unit of the delta (pts, min, %).

### DA-09 Stadium KPI
Source: Dribbble 27539233 (black full-pill cards with an arrow chip).

### DA-10 Approval card
Source: agenta. "Outreach agent wants to send an email / To lena@…", the draft body, then Approve and
send / Edit / Reject; a "3 waiting" chip; an "Asks first" state chip.
For Majarra: the most important card on the dashboard. Majarra already has approvals; this is a cleaner shape.

### DA-11 Activity written as verb and count
Source: rakazo ("Archived → 26 newsletters", "Replied → 9 routine threads", "Drafted → 6 that sound like
you · held for your read").
A bot's day in three lines.

### DA-12 Alert card
Source: Dribbble 27539233 (a red card with an arrow: the "new request" pattern).
For Majarra: "a bot is waiting for you".

### DA-13 Insight on the chart
Source: reflow (a "⚡ Claims routing · Automation opportunity" card anchored to a point on the line chart).
The dashboard explains itself where the data is.

### DA-14 Board columns with counts
Sources: Dribbble 25742359, 27470211 (dark count badges beside column titles), 27521700 (dashed dividers).

### DA-15 Card meta row
Sources: Dribbble shots (date chip, comment and attachment counts, owner avatar, thin progress bar with
"Progress 20 %").

### DA-16 Trigger chips
Source: rakazo ("Weekdays at 9:00", "New GitHub issue", "Webhook").
For Majarra: how scheduled tasks look on a bot card.

### DA-17 Instruction version timeline
Source: agenta ("Always add the dinner budget #v13 learned from Maya · just now / … / Initial instructions #v1").
For Majarra: a bot's memory and rules as a timeline on its page.

### DA-18 Rate limits with sparklines
Source: Exa usage (endpoint, limit, peak, "peak vs limit" ring, trend sparkline in one table).
For Majarra: daily limit per bot or per provider.

### DA-19 Live clock
Source: uxis-company (local time and date in the header).
Small presence signal; also useful next to scheduled-task times.

## Staging

### DA-20 The app inside a frame
Sources: Dribbble 25742359 (Safari chrome on a dark stone texture), woday (a white sheet in a black
frame), Dribbble 27813493 (the app in a rounded panel on a coloured field).
For a desktop window: the work area as one sheet, the window edge as the sky around it.
