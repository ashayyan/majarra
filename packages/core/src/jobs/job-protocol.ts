import {
  CLARIFY_QUESTIONS_MAX,
  CLARIFY_QUESTION_MAX,
  JOB_ITEMS_MAX,
  JOB_TREE_DEPTH_MAX,
  WAIT_HOURS_DEFAULT,
  WAIT_HOURS_MAX,
  appKey,
  botBlockSchema,
  clarifySchema,
  planSchema,
  readBlocks,
  type BlockKind,
  type BotBlock,
  type Evidence,
  type GodModeSessionView,
  type JobPlan,
  type ParkedKind,
} from '@majarra/shared';
import { z } from 'zod';
import { SCRIPT_CHECKS } from './script-checks.js';
import { documentWords, mailWhat } from './evidence.js';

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
  /** P12-B11: questions before the plan; only a first planning turn that offered them takes them. */
  | { readonly kind: 'clarify'; readonly questions: readonly string[] }
  | { readonly kind: 'none' };

/** The last majarra block of a reply, checked; `none` when there is none or it does not parse. */
export function readSignal(reply: string): BotSignal {
  const last = readBlocks(reply, ['plan', 'done', 'blocked', 'clarify']).at(-1);
  if (!last) return { kind: 'none' };
  if (last.name === 'done') return { kind: 'done' };
  let json: unknown;
  try {
    json = JSON.parse(last.body);
  } catch {
    return { kind: 'none' };
  }
  if (last.name === 'plan') {
    const plan = planSchema.safeParse(json);
    return plan.success ? { kind: 'plan', plan: plan.data } : { kind: 'none' };
  }
  if (last.name === 'clarify') {
    const clarify = clarifySchema.safeParse(json);
    return clarify.success ? { kind: 'clarify', questions: clarify.data.questions } : { kind: 'none' };
  }
  const block = botBlockSchema.safeParse(json);
  return block.success ? { kind: 'blocked', block: block.data } : { kind: 'none' };
}

/** God mode (2026-12-24): a choice the bot made itself instead of asking. */
export interface Choice {
  readonly question: string;
  readonly choice: string;
  readonly why: string;
  readonly instead: readonly string[];
}

/** Most choices taken from one reply. */
const CHOICES_MAX = 10;
const choiceSchema = z.object({
  question: z.string().trim().min(1).max(300),
  choice: z.string().trim().min(1).max(300),
  why: z.string().trim().max(500).default(''),
  instead: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
});

/** The choices a reply tells of, in order. They stand anywhere in it, beside the one block that ends it. */
export function readChoices(reply: string): Choice[] {
  const out: Choice[] = [];
  for (const { body } of readBlocks(reply, ['chose'])) {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      continue;
    }
    const choice = choiceSchema.safeParse(json);
    if (choice.success) out.push(choice.data);
    if (out.length === CHOICES_MAX) break;
  }
  return out;
}

const scriptOf = (name: string): string | undefined => (SCRIPT_CHECKS as Record<string, string>)[name];

const describeEvidence = (e: Evidence): string => {
  if (e.kind === 'file') return `the file ${e.path} exists and is not empty`;
  if (e.kind === 'url') return `${e.url} loads`;
  if (e.kind === 'site') return `the live site ${e.url} answers 200${e.contains !== undefined ? ` and its page shows "${e.contains}"` : ''}`;
  if (e.kind === 'mail') return `${mailWhat(e)} arrives in the person's mail after this step (I wait up to ${e.hours ?? WAIT_HOURS_DEFAULT} hours for it)`;
  if (e.kind === 'queue') return `an item arrives on the "${e.queue}" queue after this step (I wait up to ${e.hours ?? WAIT_HOURS_DEFAULT} hours for it)`;
  if (e.kind === 'document') return `the document ${e.path} opens as ${documentWords(e.path)}${e.contains !== undefined ? ` and says "${e.contains}"` : ''}`;
  const script = scriptOf(e.name);
  return script
    ? `the workspace's package.json "${script}" script passes (a script that cannot fail, like "exit 0", does not count)`
    : `the "${e.name}" check passes`;
};

/** One line on what the named checks run, for the plan. */
const checksHelp = (checks: readonly string[]): string[] => {
  const scripts = checks.filter((c) => scriptOf(c)).map((c) => `"${c}" runs the "${scriptOf(c)}" script`);
  return scripts.length > 0 ? [`A check runs the workspace's own package.json script: ${scripts.join(', ')}. Prefer one when the step is code.`] : [];
};


/**
 * P12-D1: the waits a plan may use, offered only when mail can be read or a queue is set up. The
 * mail's own words never reach the bot: the step only learns that it came.
 */
const waitHelp = (mail: boolean, queues: readonly string[]): string[] => {
  const kinds = [
    ...(mail ? ['{"kind": "mail", "from": an address or @domain, "subject": text in the subject, "hours": 1 to ' + String(WAIT_HOURS_MAX) + '} (from or subject, or both)'] : []),
    ...(queues.length > 0 ? [`{"kind": "queue", "queue": one of ${queues.map((q) => `"${q}"`).join(', ')}, "hours": 1 to ${WAIT_HOURS_MAX}}`] : []),
  ];
  if (kinds.length === 0) return [];
  return [
    `When a step has to wait for someone else (a reply, a confirmation mail, a build or form that reports back), its evidence can be ${kinds.join(' or ')}. I do the step once, then wait for the item to arrive, up to "hours" (default ${WAIT_HOURS_DEFAULT}), and ask the person if it does not. Use a wait only after a step that makes the item come; never wait for something nobody was asked for.`,
  ];
};

/**
 * Agents (2026-12-19): a goal with several parts is planned as a task with subtasks, and a task
 * can be planned for helpers. Subtasks are worked before the task they make up.
 */
const TREE_HELP = `When the goal has several parts (for example "do 1, 2, 3 … 8"), plan one task for the whole and a subtask for each part, in order after it: give each subtask "parent", the index (from 0) of its task in this list. A subtask may have subtasks of its own, ${JOB_TREE_DEPTH_MAX} levels at most. A task with subtasks may leave out "evidence": it is done once every subtask passes its own check. Set "by": "helpers" on a task or subtask you will hand to helpers working at the same time with your team__delegate tool, and "by": "self" on one you will do yourself.`;

const SITE_HELP =
  'When the goal puts something on the web, a later step deploys it with the deploy tools of the apps the person connected (Vercel, Netlify, Cloudflare), and that step\'s evidence is the site check on the live address, with "contains" set to text from the page you built, so a parked or old page does not count.';

/** Most connected app names the plan prompt lists. */
const APPS_LISTED_MAX = 40;

/** P11-B8: what the plan says about the apps each step needs and the steps that book or buy. */
const appsHelp = (apps: readonly string[]): string[] => {
  const keys = [...new Set(apps.map(appKey).filter((k) => k.length > 0))].slice(0, APPS_LISTED_MAX);
  return [
    keys.length > 0
      ? `Apps the person connected, by the names steps use: ${keys.map((k) => `"${k}"`).join(', ')}.`
      : 'The person has not connected any apps yet.',
    'Goals are not only code: a goal can be a booking, an order, a purchase or work in the person\'s apps. For each step that works in an app or site (a design tool, a database, a host, a shop, a booking site, a calendar), list it in "needs" with a short lower-case name (letters, digits, -), using the connected name when it is one of those. If no connected app can do a step, still plan it and name the app it needs: I ask the person to connect what is missing before any work starts, so never leave a step out or fake it because an app is missing.',
    'Mark a step "pays": true when it books, orders or buys anything, or puts money down. Such a step waits for the person\'s yes to the exact purchase before it goes through.',
  ];
};

/**
 * P11-B7: with Figma or Canva connected, a step that uses a design brings it into the workspace with
 * Majarra's design tools, so the job checks a file instead of the bot's word.
 */
const designHelp = (apps: readonly string[]): string[] => {
  const keys = new Set(apps.map(appKey));
  const tools = [
    ...(keys.has('figma') ? ['design__save_figma_frame (a picture of a frame) and design__save_figma_variables (its colours, type and spacing)'] : []),
    ...(keys.has('canva') ? ['design__save_canva_design (an export of a Canva design)'] : []),
  ];
  if (tools.length === 0) return [];
  return [
    `When a step uses a design from the person's design app, that step saves it into the workspace with ${tools.join(' or ')}, and its evidence is {"kind": "file", "path": "design/<name>.<type>"} with the name you will give the tool. Later steps build from that file.`,
  ];
};

const BLOCKED_HELP = `If you cannot go on without the person (a sign-in, a payment, a human check, or a decision only they can make), do everything you can first, then end with:
\`\`\`majarra-blocked
{"kind": "login" | "payment" | "captcha" | "decision", "question": "one short question", "prepared": "what you already got ready"}
\`\`\`
Never type a password, card number or one-time code yourself. A sign-in, a payment and a human check (a captcha) are the person's to do: prepare everything around them and ask; never solve a captcha or get around one, and never pay without the person's yes. Never ask the person the same thing twice: once they answered, go on with what they said.`;

const PAY_PREPARE = `This step books or buys something, so it needs the person's yes first. Get everything ready up to the last button that pays, books or orders, and do not press it. Then end with a majarra-blocked block of kind "payment" whose "prepared" says what it is, from whom, the exact total with tax and fees, and the date or delivery if there is one, and add "total": {"amount": 0.00, "currency": "SAR", "seller": "shop.example"} with that exact total, its three-letter currency and who is paid (the web address of the shop, or the name of the connected app that takes the payment). If an earlier attempt already went through, say so instead of buying again.`;

/**
 * P11-B9: where no connected app covers a step, Majarra's own browser can, and the person can
 * watch it. Said in every step, since a bot without the tools simply does not have them.
 */
export const BROWSER_HELP = `If no connected app can do this step and you have Majarra's browser tools (web_browser__open and the rest), use them; the person can watch the page. A password, card number or one-time code is never yours to type: call web_browser__ask_person for that step and wait until they hand back.`;

/** Agents (2026-12-19): a step planned for helpers. */
const HELPERS_STEP =
  'You planned this step for helpers: if you have the team__delegate tool, split it into parts that do not depend on each other and hand each to a helper (as many as the parts need; name another bot for a part when it suits that bot better). Check their answers, put the results together, and do any part that failed yourself. Without the tool, do it all yourself.';

/** Agents (2026-12-19): the person turned on Goal mode. */
const GOAL_MODE_NOTE =
  'Goal mode is on: keep working until the check passes. Do not stop to report progress or ask whether to go on; stop only with a majarra-blocked block for something only the person can do.';

/** God mode (2026-12-24): as PAY_PREPARE, but the yes comes from the spending cap. */
const PAY_PREPARE_GOD = `This step books or buys something, so Majarra counts it against the spending cap first. Get everything ready up to the last button that pays, books or orders, and do not press it. Then end with a majarra-blocked block of kind "payment" whose "prepared" says what it is, from whom, the exact total with tax and fees, and the date or delivery if there is one, and add "total": {"amount": 0.00, "currency": "SAR", "seller": "shop.example"} with that exact total, its three-letter currency and who is paid (the web address of the shop, or the name of the connected app that takes the payment). Within the cap you are told to go on at once; without the total it waits for the person. If an earlier attempt already went through, say so instead of buying again.`;

const BROWSER_GOD = `If no connected app can do this step and you have Majarra's browser tools (web_browser__open and the rest), use them. A password, card number or one-time code is never yours to type: call web_browser__ask_person for that step. The page is kept for the person, the browser stays yours, and the step waits for them.`;

/** God mode (2026-12-24): what the plan says about the order, since a step that waits holds back only those that need it. */
const AFTER_HELP = `Give each step that needs an earlier one "after": the indexes (from 0) of the steps it needs done first, and only those: [{"title": "…", "evidence": {…}}, {"title": "…", "evidence": {…}, "after": [0]}]. A step that has to wait for the person holds back only the steps that name it, so a wrong "after" stops work that could go on. Plan the whole goal, from the first step to the last, with what the person has to do as steps of their own. An app that is not connected does not stop the goal: the step is first tried another way. Do not ask anything now: where the goal leaves something open, choose, and write the choice down.`;

/** Told to a step that was cut off by a restart. */
export const REDO_NOTE = 'You worked on this step before Majarra was restarted, and nobody wrote down how far you came. Look at what is already done before you do any of it again: files, installed programs, sent mail, orders.';

const CHOSE_HELP = `\`\`\`majarra-chose
{"question": "what was open", "choice": "what you took", "why": "in one sentence", "instead": ["the other options"]}
\`\`\``;

/**
 * God mode (2026-12-24): the rules a covered goal carries in place of "ask the person". The person
 * said yes to the whole goal once and reads one report at the end.
 */
export function goalGodNote(session: Pick<GodModeSessionView, 'target' | 'cap' | 'spent' | 'currency'>): string {
  const left = Math.max(0, Math.round((session.cap - session.spent) * 100) / 100);
  return [
    `God mode is on for this goal${session.target.kind === 'machine' ? ', on the connected computer this chat works on' : ''}. The person said yes to all of it in advance and is not here to answer. Carry it to the end yourself.`,
    'Never ask whether to go on, and never ask the person to choose. When something is open, take the option you would recommend, go on, and write it down with this block anywhere in your reply, once for each choice:',
    CHOSE_HELP,
    'When a step does not run, Majarra tells you why. A step that waits for the person or is refused stays that way: do not look for a way around it. Do everything else the step can do without it.',
    `Money: ${left} ${session.currency} is left for this goal. A purchase goes through only as a majarra-blocked block of kind "payment" with its exact total, or through a payment tool that names its amount.`,
    'Never invent a key, a password or a code, and never write one into a file yourself. If you have the secrets__write_env tool, it puts the person\'s saved secrets into a .env file by name.',
  ].join('\n');
}

const BLOCKED_GOD = `Some things stay the person's: a sign-in, a human check (a captcha), a payment over the cap. Do everything around them first, then end with:
\`\`\`majarra-blocked
{"kind": "login" | "payment" | "captcha" | "decision", "question": "one short sentence on what the person has to do", "prepared": "what you already got ready"}
\`\`\`
That step then waits for the person and you get the next one. Use "decision" only when no choice is yours to make, because it cannot be undone or gives away something private. Never type a password, card number or one-time code yourself, never solve a captcha or get around one, and never pay without the yes.`;

const PAY_APPROVED = `The person said yes to the purchase shown to them. Complete exactly that purchase once. If the item, seller or total is not what they saw, do not pay: end with a new majarra-blocked block of kind "payment" that shows what changed.`;

/**
 * P12-B11: on the first planning turn only, the bot may ask a few questions instead of guessing
 * at something that would change the plan. It is asked once; after the answer it must plan.
 */
const CLARIFY_HELP = `Before you plan, check whether the goal leaves out something only the person can say and that would change the plan a lot (which one, how many, a date, a budget, a place, a style). If it does, you may ask first, once, instead of planning: end with the block below, with at most ${CLARIFY_QUESTIONS_MAX} short questions (each under ${CLARIFY_QUESTION_MAX} characters, in the person's language). Ask nothing you can sensibly decide yourself or find out in their apps; if the goal is clear enough, plan now.
\`\`\`majarra-clarify
{"questions": ["…"]}
\`\`\``;

/**
 * P11-B2: what the next turn is told with the person's answer to a block, by kind. A sign-in and a
 * human check stay the person's, and an answer to a payment is never the bot's yes to pay: only
 * approving a `purchase` in the app is.
 */
const ANSWER_NOTE: Partial<Record<BlockKind | ParkedKind, string>> = {
  login: 'You asked the person to sign in. The person signs in themselves; never type a password or one-time code. If you are still signed out, say what you see in a decision block instead of asking for the sign-in again.',
  captcha: 'You asked the person to pass a human check. Human checks are theirs: never solve one yourself, skip it, or get around it with a tool or service.',
  payment: 'This answer is not a yes to pay: never pay, book or order anything yourself on it. If the person says they paid, check that it went through and go on.',
};

/** P11-B2: the person's answer to a block as the next turn gets it, with that kind's note. */
export function blockAnswer(kind: BlockKind | ParkedKind | undefined, text: string): string {
  const note = kind === undefined ? undefined : ANSWER_NOTE[kind];
  return note === undefined ? text : `${text}\n(${note})`;
}

/** P11-B2: one block's question as compared with another's: case, width and spacing do not count. */
const askedAs = (question: string): string => question.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** P11-B2: the bot asks what it asked before (same kind, same question). */
export function sameBlock(a: BotBlock, b: BotBlock): boolean {
  return a.kind === b.kind && askedAs(a.question) === askedAs(b.question);
}

/** P11-B2: why a repeated question is not put to the person again; the bot reads it on its next try. */
export function repeatedQuestion(question: string, where: string): string {
  return `you already asked the person "${question.slice(0, 200)}" ${where} and they answered it; their answer is earlier in this chat. Go on with what they said, or ask something new`;
}

/** God mode: what the bot is told when it asks the person to choose. */
export const nobodyThere = (question: string): string =>
  `you asked "${question.slice(0, 200)}", and nobody is there to answer: take the option you would recommend, write it down in a majarra-chose block and go on`;

const ASKED_FOR: Record<BotBlock['kind'], string> = {
  login: 'for the same sign-in',
  payment: 'for the same payment',
  captcha: 'for the same human check',
  decision: 'the same question',
};

/*
 * Why a try did not count when the bot broke a rule. The person reads these on the step, so they
 * say what happened; what the bot has to do about it is `failureForBot`.
 */
export const askedAgain = (block: BotBlock): string => `The bot asked ${ASKED_FOR[block.kind]} again: "${block.question.slice(0, 200)}"`;
export const askedAlone = (question: string): string => `The bot asked "${question.slice(0, 200)}" while nobody was there to answer`;
export const PAY_NOT_SHOWN = 'The bot did not stop before paying to show what it buys, from whom and the exact total';

/** Why the last try did not pass, as the bot's next try reads it. */
function failureForBot(failure: string): string {
  const [, again] = /^The bot asked (?:for )?the same [a-z -]+ again: "([\s\S]*)"$/.exec(failure) ?? [];
  if (again !== undefined) return repeatedQuestion(again, 'at this step');
  const [, alone] = /^The bot asked "([\s\S]*)" while nobody was there to answer$/.exec(failure) ?? [];
  if (alone !== undefined) return nobodyThere(alone);
  return failure === PAY_NOT_SHOWN ? 'a step that books or buys must stop before paying and end with a payment block that shows what, from whom and the exact total' : failure;
}

/**
 * The first turn: turn the goal into a checklist with a provable check per item. `apps` are the
 * connected apps' names; `missing` the apps an earlier plan needed that the person did not connect.
 * `clarify` (P12-B11) lets this turn ask its questions first instead.
 */
export function planPrompt(
  goal: string,
  checks: readonly string[],
  options: {
    readonly retry?: boolean;
    readonly answer?: string | null;
    readonly apps?: readonly string[];
    readonly missing?: readonly string[];
    readonly clarify?: boolean;
    /** P12-D1: mail can be read, so a step may wait for a mail. */
    readonly mail?: boolean;
    /** P12-D1: the queues a step may wait on. */
    readonly queues?: readonly string[];
    /** P11-B2: why the last planning turn's block was not put to the person (it asked that before). */
    readonly repeated?: string;
    /** God mode (2026-12-24): its rules (goalGodNote); the bot then plans without asking. */
    readonly god?: string;
  } = {},
): string {
  const named = checks.length > 0 ? ` or {"kind": "check", "name": one of ${checks.map((c) => `"${c}"`).join(', ')}}` : '';
  return [
    `Goal: ${goal}`,
    '',
    `Work this goal to the end. First, break it into at most ${JOB_ITEMS_MAX} steps in order. Each step needs evidence I can check myself: {"kind": "file", "path": a file in the workspace}, {"kind": "url", "url": a page that must load}, {"kind": "site", "url": a live https address, "contains": text the page must show}, {"kind": "document", "path": a .docx, .pptx, .pdf, .xlsx or .xlsm in the workspace, "contains": text it must hold, in a workbook the text of a cell}${named}. Write documents and slide decks with the documents__write tool.`,
    TREE_HELP,
    ...checksHelp(checks),
    ...waitHelp(options.mail === true, options.queues ?? []),
    SITE_HELP,
    ...appsHelp(options.apps ?? []),
    ...designHelp(options.apps ?? []),
    ...(options.god === undefined
      ? ['Reply with the plan only, ending with the block below. If you cannot plan without the person, use the majarra-blocked block instead.']
      : [AFTER_HELP, 'Reply with the plan only, ending with the block below.']),
    '```majarra-plan',
    '[{"title": "…", "evidence": {…}, "needs": ["app"], "pays": false}, {"title": "…", "by": "helpers"}, {"title": "…", "evidence": {…}, "parent": 1}]',
    '```',
    ...(options.answer ? ['', `The person answered your question: ${options.answer}`] : []),
    ...(options.missing && options.missing.length > 0
      ? [
          '',
          `Your last plan needed ${options.missing.map((k) => `"${k}"`).join(', ')}, and the person did not connect ${options.missing.length === 1 ? 'it' : 'them'}. Plan another way without ${options.missing.length === 1 ? 'it' : 'them'} where you can; a step that cannot be done without one still names it in "needs".`,
        ]
      : []),
    ...(options.repeated
      ? ['', `Your last reply asked ${options.god === undefined ? 'again' : 'something'}: ${options.repeated}. Plan with it now.`]
      : options.retry
        ? ['', 'Your last reply had no plan in that exact format. Send it again.']
        : []),
    ...(options.clarify ? ['', CLARIFY_HELP] : []),
    '',
    options.god ?? BLOCKED_HELP,
  ].join('\n');
}

/**
 * P12-B11: the person's answer to the questions asked before planning, kept with the questions so
 * the planning turn sees what each answer is to.
 */
export function clarifyAnswer(questions: readonly string[], text: string): string {
  const asked = questions.map((q, i) => `${i + 1}. ${q}`).join(' ');
  return `${text}\n(You asked before planning: ${asked})`;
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
  /**
   * P11-B8, a step that books or buys: `prepare` gets everything ready and stops before paying;
   * `approved` goes through with the purchase the person said yes to.
   */
  readonly pays?: 'prepare' | 'approved';
  /** P11-B8: apps the step needs that the person did not connect. */
  readonly missing?: readonly string[];
  /** Agents (2026-12-19): the title of the task this step is a subtask of. */
  readonly task?: string;
  /** Agents (2026-12-19): planned for the bot itself or for helpers. */
  readonly by?: 'self' | 'helpers';
  /** Agents (2026-12-19): Goal mode is on: keep going with a new approach rather than giving up. */
  readonly persist?: boolean;
  /** God mode (2026-12-24): its rules (goalGodNote) in place of asking the person. */
  readonly god?: string;
  /** The step was worked on before the app was restarted. */
  readonly redo?: boolean;
}): string {
  const { god } = input;
  return [
    `Goal: ${input.goal}`,
    `Step ${input.position + 1} of ${input.total}: ${input.title}`,
    ...(input.task !== undefined ? [`It is a subtask of: ${input.task}`] : []),
    `It counts as done when ${describeEvidence(input.evidence)}; I check that myself.`,
    ...(input.by === 'helpers' ? ['', HELPERS_STEP] : []),
    ...(input.answer ? ['', `The person answered your question: ${input.answer}`] : []),
    ...(input.failure ? ['', `The last attempt did not pass: ${failureForBot(input.failure)}. Try a different approach this time.`] : []),
    ...(input.redo ? ['', REDO_NOTE] : []),
    ...(god !== undefined ? ['', god] : input.persist ? ['', GOAL_MODE_NOTE] : []),
    ...(input.missing && input.missing.length > 0
      ? ['', `The person has not connected ${input.missing.map((k) => `"${k}"`).join(', ')}. Do the step another way if you can; if not, ${god ? 'end with a majarra-blocked block of kind "login"' : 'ask with a login block'} that names the app.`]
      : []),
    '',
    god ? BROWSER_GOD : BROWSER_HELP,
    ...(input.pays === 'prepare' ? ['', god ? PAY_PREPARE_GOD : PAY_PREPARE] : []),
    ...(input.pays === 'approved' ? ['', PAY_APPROVED] : []),
    '',
    'Do the work now. When the step is done, end with:',
    '```majarra-done',
    '{}',
    '```',
    god ? BLOCKED_GOD : BLOCKED_HELP,
  ].join('\n');
}
