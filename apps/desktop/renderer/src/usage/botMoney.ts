import type { UsageEngineView, UsageRunView } from './api';
import { payerOf } from './engineKinds';
import { lastDays, localDay } from './format';

export const MONEY_RANGES = Object.freeze([30, 90] as const);
export type MoneyRange = (typeof MONEY_RANGES)[number];

/** One bot's cost on API keys. Costs are whole nano-dollars, as the ledger adds up. */
export interface BotMoneyRow {
  /** `older`: what the keys spent in runs that are not in the list, so no bot can be named. */
  kind: 'bot' | 'older';
  /** Null for a chat without a bot. */
  botId: string | null;
  botName: string | null;
  runs: number;
  nano: number;
  estimated: boolean;
}

export interface BotMoneyView {
  /** Most spent first; the older chats last. */
  rows: readonly BotMoneyRow[];
  /** The part background jobs spent, in the listed runs. */
  background: number;
}

const nano = (usd: number) => Math.round(usd * 1e9);

/** `runs` of the recent chats against `engines`, the ledger's own totals over the same days. */
export function botMoney(runs: readonly UsageRunView[], engines: readonly UsageEngineView[], todayDay: string, days: number): BotMoneyView {
  const from = lastDays(todayDay, days)[0] ?? todayDay;
  const mine = runs.filter((r) => {
    const day = localDay(r.startedAt);
    return payerOf(r.engine) === 'key' && day !== null && day >= from && day <= todayDay;
  });
  const bots = new Map<string | null, BotMoneyRow>();
  let background = 0;
  for (const r of mine) {
    const row = bots.get(r.botId) ?? { kind: 'bot', botId: r.botId, botName: r.botName, runs: 0, nano: 0, estimated: false };
    const cost = nano(r.costUsd ?? 0);
    bots.set(r.botId, { ...row, runs: row.runs + 1, nano: row.nano + cost, estimated: row.estimated || r.costStatus === 'estimated' });
    if (r.purpose === 'background') background += cost;
  }
  const rows = [...bots.values()].sort((a, b) => b.nano - a.nano || b.runs - a.runs);
  const keys = engines.filter((e) => payerOf(e.engine) === 'key');
  const rest = keys.reduce((s, e) => s + nano(e.costUsd), 0) - rows.reduce((s, r) => s + r.nano, 0);
  if (rest > 0) {
    rows.push({
      kind: 'older',
      botId: null,
      botName: null,
      runs: Math.max(0, keys.reduce((s, e) => s + e.runs, 0) - mine.length),
      nano: rest,
      estimated: keys.some((e) => e.costEstimated),
    });
  }
  return { rows, background };
}
