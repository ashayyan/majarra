/**
 * A goal's turns are written by main for the bot (core jobs/job-protocol.ts): how to plan, what
 * counts as proof, how to end a reply. The chat shows the person the part that is theirs.
 */
export type GoalTurn = { kind: 'plan'; goal: string } | { kind: 'step'; n: string; total: string; title: string };

export function goalTurn(text: string): GoalTurn | null {
  if (!text.startsWith('Goal: ')) return null;
  const plan = /^Goal: ([\s\S]+?)\n\nWork this goal to the end\. /.exec(text);
  if (plan?.[1]) return { kind: 'plan', goal: plan[1] };
  const step = /^Goal: [\s\S]+?\nStep (\d+) of (\d+): (.+)\n[\s\S]*?It counts as done when /.exec(text);
  return step?.[1] && step[2] && step[3] ? { kind: 'step', n: step[1], total: step[2], title: step[3] } : null;
}

/** A reply without its closing block, which is the bot's note to Majarra (its plan, "done", its question). */
export const withoutGoalBlocks = (text: string): string =>
  text.includes('```majarra-') ? text.replace(/\n*^```majarra-(?:plan|done|blocked)\b[\s\S]*?(?:^```\s*?$|$(?![\s\S]))/gm, '').trimEnd() : text;
