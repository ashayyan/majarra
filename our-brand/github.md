# GitHub

**Owner's pick:** GH-05 Contribution heatmap.

## Proposed decisions (shown in the prototype)

- **Repo detail view:** `majarra/desktop` card — 12-week contribution grid in
  stepped ink levels, recent commits, PR list with state chips.
- **The pending PR is the approval surface:** "PR #47 — mira/review-notes →
  main, +184 −12 across 3 files" is the same object the Needs-you card and
  Review dialog act on. Approving flips it to *open*; declining marks it *not
  opened* (no PR ever existed — it is never called "closed") — the view, band
  mini and feed all update together.
- **Mini heatmap in the KPI band:** same stepped levels, the last 7×7 days of
  the same fixture, always visible.
- **Simulated and marked:** the card says "local sample — no live
  connection"; SH-17's folder-tab silhouette is reserved for this surface.

## Privacy / user control (guidance)

- Repo connection is opt-in, per-repo, revocable; the view shows which account
  and scope is in use. The prototype does not connect to anything.
- Never mirror private repo data into shared surfaces without an explicit
  toggle; contribution counts only, no code content in the sky.
