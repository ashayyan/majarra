import type { GodModeCurrency, ParkedKind } from '@majarra/shared';
import type { ButtonInfo } from '../browser/field-guard.js';
import type { ScreenSpot } from '../pc/screen-spot.js';
import type { ApprovalCall } from './approval-policy.js';
import { judgeFileChange, type FileChange, type Judgement, type Keep } from './command-judge.js';
import type { JudgePlace, ScriptReader } from './command-paths.js';
import type { GodFloor } from './god-floors.js';
import type { ApprovedPurchase } from './pay-pass.js';
import type { Sum } from './said-sum.js';
import { isRecord, isWindows, norm } from './step-commands.js';

/** The answers of God mode's judges, what they are given, and the judge of files that they share. */

export type StepVerdict =
  /** `sent`: it reaches other people, so the report lists it. `pass`: it uses up an open pay pass, the one for `paid`. `approved`: it is the purchase the person approved. */
  | { readonly do: 'go'; readonly sent?: true; readonly pass?: true; readonly paid?: Sum; readonly approved?: true; readonly spend?: { readonly amount: number; readonly currency: GodModeCurrency } }
  | { readonly do: 'snapshot'; readonly copies: readonly Keep[]; readonly keeps?: readonly string[] }
  | { readonly do: 'send_back'; readonly note: string }
  /** `buys`: the counted or approved purchase this button is for, with what the page says it costs: an Allow once makes that one. */
  | { readonly do: 'park'; readonly kind: ParkedKind; readonly why: string; readonly buys?: { readonly purchase: Sum; readonly costs: number } }
  | { readonly do: 'refuse'; readonly floor: GodFloor };

export interface StepJudgement {
  readonly verdict: StepVerdict;
  /** The scripts that were read, as command-judge.ts gives them. */
  readonly hashes: ReadonlyMap<string, string>;
}

/** A purchase that may be made, and who is paid when the bot said so. */
export interface OpenPurchase extends Sum {
  readonly seller?: string;
}

export interface StepContext {
  /** Where the chat's commands run and its files are; null when that cannot be told. */
  readonly place: JudgePlace | null;
  readonly reader: ScriptReader;
  /** This PC, where the connected apps run, when the chat works on another computer. */
  readonly appsAt?: { readonly place: JudgePlace; readonly reader: ScriptReader } | null;
  /** What the element at a target of Majarra's browser says and does; null when it cannot be read. */
  readonly button?: (target: string) => Promise<ButtonInfo | null>;
  /** What stands at the point an app of this PC is clicked at, or has its focus now; null when it cannot be read. */
  readonly spot?: (call: ApprovalCall, at: 'point' | 'focus') => Promise<ScreenSpot | null>;
  /** What is left of the cap. */
  readonly left: number;
  readonly currency: GodModeCurrency;
  /** The counted purchases that are open: each lets one pay button of its seller in the browser through. */
  readonly passes?: readonly OpenPurchase[];
  /** A purchase over the cap that the person approved for this chat, not made yet. */
  readonly approved?: ApprovedPurchase;
  /** A connected app that can pay is there. */
  readonly paymentReady: boolean;
}

const NOTHING: ReadonlyMap<string, string> = new Map();
export const says = (verdict: StepVerdict): StepJudgement => ({ verdict, hashes: NOTHING });
export const GO = says({ do: 'go' });
export const back = (note: string): StepJudgement => says({ do: 'send_back', note });
export const park = (kind: ParkedKind, why: string): StepJudgement => says({ do: 'park', kind, why });

export const NO_PLACE = 'Majarra cannot tell which folder this chat works in, so it cannot check this step.';

const RANK = { go: 0, snapshot: 1, send_back: 2, park: 3, refuse: 4 } as const;

/** The strictest of the answers, with every script that was read and every copy that was asked for. */
export function strictest(all: readonly Judgement[]): StepJudgement {
  const hashes = new Map(all.flatMap((j) => [...j.hashes]));
  const worst = all.reduce((a, b) => (RANK[b.verdict.do] > RANK[a.verdict.do] ? b : a)).verdict;
  if (worst.do === 'park') return { verdict: { do: 'park', kind: 'step', why: worst.why }, hashes };
  if (worst.do !== 'snapshot') return { verdict: worst, hashes };
  const copies = new Map<Keep['of'], Set<string>>();
  const keeps = new Set<string>();
  for (const { verdict } of all) {
    if (verdict.do !== 'snapshot') continue;
    for (const { of, paths } of verdict.copies) copies.set(of, new Set([...(copies.get(of) ?? []), ...paths]));
    for (const name of verdict.keeps ?? []) keeps.add(name);
  }
  return {
    verdict: { do: 'snapshot', copies: [...copies].map(([of, paths]) => ({ of, paths: [...paths] })), ...(keeps.size > 0 && { keeps: [...keeps] }) },
    hashes,
  };
}

// ---------------------------------------------------------------- files

const PATH_FIELD = /(paths?|files?|dir|directory|folder|uri|source|src|destination|dest|target|locations?)$|^(from|to)$/;
/** Fields of a file tool that hold text and look like a place by their name. */
const NOT_A_PATH = new Set(['oldstring', 'newstring', 'oldtext', 'newtext', 'newsource', 'content', 'text', 'edits', 'old', 'new', 'name']);

export const fileUri = (value: string): string => {
  if (!/^file:\/\//i.test(value)) return value;
  const rest = value.slice('file://'.length);
  try {
    return decodeURIComponent(/^\/[a-z]:/i.test(rest) ? rest.slice(1) : rest);
  } catch {
    return rest;
  }
};

/** Every path a file tool names, in any of the shapes the engines send. */
export function pathsOf(input: unknown, also?: string): string[] {
  const out: string[] = [];
  const walk = (value: unknown, key: string, depth: number): void => {
    if (depth > 4) return;
    if (typeof value === 'string') {
      if (key === also || (!NOT_A_PATH.has(norm(key)) && PATH_FIELD.test(norm(key)))) out.push(fileUri(value));
    } else if (Array.isArray(value)) for (const v of value) walk(v, key, depth + 1);
    else if (isRecord(value)) for (const [k, v] of Object.entries(value)) if (!NOT_A_PATH.has(norm(k))) walk(v, k, depth + 1);
  };
  walk(input, 'path', 0);
  return out.filter((path) => path.trim() !== '');
}

export async function files(changes: readonly FileChange[], ctx: StepContext): Promise<StepJudgement> {
  const { place, reader } = ctx;
  if (changes.length === 0) return GO;
  if (place === null) return park('step', NO_PLACE);
  const home = (path: string): string => path.replace(/^~(?=$|[\\/])/, () => place.home);
  return strictest(await Promise.all(changes.map((change) => judgeFileChange({ ...change, path: home(change.path) }, { ...place, shell: isWindows(place) ? 'powershell' : 'posix' }, reader))));
}
