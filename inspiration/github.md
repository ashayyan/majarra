# GitHub

The owner wants to connect GitHub and see what the repos are doing.

What already exists: GitHub connects through the person's own OAuth app with device flow
(`renderer/src/connections/GithubClientSection.tsx`), and bots can push and open pull requests, each step
behind an approval card (`renderer/src/code/CodePanel.tsx`). Main owns the token. What the brief adds is a
view of repo activity.

## Connecting

### GH-01 Three promises, then continue
Source: Emergent (`_taste/img/flow-github-connect-modal.jpg`). A modal: "Build features using your GitHub
data (sign-in opens in a new window)", "Private and secure", "You are in control (manage or disconnect any
time)", an optional account name, Continue.

### GH-02 Stepper with a waiting state
Source: Netlify (`_taste/img/flow-netlify-import-git.jpg`). Provider · Repository · Set up across the top; the
GitHub row says "Connecting…" and the page says "Finish signing in to GitHub in the window that opened".
For Majarra: the device-flow wait (code shown, browser opened) fits this exactly.

### GH-03 Provider cards and a numbered stepper
Source: GitBook (`_taste/img/flow-gitbook-git-sync.jpg`). GitHub and GitLab as cards with a check, steps
Connect · Configure · Sync, Authenticate at the bottom.

### GH-04 Plain settings page
Source: zeroheight in the Taste Engine flows ("Connect to GitHub": hosting choice, a share-with-team
checkbox, Back and Continue).

## Showing repo activity

### GH-05 Contribution heatmap
Sources: GitHub's own contribution grid; Dribbble 27470211 (an hour × day heatmap).
Commits per day per repo, or which bot committed when, in each bot's colour.

### GH-06 Repos as planets
Source: the galaxy ideas in [galaxy.md](./galaxy.md).
Each repo a small body; open PRs as moons; a failing check dims it.

### GH-07 Activity written as verb and count
Source: rakazo ("Replied → 9 routine threads").
"Opened → 2 pull requests", "Merged → 1", "Failing → 1 check".

### GH-08 Trigger chip
Source: rakazo ("New GitHub issue" as a trigger on a bot).
A bot that wakes on a new issue or a failed check.

### GH-09 Deploy and run history as a table
Source: Netlify settings in the Taste Engine flow (deploy history tab, build logs).
For Majarra: recent CI runs with status, branch, time, the bot that triggered it.

### GH-10 Approval card for a push or PR
Source: agenta's approval card ([dashboard.md](./dashboard.md) DA-10); Majarra already shows one per step.
The redesign question is only its look.

## Questions for later (not decided here)

- Which repos appear: all the user can see, or only ones bots work on.
- Whether repo activity lives on Home or on its own screen.
- Polling interval and rate limits are main's decision, as with every schedule.
