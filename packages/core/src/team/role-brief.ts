import { botTurn, replyText, type ModelTeam, type TeamRole, type TeamRoleKind } from '@majarra/shared';
import type { EnginePicture, HistoryTurn } from '../engines/types.js';

/**
 * What a team's role is told, and how its answer is read. The person's words are the only
 * instructions; the chat so far, other roles' answers and a reviewer's notes are quoted data.
 */

/** What each kind of role is told it does, in the words the bot reads. */
const ROLE_PART: Readonly<Record<TeamRoleKind, string>> = {
  planner: 'Turn the goal into a short, clear plan of steps for the next role. Do not do the work yourself.',
  builder: 'Do the work the plan asks for and give the whole result, not a summary.',
  executor: 'Carry out the plan step by step with the tools you have, and say what you did and how you checked it.',
  reviewer: 'Check the work against the goal and the plan: what is wrong, missing or unsafe.',
  researcher: 'Find and check the facts the work needs, and say where each one comes from.',
  merger: 'Read the answers you were given, keep what is right in each, and give one answer.',
  sidekick: 'Answer the short question you were asked, quickly and in few words.',
  custom: 'Do the part your role name says, and hand on what the next role needs.',
};

/** What a role does: the person's own words, else what its kind says. */
export const rolePart = (role: Pick<TeamRole, 'kind' | 'part'>): string => role.part ?? ROLE_PART[role.kind];

/** The most a role gets of one answer from the step just before it, and from an older step. */
export const NEAR_ANSWER_MAX = 8_000;
export const OLDER_ANSWER_MAX = 2_000;
/** The most a role gets of the chat's earlier messages: each one, and all of them. */
const HISTORY_TURN_MAX = 2_000;
const HISTORY_MAX = 8_000;
/** The longest question a role may ask the sidekick. */
const ASK_MAX = 2_000;

/** What the chat's run gives its team. */
export interface TeamTurn {
  /** The chat's own run, which the team answers. */
  readonly runId: string;
  /** The person's words, or a goal's prompt. */
  readonly text: string;
  readonly history: readonly HistoryTurn[];
  /** `plan`: the planner alone, with the words as they are. `step`: a goal's step, without that planner. `quick`: the sidekick alone. */
  readonly phase: 'chat' | 'plan' | 'step' | 'quick';
  /** The chat is in plan mode: every role that works only reads. */
  readonly access?: 'read';
  /** Every send a role makes waits for a card. */
  readonly unattended?: true;
  /** The message was sent with nobody at the computer: only engines that may work alone take part. */
  readonly alone?: true;
  /** What the person attached; each role gets it with its part. */
  readonly pictures?: readonly EnginePicture[];
}

/** The team as it works in one run: `roles` are only those that take part, the sidekick too. */
export type TeamCrew = Pick<ModelTeam, 'name' | 'style' | 'roles'>;

export interface EarlierAnswer {
  readonly role: TeamRole;
  readonly text: string;
}

export interface ReviewNotes {
  /** The reviewer's name. */
  readonly from: string;
  readonly text: string;
}

export interface RoleBrief {
  readonly text: string;
  /** Quoted data for the message; '' for none. */
  readonly context: string;
  readonly pictures?: readonly EnginePicture[];
}

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const names = (roles: readonly TeamRole[]): string => roles.map((r) => r.label).join(', ');

/** A turn of the chat as a brief quotes it: a goal is the person's sentence, and what Majarra told a bot, or was told, stays out. */
function saidIn({ role, text, speaker }: HistoryTurn): { readonly line: string; readonly byMajarra: boolean } | null {
  if (role === 'assistant') {
    const said = replyText(text).trim();
    return said === '' ? null : { line: `${speaker ?? 'The assistant'}: ${cut(said, HISTORY_TURN_MAX)}`, byMajarra: false };
  }
  const turn = botTurn(text);
  if (turn === null) return { line: `The person: ${cut(text.trim(), HISTORY_TURN_MAX)}`, byMajarra: false };
  if (turn.kind === 'plan') return { line: `The person: ${cut(turn.goal.trim(), HISTORY_TURN_MAX)}`, byMajarra: true };
  return turn.kind === 'step' ? { line: `Majarra: Step ${turn.n} of ${turn.total}: ${turn.title}`, byMajarra: true } : null;
}

function historyText(history: readonly HistoryTurn[]): string {
  const lines: string[] = [];
  let size = 0;
  const said = history.flatMap((turn) => saidIn(turn) ?? []);
  // A goal or a step that was sent again for another try is said once.
  const once = said.filter((s, i) => !s.byMajarra || said.findIndex((e) => e.line === s.line) === i);
  for (const { line } of once.reverse()) {
    size += line.length;
    if (size > HISTORY_MAX) break;
    lines.unshift(line);
  }
  return lines.length === 0 ? '' : `The chat so far\n\n${lines.join('\n\n')}`;
}

const answered = ({ role, text }: EarlierAnswer, max: number): string => `Answer of ${role.label}\n\n${cut(text, max)}`;

/** The roles of the closest step before `stage` that has any. */
function stepBefore(roles: readonly TeamRole[], stage: number): TeamRole[] {
  const before = Math.max(-1, ...roles.flatMap((r) => (r.stage !== null && r.stage < stage ? [r.stage] : [])));
  return roles.filter((r) => r.stage === before);
}

/** The message that starts a role's part. */
export function roleBrief(input: {
  readonly role: TeamRole;
  readonly team: TeamCrew;
  readonly turn: TeamTurn;
  /** Every answer of the steps before, in order. */
  readonly earlier: readonly EarlierAnswer[];
  /** Why the work came back to this role. */
  readonly notes: readonly ReviewNotes[];
}): RoleBrief {
  const { role, team, turn, earlier, notes } = input;
  const stage = role.stage ?? 0;
  const history = historyText(turn.history);
  const pictures = turn.pictures === undefined ? {} : { pictures: turn.pictures };
  if (turn.phase === 'plan') return { text: turn.text, context: history, ...pictures };
  const near = stepBefore(team.roles, stage);
  if (team.style === 'compare' && near.length === 0) return { text: `${turn.text}\n\nAnswer only: do not change files.`, context: history, ...pictures };

  const beside = team.roles.filter((r) => r.stage === stage && r.id !== role.id);
  const steps = team.roles.flatMap((r) => (r.stage !== null && r.stage > stage ? [r.stage] : []));
  const next = team.roles.filter((r) => r.stage !== null && r.stage === Math.min(...steps));
  const sidekick = team.roles.find((r) => r.kind === 'sidekick' && r.id !== role.id);
  const handOn =
    next.length === 0
      ? `Your answer goes to the person as the answer of the team, so give the final result.${turn.phase === 'step' ? ' End it with the block the words above ask for.' : ''}`
      : `Your answer goes to ${names(next)}, not straight to the person. Give what they need.`;
  const lines = [
    `You are ${role.label} in the team "${team.name}". ${rolePart(role)}`,
    `${turn.phase === 'step' ? 'The step of the goal to work on' : 'The words of the person'}:\n${turn.text}`,
    ...(beside.length > 0 ? [`${names(beside)} work beside you on other parts. Do only your own part.`] : []),
    ...(notes.length > 0 ? [`${notes.map((n) => n.from).join(', ')} sent your work back. Fix what the notes below ask for and give the whole new version.`] : []),
    ...(role.reviews !== null && near.length > 0
      ? [
          `You review the work. If it needs another pass, start your answer with a line that says only "SEND BACK:" for ${names(near)}, or "SEND BACK TO <name>:" for one of: ${names(team.roles.filter((r) => r.stage !== null && r.stage < stage))}. Say what to fix under that line.`,
        ]
      : []),
    ...(sidekick === undefined
      ? []
      : [`For a quick fact or a small side task you may ask ${sidekick.label}. End your answer with this block and nothing after it, and you get the answer before you go on:\n\`\`\`majarra-ask\nyour question\n\`\`\``]),
    handOn,
  ];
  const isNear = (e: EarlierAnswer): boolean => near.some((r) => r.id === e.role.id);
  const context = [
    history,
    ...earlier.filter((e) => !isNear(e)).map((e) => answered(e, OLDER_ANSWER_MAX)),
    ...earlier.filter(isNear).map((e) => answered(e, NEAR_ANSWER_MAX)),
    ...notes.map((n) => `Notes of ${n.from}\n\n${cut(n.text, NEAR_ANSWER_MAX)}`),
  ];
  return { text: lines.join('\n\n'), context: context.filter((c) => c !== '').join('\n\n'), ...pictures };
}

/** What the sidekick is asked, for one role. */
export function askBrief(sidekick: TeamRole, team: TeamCrew, asker: TeamRole, question: string): RoleBrief {
  return {
    text: `You are ${sidekick.label} in the team "${team.name}". ${rolePart(sidekick)}\n\n${asker.label} asks you the question below. Answer it and do nothing else.`,
    context: question,
  };
}

/** The sidekick's answer, for the role that asked. */
export const askedBrief = (sidekick: TeamRole, answer: string): RoleBrief => ({
  text: `${sidekick.label} answered your question. Go on with your part and give your whole answer.`,
  context: cut(answer, NEAR_ANSWER_MAX),
});

/** For a role whose question gets no answer. */
export const aloneBrief = (why: string): RoleBrief => ({ text: `${why} Go on alone, ask nothing more, and give your whole answer.`, context: '' });

/** For the backup that goes on with a part another engine left in the middle. */
export const GO_ON_BRIEF: RoleBrief = {
  text: 'Your part stopped in the middle. Go on from what is written above and give your whole answer. Do not repeat a step that is already done.',
  context: '',
};

/**
 * A reviewer's answer that sends the work back: only its first line that is not empty counts, so
 * the same words in a quote or further down do nothing. `to` is the name of a role in `labels`, or
 * null for the step before, which an unknown name means too.
 */
export function readSendBack(reply: string, labels: readonly string[]): { to: string | null; notes: string } | null {
  const lines = reply.trimStart().split(/\r?\n/);
  const first = /^[*_]*SEND BACK\b[*_]*(.*)$/i.exec((lines[0] ?? '').trimEnd());
  if (first === null) return null;
  let rest = (first[1] ?? '').trim();
  let to: string | null = null;
  const name = /^TO\s+(.*)$/i.exec(rest);
  if (name !== null) {
    rest = (name[1] ?? '').replace(/^[*_"]+/, '');
    const known = [...labels]
      .sort((a, b) => b.length - a.length)
      .find((l) => rest.toLowerCase().startsWith(l.toLowerCase()) && /^(?:$|[\s:*_".])/.test(rest.slice(l.length)));
    to = known ?? null;
    const colon = known === undefined ? rest.indexOf(':') : -1;
    rest = known === undefined ? (colon === -1 ? '' : rest.slice(colon)) : rest.slice(known.length).replace(/^[*_".]+/, '');
  } else if (rest !== '' && !rest.startsWith(':')) return null;
  const notes = [rest.replace(/^\s*:?[*_]*/, ''), ...lines.slice(1)].join('\n').trim();
  return { to, notes: notes === '' ? 'The reviewer sent it back without notes.' : notes };
}

const objectionHead = (from: string): string => `## What ${from} still asks for`;

/** The end of a team's answer whose reviewer sent the work back as often as it may. */
export const objection = ({ from, text }: ReviewNotes): string => `${objectionHead(from)}\n\n${text}`;

/** What such an answer ends with; null when it has none. */
export function readObjection(reply: string): ReviewNotes | null {
  const last = [...reply.matchAll(new RegExp(`^${objectionHead('(.+)')}$`, 'gm'))].at(-1);
  return last?.[1] === undefined ? null : { from: last[1], text: reply.slice(last.index + last[0].length).trim() };
}

/** Where a closing `majarra-ask` block starts in a reply, by line; -1 without one at its very end. */
function askStart(lines: readonly string[]): number {
  const end = lines.findLastIndex((l) => l.trim() !== '');
  if (end < 0 || lines[end]?.trim() !== '```') return -1;
  const open = lines.findLastIndex((l, i) => i < end && l.trimStart().startsWith('```'));
  return open >= 0 && lines[open]?.trim() === '```majarra-ask' ? open : -1;
}

/** The question a reply ends with; null when it does not end with one. */
export function readAsk(reply: string): string | null {
  const lines = reply.split(/\r?\n/);
  const start = askStart(lines);
  if (start === -1) return null;
  const question = lines.slice(start + 1, lines.findLastIndex((l) => l.trim() !== '')).join('\n').trim();
  return question === '' ? null : cut(question, ASK_MAX);
}

/** A reply without the question it ends with. */
export function withoutAsk(reply: string): string {
  const lines = reply.split(/\r?\n/);
  const start = askStart(lines);
  return start === -1 ? reply : lines.slice(0, start).join('\n').trimEnd();
}
