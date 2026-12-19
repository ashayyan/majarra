# UX

**Owner's picks:** UX-01 Home answers "what needs me, what is happening" ·
UX-04 Ask before acting · UX-05 Watch the bot work, take control · UX-06 Show
what a bot learned · UX-07 Show the source of a task · UX-08 Plain promises
before a permission · UX-09 Cost proven, not hidden · UX-10 The agent as a
role · UX-12 Numbered steps as personality.

## Proposed decisions (shown in the prototype)

| Pick | In the prototype |
|---|---|
| UX-01 | Sky opens with "Needs you" (the one pending request) above "Recent activity" — the home answers both questions at a glance. |
| UX-04 | External action (open PR #47) is **gated**: a Review dialog states source, action, scope; Approve/Decline only. Nothing external happens from the sky. |
| UX-05 | Focus shows the live work screen; **Pause work** (take control) freezes the bot — an event chain stops at its step (announced, nothing counted) and resumes from there on the next trigger. |
| UX-06 | Work thread shows "Instructions you set ✓" — the learned instruction trace — plus exact growth counts. |
| UX-07 | Every feed row and the review card name a source (`task #131`, `GitHub issue #88`, `you, directly`). |
| UX-08 | The review dialog makes one plain promise: "reversible demo — nothing is sent". (Guidance: production keeps this pattern — scope + reversibility before any permission.) |
| UX-09 | Cost is always exact: `$4.20 / $10.00` cap, per-bot cents in Focus, per-step ¢ deltas in the feed. |
| UX-10 | Bots are *roles* (Research/Code/Writing/Review) with names — not generic assistants. |
| UX-12 | The event chain is numbered digest tasks (#131 → #133 — #132 is permanently Mira's PR task) — the log is the personality. |

## Gates

- **Approval cannot be bypassed:** pausing a bot never clears its pending
  request; declining keeps a feed trace. Escape closes the dialog *undecided*.
- **Honesty:** simulated data says so ("Sample data", "local sample — no live
  connection"); a paused bot stops its chain with a feed note — announced, not hidden.
- **Status announcements:** one `aria-live="polite"` line reports outcomes;
  state changes also exist as text — nothing is colour-only.
