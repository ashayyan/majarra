import {
  JOB_ITEMS_MAX,
  botBlockSchema,
  planSchema,
  type BotBlock,
  type Evidence,
  type JobPlan,
} from '@majarra/shared';

/**
 * Goal mode's wire with the bot (P11-B1, P11-B2): what we ask on each turn, and the fenced
 * blocks the bot ends its reply with. Only the last block of a reply counts, and it is checked
 * with the strict shared schemas; anything else in the reply is ordinary text for the person.
 *
 * The evidence for each item is fixed when the plan is made. Later turns only say "done" or
 * "blocked"; the runner then runs the planned check itself, so a bot cannot move the goalposts.
 */

export type BotSignal =
  | { readonly kind: 'plan'; readonly plan: JobPlan }
  | { readonly kind: 'done' }
  | { readonly kind: 'blocked'; readonly block: BotBlock }
  | { readonly kind: 'none' };

const FENCE = /```majarra-(plan|done|blocked)[ \t]*\r?\n([\s\S]*?)```/g;

/** The last majarra block of a reply, checked; `none` when there is none or it does not parse. */
export function readSignal(reply: string): BotSignal {
  const blocks = [...reply.matchAll(FENCE)];
  const last = blocks.at(-1);
  if (!last) return { kind: 'none' };
  const body = (last[2] ?? '').trim();
  if (last[1] === 'done') return { kind: 'done' };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { kind: 'none' };
  }
  if (last[1] === 'plan') {
    const plan = planSchema.safeParse(json);
    return plan.success ? { kind: 'plan', plan: plan.data } : { kind: 'none' };
  }
  const block = botBlockSchema.safeParse(json);
  return block.success ? { kind: 'blocked', block: block.data } : { kind: 'none' };
}

const describeEvidence = (e: Evidence): string =>
  e.kind === 'file' ? `the file ${e.path} exists and is not empty` : e.kind === 'url' ? `${e.url} loads` : `the "${e.name}" check passes`;


const BLOCKED_HELP = `If you cannot go on without the person (a sign-in, a payment, a human check, or a decision only they can make), do everything you can first, then end with:
\`\`\`majarra-blocked
{"kind": "login" | "payment" | "captcha" | "decision", "question": "one short question", "prepared": "what you already got ready"}
\`\`\`
Never type a password, card number or one-time code yourself.`;

/** The first turn: turn the goal into a checklist with a provable check per item. */
export function planPrompt(goal: string, checks: readonly string[], options: { readonly retry?: boolean; readonly answer?: string | null } = {}): string {
  const named = checks.length > 0 ? ` or {"kind": "check", "name": one of ${checks.map((c) => `"${c}"`).join(', ')}}` : '';
  return [
    `Goal: ${goal}`,
    '',
    `Work this goal to the end. First, break it into at most ${JOB_ITEMS_MAX} steps in order. Each step needs evidence I can check myself: {"kind": "file", "path": a file in the workspace}, {"kind": "url", "url": a page that must load}${named}.`,
    'Reply with the plan only, ending with the block below. If you cannot plan without the person, use the majarra-blocked block instead.',
    '```majarra-plan',
    '[{"title": "…", "evidence": {…}}]',
    '```',
    ...(options.answer ? ['', `The person answered your question: ${options.answer}`] : []),
    ...(options.retry ? ['', 'Your last reply had no plan in that exact format. Send it again.'] : []),
    '',
    BLOCKED_HELP,
  ].join('\n');
}

/** One turn on one item. `failure` is why the last attempt did not pass; `answer` the person's reply to a block. */
export function itemPrompt(input: {
  readonly goal: string;
  readonly title: string;
  readonly evidence: Evidence;
  readonly position: number;
  readonly total: number;
  readonly failure?: string | null;
  readonly answer?: string | null;
}): string {
  return [
    `Goal: ${input.goal}`,
    `Step ${input.position + 1} of ${input.total}: ${input.title}`,
    `It counts as done when ${describeEvidence(input.evidence)}; I check that myself.`,
    ...(input.answer ? ['', `The person answered your question: ${input.answer}`] : []),
    ...(input.failure ? ['', `The last attempt did not pass: ${input.failure}. Try a different approach this time.`] : []),
    '',
    'Do the work now. When the step is done, end with:',
    '```majarra-done',
    '{}',
    '```',
    BLOCKED_HELP,
  ].join('\n');
}
