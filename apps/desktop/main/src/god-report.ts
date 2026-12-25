import { godEntrySchema, type GodEntry, type GodErrorCode, type GodModeScope, type GodModeTarget, type JobItemView, type GodModeSessionView } from '@majarra/shared';
import type { FolderSnapshots, GodMode, GodModeEnabled, GodSession, GodStore, Job, JobRunner, JobStore, MachineCopies, StoredGodEntry } from '@majarra/core';
import type { GodModeForIpc } from './god-handlers.js';
import { GodRuleError, NotFoundError } from './ipc-router.js';

/** Entries of one session the window gets, the latest. */
const ENTRIES_MAX = 2000;
const NAMED_MAX = 200;
const REFUSED: Readonly<Record<Exclude<GodModeEnabled, 'ok'>, GodErrorCode>> = {
  not_that_place: 'NOT_THAT_PLACE',
  no_programs_there: 'NO_PROGRAMS_THERE',
  engine_needs_you: 'ENGINE_NEEDS_YOU',
};

export interface GodForIpcDeps {
  readonly godMode: Pick<GodMode, 'state' | 'enable' | 'stop' | 'confirm' | 'placeOf' | 'here'>;
  readonly store: Pick<GodStore, 'get' | 'history' | 'entry' | 'entries' | 'pending' | 'add'>;
  readonly jobs: Pick<JobRunner, 'answerEntry' | 'recheck'> & { readonly store: Pick<JobStore, 'get'> };
  /** The steps of a job as the window sees them (toJobView). */
  readonly itemsOf: (job: Job) => readonly JobItemView[];
  /** Whether the chat or the bot is there. */
  readonly exists: (scope: GodModeScope) => boolean;
  /** The person turns it on or goes on with it: what waits on that. Settles when its goals may go on. */
  readonly onTurnedOn?: () => Promise<void>;
  readonly snapshots: Pick<FolderSnapshots, 'list' | 'restore'>;
  readonly machineCopies: Pick<MachineCopies, 'restore'>;
  /** Opens a page in the browser of the bot the chat belongs to. */
  readonly openPage: (threadId: string, url: string) => Promise<boolean>;
}

type Restored = Awaited<ReturnType<GodModeForIpc['restore']>>;

/**
 * God mode as the window uses it: the sessions, the report of each, the person's answers to what
 * waits, and putting back a copy. What stays in main (a page's address, where a copy is, the words
 * of an answer) never crosses.
 */
export function createGodForIpc(deps: GodForIpcDeps): GodModeForIpc {
  const { godMode, store, jobs } = deps;

  const viewOf = (s: GodSession): GodModeSessionView => ({
    target: s.target,
    status: s.status === 'paused' ? 'paused' : 'on',
    waiting: store.pending(s.id).length,
    id: s.id,
    scope: s.scope,
    startedAt: s.startedAt,
    endsAt: s.endsAt,
    untilJobEnd: s.untilJobEnd,
    cap: s.cap,
    currency: s.currency,
    spent: s.spent,
  });
  const jobOf = (s: GodSession): Job | null => (s.jobId === null ? null : jobs.store.get(s.jobId));
  const turnedOn = (): void => {
    // What waited for it goes on once it is known what a purchase can go through.
    void (deps.onTurnedOn?.() ?? Promise.resolve()).then(() => jobs.recheck()).catch(() => undefined);
  };

  const putBack = async (session: GodSession, entry: StoredGodEntry): Promise<Restored> => {
    const { snapshot, threadId } = entry;
    if (snapshot === null || snapshot.of === 'system' || threadId === null) throw new NotFoundError();
    // A folder is put back only where the chat still works.
    if (snapshot.of === 'folder' && (await godMode.placeOf(threadId))?.place.folder !== snapshot.path) throw new NotFoundError();
    const done = session.target.kind === 'pc' ? await here(snapshot.path, snapshot.kept) : await deps.machineCopies.restore(session.target.machineId, session.id, snapshot);
    if ('problem' in done) {
      if (done.problem === 'gone' || done.problem === 'moved') throw new NotFoundError();
      throw new Error(`A copy could not be put back: ${done.problem}`);
    }
    const { undo } = done;
    if (undo !== null) {
      const { of, path } = snapshot;
      store.add({
        sessionId: session.id,
        kind: 'snapshot',
        threadId,
        text: `Before a copy was put back: ${path}`,
        snapshot: typeof undo === 'string' ? { id: undo, of, path, kept: undo } : { id: crypto.randomUUID(), of, path, kept: undo.kept },
      });
    }
    return { putBack: done.putBack, keptNewer: named(done.keptNewer), notPutBack: named(done.notPutBack) };
  };
  const here = (path: string, id: string): ReturnType<FolderSnapshots['restore']> =>
    deps.snapshots.list(path).some((s) => s.id === id) ? deps.snapshots.restore(id) : Promise.resolve({ problem: 'gone' });

  return {
    state: () => godMode.state(),
    enable(input) {
      if (!deps.exists(input.scope)) throw new NotFoundError();
      const answer = godMode.enable(input);
      if (answer !== 'ok') throw new GodRuleError(REFUSED[answer]);
      turnedOn();
      return godMode.state();
    },
    stop(id) {
      godMode.stop(id, 'person');
      return godMode.state();
    },
    confirm(id) {
      if (!godMode.confirm(id)) throw new NotFoundError();
      turnedOn();
      return godMode.state();
    },
    report(id) {
      const session = store.get(id);
      if (session === undefined) return null;
      const job = jobOf(session);
      const entries = store.entries(id, ENTRIES_MAX + 1);
      return {
        session: viewOf(session),
        goal: job?.goal ?? null,
        ended: session.ended,
        items: job === null ? [] : [...deps.itemsOf(job)],
        entries: entries.slice(-ENTRIES_MAX).map(entryView),
        more: entries.length > ENTRIES_MAX,
      };
    },
    history: (limit) => ({
      sessions: store.history(limit).map((s) => ({
        id: s.id,
        goal: jobOf(s)?.goal ?? null,
        target: s.target as GodModeTarget,
        startedAt: s.startedAt,
        ended: s.ended,
        waiting: store.pending(s.id).length,
      })),
    }),
    answer(entryId, answer, text) {
      const entry = store.entry(entryId);
      if (entry?.parked == null) throw new NotFoundError();
      if (entry.threadId !== null) godMode.here(entry.threadId);
      return jobs.answerEntry(entryId, answer, text);
    },
    async openPage(entryId) {
      const entry = store.entry(entryId);
      if (entry === undefined) throw new NotFoundError();
      return entry.pageUrl === null || entry.threadId === null ? false : deps.openPage(entry.threadId, entry.pageUrl);
    },
    async restore(sessionId, snapshotId) {
      const session = store.get(sessionId);
      const entry = store.entries(sessionId, ENTRIES_MAX).find((e) => e.snapshotId === snapshotId);
      if (session === undefined || entry === undefined) throw new NotFoundError();
      return putBack(session, entry);
    },
  };
}

const named = (files: readonly string[]): string[] => files.slice(0, NAMED_MAX).map((f) => f.slice(0, 1024));

/** A record of a server's system is there to be read, not put back. */
function entryView({ snapshot, ...entry }: StoredGodEntry): GodEntry {
  const { id, at, kind, threadId, itemPosition, text, why, parked, about, hasPage, answer, snapshotId } = entry;
  return godEntrySchema.parse({ id, at, kind, threadId, itemPosition, text, why, parked, about, hasPage, answer, snapshotId: snapshot?.of === 'system' ? null : snapshotId });
}
