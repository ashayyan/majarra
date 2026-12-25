# ADR 0005: A team is an engine of its own chat

Status: accepted (2026-12-24; built 2026-12-25). Context: `docs/superpowers/plans/2026-12-24-orchestra.md`, ADR 0002.

## Context

The owner wants to design a team himself: up to twelve roles, each with its own engine, model and backups, at work in
one chat. Majarra had two things that came near it. A pipeline ran 2 to 5 bots in a row from a screen of its own. A
model team ran 2 to 5 roles and answered in the chats of its roles, not where the person asked. Both had their own
way to start, to stop and to count.

## Decision

Code: `packages/core/src/team/`: `team-engine.ts` (`withTeams`), `team-runner.ts`, `role-brief.ts`, `team-rows.ts`.

1. **The team is picked for a chat, like a model** (`thread.team_id`). A turn in that chat goes to the pseudo engine
   `team`, which is wrapped around the engine router. The chat's message is one ordinary run and the team's answer is
   its reply, so Stop, queued messages, goals, export and search needed no second path.
2. **Every role works in a chat of its own**, through the orchestrator. Approvals, budgets, daily caps and the audit log
   hold for a role as for any chat. The run of the team itself has no tools, no usage and no terms row.
3. **A role gets a brief.** The person's words are the only instructions in it. The chat so far, the answers of other
   roles and a reviewer's notes are quoted data. A role never has more access than the chat, and roles whose
   answers are only compared ask every time.
4. **Each engine works by its own terms row.** With nobody at the computer only engines that may work alone take part. A
   role that is left with no engine stops the team and says so.
5. **What each role did is in rows** (schema v60). A run that was cut short goes on when the same words come again, with
   the answers it has.
6. **A pipeline is a team whose roles each name a bot.** Its screen, its channel `pipeline.start`, `core/team/pipeline.ts`
   and `ModelTeams.run` are gone. Pipelines were never saved, so nothing had to be moved. The words of an old pipeline
   are still read in its chats as they were said. A team saved by an older version loads and works in the same order.

## Not chosen

- **A second orchestrator for teams.** It would need its own approvals, caps and stop.
- **Roles as helpers of one model.** The first model would decide who works, and the person designs that here.

## Not tested

- Real models. Every test runs scripted engines (`e2e/tests/orchestra.spec.ts`, `features.spec.ts`).
- Picking an Antigravity model over ACP on a signed-in computer. The agent decides whether it honours the pick.
