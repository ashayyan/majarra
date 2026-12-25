import type { MajarraBridge } from '../bridge';
import { localStore } from '../shell/localStore';
import { mayKeepWords } from './api';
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

const toKeep = ({ key, history }: Desk): KeptDraft => ({ key, start: history.past[0] ?? history.now, now: history.now });
/** Every word that would be stored. */
const wordsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(wordsIn) : []);

/** What main said about the words a draft had: whether they may stay on the disk. `may` is null until it answers. */
const judged = new Map<string, { readonly words: string; readonly may: boolean | null }>();
let latest: readonly { readonly draft: KeptDraft; readonly words: string }[] = [];
/** Main's answer about the words as they are now; null while there is none. */
const mayKeep = ({ draft, words }: (typeof latest)[number]): boolean | null => {
  const said = judged.get(draft.key);
  return said?.words === words ? said.may : null;
};

/** Stores the drafts that hold no key, once main has judged every one of them. */
function write(): void {
  if (latest.some((d) => mayKeep(d) === null)) return;
  const next = latest.filter(mayKeep).map(({ draft }) => draft);
  if (JSON.stringify(next) !== JSON.stringify(kept.get())) kept.set(next);
}

/**
 * Keeps them on this computer, for when the app starts again. A draft that holds a key is never
 * written: it stays in memory while the app runs, and what was stored of it before is taken out.
 */
export function keepDesks(bridge: MajarraBridge, desks: readonly Desk[]): void {
  latest = desks.slice(-KEPT_MAX).map((desk) => {
    const draft = toKeep(desk);
    return { draft, words: wordsIn([draft.start, draft.now]).join('\n') };
  });
  for (const key of judged.keys()) if (!latest.some((d) => d.draft.key === key)) judged.delete(key);
  for (const { draft, words } of latest) {
    if (judged.get(draft.key)?.words === words) continue;
    judged.set(draft.key, { words, may: null });
    void mayKeepWords(bridge, words).then((may) => {
      // Something was typed meanwhile: the answer to that decides.
      if (judged.get(draft.key)?.words !== words) return;
      judged.set(draft.key, { words, may: may === true });
      write();
    });
  }
  write();
}
export const keptDesks = (): readonly Desk[] => kept.get().map(({ key, start, now }) => ({ key, history: { now, past: [start], future: [], as: null } }));
