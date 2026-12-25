# ADR 0006: A God mode session survives a crash

Status: accepted (2026-12-24; built 2026-12-25). Context: `docs/superpowers/plans/2026-12-24-god-mode.md`.

## Context

God mode is for work the person does not watch, often overnight. Sessions used to live in memory, so a crash or an
update at 2 AM ended the work, and in the morning nothing said why. A session that comes back is also a risk: it lets a
bot work without asking, so it must not come back when the person thought it was over, or when something else wrote it.

## Decision

Code: `packages/core/src/policy/god-store.ts`, `god-restart.ts`, `god-mode.ts`; `apps/desktop/main/src/god-start.ts`.

1. **A session is a row** (`god_session`, schema v59) with its place, its window, its cap and what was spent. A purchase
   is counted before it is made, so a crash in between never loses it.
2. **What becomes of it at the next start** depends on whether the person took part:

   | Since then | The session |
   |---|---|
   | Majarra crashed, or closed itself for a new version; same start of the computer; away 10 minutes at most | goes on |
   | The computer restarted, or Majarra was away for longer | is paused with the time it had left, until the person presses Carry on |
   | The person closed Majarra | has ended |

   Main leaves a mark in `settings.json` when it is closed. No mark means it went away by itself. A minute mark in the
   row says how long it was away.
3. **Each row is sealed** with an HMAC over every other column, by a key kept in the vault. A row that anything else
   changed, or that cannot be checked because there is no key, ends the session for good, and the report says so.
4. **The goal goes on from its rows.** A step that is done stays done. The step that was cut off is begun again, so what
   it did outside Majarra before the crash may be done twice. A purchase is the exception: one whose end is unknown is
   not made again and waits for the person.
5. **A copy of the data never brings one back.** When an older copy of the database is opened, God mode is off in it.

## What the seal does not do

It shows a changed row, not an old one put back: copying an earlier sealed row over a later one passes. The judge
refuses every command that touches Majarra's own data for that reason.

## Tested, and not

- `e2e/tests/god-mode.spec.ts` kills the app in the middle of a step and opens it again: the session is on, step 1 is not
  done again, the sign-in is parked and the last step is done. `features.spec.ts` closes the app: the session has ended.
  Both ran on Linux with a keyring. A Linux runner without one checks that the session ends instead.
- Not tested: the same on Windows, a real restart of the computer, sleep overnight, a real update.
