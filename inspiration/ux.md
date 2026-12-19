# UX

Structure, flows and the ways the references build trust. Onboarding has its own file
([onboarding.md](./onboarding.md)), as does GitHub ([github.md](./github.md)).

## Structure

### UX-01 Home answers "what needs me, what is happening"
Sources: Dribbble dashboards (alerts and priority card first), agenta (approvals queue with "3 waiting"),
rakazo (roster with live status lines).
The order on the first screen: what is waiting for you, what is running, what got done, what it cost.

### UX-02 Space as navigation
Sources: free-astrology (click a labelled point on an orbit to go deeper), probably-dev (view
transitions between pages).
Home is the sky; a planet opens its bot; the bot opens its rooms. Moving in and out feels like zooming,
not switching tabs.

### UX-03 One thing per screen
Sources: woday, tirus, observerly (one headline, one action per section).
A working app still benefits: one focus per view, details behind a click.

## Trust and control

### UX-04 Ask before acting
Source: agenta ("Asks first" state, Approve and send / Edit / Reject).
Majarra already requires approval for risky steps; the reference shows a cleaner card for it.

### UX-05 Watch the bot work, take control
Source: rakazo (live view of the bot's computer, Take control).

### UX-06 Show what a bot learned
Source: agenta (instruction versions with "learned from Maya · just now").
Corrections become visible, versioned rules the person can roll back.

### UX-07 Show the source of a task
Source: tirus (a drawn line from the quote in the voice note to the task it produced).
For Majarra: link each task to the message that asked for it.

### UX-08 Plain promises before a permission
Source: the Emergent GitHub modal (`_taste/img/flow-github-connect-modal.jpg`): what it unlocks, private
and secure, you are in control.

### UX-09 Cost proven, not hidden
Sources: sai-work (cost per run as the hero metric, "−91 %"), Exa (spend in the header, "$19.17").
Spend visible where it matters, against a reference.

## Voice and copy

### UX-10 The agent as a role
Sources: sai-work ("your first (robo)secretary"), rakazo (job titles: Sales Outbound, Inbox Manager, Talent
Scout, Expense Manager).
Bots introduced by the job they do.

### UX-11 Short headlines with a full stop
Sources: tirus ("One voice note after the call. Every follow-up, sorted."), woday ("Your day, beautifully
connected."), ctrl-xyz ("Take Ctrl.").
In Arabic, under `docs/ARABIC.md`: فصحى مبسطة, result first.

### UX-12 Numbered steps as personality
Source: tobia-donadon ("Four. The step everybody skips").

### UX-13 Task-first hero
Source: openclaw (use-case tabs, a quoted prompt, then the product's answer).
For Majarra: the ask bar as the hero: "what should your team do?"

## Rules from ui-ux-pro-max (`_taste/uupm-domains.txt`)

- Provide Skip and Back in any guided flow; never force a linear tour.
- Animate one or two key elements per view.
- Respect reduced motion.
- Accessibility risk notes for dark styles: text contrast 4.5:1, keyboard access, visible focus.

## Constraints that carry over from the current app

- Arabic first, right to left; every string in `ar.json` and `en.json`.
- Main is the only judge of schedules, paths and secrets; the renderer asks over IPC.
- Terminology table in `docs/ARABIC.md` (بوت، كوكب، غرفة، كوكبة، سماؤك، الحد اليومي، مهمة مجدولة).
