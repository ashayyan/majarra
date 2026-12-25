import { localStore } from '../shell/localStore';
import { readDraft, type TeamDraft } from './model';
import type { TeamHistory } from './teamDraft';

/** A team under the person's hands: its changes are kept until they are saved, also when they look at something else meanwhile. */
export interface Desk {
  key: string;
  history: TeamHistory;
}
/** Of a team that is not saved yet: where it began and how it is now. Undo after a restart goes from one to the other. */
interface KeptDraft {
  key: string;
  start: TeamDraft;
  now: TeamDraft;
}
const KEPT_MAX = 12;

const readKept = (stored: unknown): readonly KeptDraft[] =>
  !Array.isArray(stored)
    ? []
    : stored
        .flatMap((v: { key?: unknown; start?: unknown; now?: unknown } | null): KeptDraft[] => {
          const start = readDraft(v?.start);
          const now = readDraft(v?.now);
          return typeof v?.key === 'string' && start && now ? [{ key: v.key, start, now }] : [];
        })
        .slice(-KEPT_MAX);

const kept = localStore('majarra.team.drafts', readKept);

/** Keeps them on this computer, for when the app starts again. */
export const keepDesks = (desks: readonly Desk[]): void => kept.set(desks.slice(-KEPT_MAX).map(({ key, history }) => ({ key, start: history.past[0] ?? history.now, now: history.now })));
export const keptDesks = (): readonly Desk[] => kept.get().map(({ key, start, now }) => ({ key, history: { now, past: [start], future: [], as: null } }));
