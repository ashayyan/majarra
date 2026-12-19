# Majarra / Ember

[Renderer review](review/design-review.md) · [Brand files](brand/ember.md) ·
[Design decisions](research/design-interview.md) · [Workflow checks](experience/flows.md)

This is the approved design brief for the Windows application, not another
standalone demo. The target is the React renderer in `apps/desktop/renderer`,
the product identity in `apps/desktop/main`, and the flows between them. Do not
turn `index.html` into the product. The [Living Sky study](../our-brand/README.md)
documents the design search; its palette, fictional events and dashboard layout
are not production specifications.

## What to build

Start in the middle of someone's day. A bot has a question. Another has
finished a run. The person should see what needs attention, recognize both
bots, see what the work cost, and resume the right conversation. They should
not have to translate telemetry into a decision.

1. **Simple.** Put the current task first. Keep advanced controls available
   without exposing every setting at once. Keep a non-spatial way to find a bot.
2. **Fast.** Opening a conversation must not wait for an illustration. Reuse
   loaded data. Preserve drafts, selection and keyboard paths. Do not schedule
   a React render for every frame of an idle animation.
3. **Alive.** The person is the sun. Each bot is a character, rooms are
   constellations, and a handoff is a comet. Give each body a recognizable
   contour, attitude and movement. The ambient layer must not imply a billable
   action. Never treat spending as a measure of intelligence.
4. **Interactive.** Connect a finding to the work behind it. A selection
   updates its evidence. A dangerous action still requires a decision. A
   disconnected provider offers a way to set it up, not a simulated success.
5. **Visual.** Make one useful comparison at a time. Label the quantity, time
   range and exceptions. Keep exact values available. Prefer a short annotated
   row over a chart that does not answer a question.

## Design constraints

- The owner's **Ember** palette supersedes the earlier ivory and gold choice.
  Use the [color and interaction contract](brand/ember.md). The supplied
  halftone motif informs the artwork, not a return to pixel typography.
- Design a new, original mark that survives a 16 px taskbar. Do not reuse the
  palette publisher's logo. Use the same visual idea across the shell, setup
  experience and native icon family.
- Design in Arabic first, with `docs/ARABIC.md` open. Mirror layout, not
  code, branch names or currency expressions. Use the established product
  vocabulary, locale resources, Western digits, real plurals or neutral counts.
  Do not track Arabic letters. Test English independently.
- Reject a five-tile KPI strip, stock orbit diagrams, generic sparkles,
  indiscriminate hairlines, nested card grids, and indexed curves for quantities
  that the person needs in actual units. Keep chrome quiet in a long workday.
- Do not remove existing destinations or make users learn a shortcut to reach
  them. Design for the desktop, small windows, zoom, keyboard, both themes,
  long names, a new account, the supported maximum team, partial data and
  reduced motion.

## Work process

Use the global **Taste Skill 2.6** (`agents:design-taste-frontend`) first,
then **UI/UX Pro Max**. Verify the exact version in the heading; the older
repository copy is not the requested version. Use product workspace guidance,
not a marketing page generator. Use UX Araby, accessibility, React and
Playwright guidance for the relevant surfaces. Use the host's own models.

Have a principal designer independently challenge the product lead before
coding. Capture the disagreements, options and actual choices, not a staged
transcript. [Design interview and references](research/design-interview.md).

Trace the [screen and data map](audit/screen-inventory.md) and
[review journeys](experience/flows.md) before changing
components. Keep main in charge of paths, secrets, schedules and permissions.
Preserve the IPC contract, engine controls, approval gates, per-chat worktrees,
real account data and existing accessibility semantics. Never copy demo events
or sample prices into the production path.

Work in vertical slices. Check the actual app, both directions and themes,
including the weakest compact layout. Verify the journey from finding to
evidence using a controlled profile. Re-run the checks in `CLAUDE.md` before
committing. State which evidence comes from a browser fixture, Electron or a
connected service. Do not present a fixture as a connected account.
