import { useEffect, useState } from 'react';
import { listAccounts } from '../accounts/api';
import { API_ENGINE_IDS, BOT_ENGINE_CHOICES, INSTALLED_ONLY_ENGINES, type BotEngineChoice, type MajarraBridge } from '../bridge';
import { runsOnPlan } from '../bots/draft';
import { getDevin } from '../connections/devin';
import { getModelApis } from '../connections/modelApi';
import { detectEngine, installedEngines } from '../engines/api';
import { checkDraft } from './api';
import { TEAM_ASKS_DEFAULT, type TeamRoleView } from './model';
import { TEAM_ROLES_MAX } from './teamDraft';

/** Whether an engine can start: main's answers, put together. `unknown`: main has not said, so nothing is said about it. */
export type EngineState = 'ready' | 'signedOut' | 'noKey' | 'notFound' | 'unknown';
export interface EngineFact {
  state: EngineState;
  /** Its terms are checked, so a role may be on it. */
  allowed: boolean;
  /** It may work with nobody there. */
  alone: boolean;
}
export type EngineFacts = Readonly<Record<BotEngineChoice, EngineFact>>;

const everyEngine = (of: (e: BotEngineChoice) => EngineFact): EngineFacts => Object.fromEntries(BOT_ENGINE_CHOICES.map((e) => [e, of(e)])) as unknown as EngineFacts;
const NOTHING_KNOWN = everyEngine(() => ({ state: 'unknown', allowed: true, alone: true }));

/** Asks main about every engine at once: a team that has one role on each, never saved. Main's terms are the only judge. */
async function refused(bridge: MajarraBridge, botId: string, unattended: boolean): Promise<ReadonlyMap<BotEngineChoice, string>> {
  const out = new Map<BotEngineChoice, string>();
  for (let at = 0; at < BOT_ENGINE_CHOICES.length; at += TEAM_ROLES_MAX) {
    const engines = BOT_ENGINE_CHOICES.slice(at, at + TEAM_ROLES_MAX);
    const roles = engines.map((engine, i): TeamRoleView => ({ id: `r${String(i)}`, kind: 'custom', label: engine, part: null, botId: null, engine, model: null, effort: null, stage: i, reviews: null, backups: [], capUsd: null, minutes: null }));
    const answer = await checkDraft(bridge, { id: null, name: '', botId, style: 'work', quick: false, asks: TEAM_ASKS_DEFAULT, roles: [] }, roles, unattended);
    if (answer.ok) for (const { roleId, code } of answer.value) out.set(engines[Number(roleId.slice(1))] as BotEngineChoice, code);
  }
  return out;
}

export async function readEngineFacts(bridge: MajarraBridge, botId: string): Promise<EngineFacts> {
  const [accounts, claude, installed, apis, devin, here, away] = await Promise.all([
    listAccounts(bridge),
    detectEngine(bridge),
    installedEngines(bridge),
    getModelApis(bridge),
    getDevin(bridge),
    refused(bridge, botId, false),
    refused(bridge, botId, true),
  ]);
  const stateOf = (engine: BotEngineChoice): EngineState => {
    if ((API_ENGINE_IDS as readonly string[]).includes(engine)) {
      const api = apis.ok ? apis.value.find((p) => p.id === engine) : undefined;
      return api?.place !== 'cloud' ? 'unknown' : api.hasKey ? 'ready' : 'noKey';
    }
    if (engine === 'devin') return !devin.ok ? 'unknown' : devin.value.hasKey ? 'ready' : 'noKey';
    const mine = accounts.ok ? accounts.value.accounts.filter((a) => a.engine === engine) : [];
    if (mine.some((a) => !a.needsSignIn)) return 'ready';
    if (mine.length > 0) return 'signedOut';
    if (engine === 'claude') {
      if (claude.kind !== 'detected') return 'unknown';
      return claude.result.state === 'ready' ? 'ready' : claude.result.state === 'signed_out' ? 'signedOut' : 'notFound';
    }
    if (installed.includes(engine)) return 'ready';
    return bridge.channels.includes('engine.installed') && INSTALLED_ONLY_ENGINES.includes(engine) ? 'notFound' : 'unknown';
  };
  return everyEngine((engine) => ({ state: stateOf(engine), allowed: here.get(engine) !== 'ENGINE_TERMS_NOT_CHECKED', alone: !away.has(engine) }));
}

/** What every engine can do now, read again whenever the person comes back to the window: they may have signed in meanwhile. */
export function useEngineFacts(bridge: MajarraBridge, botId: string): EngineFacts {
  const [facts, setFacts] = useState(NOTHING_KNOWN);
  useEffect(() => {
    let live = true;
    const read = () =>
      void readEngineFacts(bridge, botId).then((now) => {
        if (live) setFacts(now);
      });
    read();
    window.addEventListener('focus', read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
    };
  }, [bridge, botId]);
  return facts;
}

/** The engines a ready-made team is put on: ready ones that run on a plan, else any ready one. A key costs money, so it is only taken when nothing else is there. */
export function readyEngines(facts: EngineFacts): BotEngineChoice[] {
  const ready = BOT_ENGINE_CHOICES.filter((e) => facts[e].state === 'ready' && facts[e].allowed);
  const onPlan = ready.filter(runsOnPlan);
  return onPlan.length > 0 ? onPlan : ready;
}
