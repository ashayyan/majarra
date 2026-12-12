import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  MEETING_LOOK_MAX,
  MEETINGS_PER_SERIES_MAX,
  meetingSeriesKey,
  type MeetingActionView,
  type MeetingDecisionView,
  type MeetingRecord,
  type MeetingSeriesState,
  type MeetingSeriesView,
} from '@majarra/shared';
import { inSavepoint } from '../store/bots.js';

/** Series one look lists at most, the most recently held first. */
export const MEETING_SERIES_LIST_MAX = 50;

/** Why a record was refused, in words the bot can act on. */
export type MeetingRecordRefusal =
  | { readonly refused: 'unknown_decision'; readonly id: string }
  | { readonly refused: 'unknown_action'; readonly id: string };

export interface MeetingRecorded {
  readonly meetingId: string;
  readonly decisions: readonly { readonly id: string; readonly text: string }[];
  readonly actions: readonly { readonly id: string; readonly text: string }[];
  /** Earlier actions marked done by this meeting. */
  readonly done: number;
  /** Decisions this meeting replaced. */
  readonly replaced: number;
}

export interface MeetingListed {
  readonly id: string;
  readonly title: string;
  readonly heldOn: string;
  readonly decisions: number;
  readonly actions: number;
}

interface DecisionRow {
  id: string;
  text: string;
  held_on: string;
  replaced_text: string | null;
}

interface ActionRow {
  id: string;
  text: string;
  owner: string | null;
  due: string | null;
  held_on: string;
}

/**
 * P12-J3 and P12-J4: meetings recorded from the person's notes (tables meeting and meeting_item,
 * v35). A series is matched by meetingSeriesKey. A decision stays in force until a later one in
 * the same series replaces it; an action stays open until a later meeting marks it done.
 */
export class MeetingStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = randomUUID,
  ) {}

  /** Keep one meeting and its items. Refused whole when a replaced decision or a finished action is not in the series. */
  record(input: MeetingRecord): MeetingRecorded | MeetingRecordRefusal {
    const key = meetingSeriesKey(input.series);
    return inSavepoint(this.db, () => {
      for (const d of input.decisions) {
        if (d.replaces !== undefined && !this.#decisionInForce(key, d.replaces)) return { refused: 'unknown_decision' as const, id: d.replaces };
      }
      for (const id of input.done) {
        if (!this.#actionOpen(key, id)) return { refused: 'unknown_action' as const, id };
      }
      const meetingId = this.newId();
      this.db
        .prepare('INSERT INTO meeting (id, series, series_key, title, held_on, summary, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(meetingId, input.series.trim().replace(/\s+/g, ' '), key, input.title, input.date, input.summary, this.now().toISOString());
      const insert = this.db.prepare(
        'INSERT INTO meeting_item (id, meeting_id, kind, position, text, owner, due, replaces) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const decisions = input.decisions.map((d, i) => {
        const id = this.newId();
        insert.run(id, meetingId, 'decision', i, d.text, null, null, d.replaces ?? null);
        return { id, text: d.text };
      });
      const actions = input.actions.map((a, i) => {
        const id = this.newId();
        insert.run(id, meetingId, 'action', i, a.text, a.owner ?? null, a.due ?? null, null);
        return { id, text: a.text };
      });
      const markDone = this.db.prepare("UPDATE meeting_item SET done_on = ? WHERE id = ? AND kind = 'action'");
      for (const id of input.done) markDone.run(input.date, id);
      this.#trim(key);
      return { meetingId, decisions, actions, done: input.done.length, replaced: input.decisions.filter((d) => d.replaces !== undefined).length };
    });
  }

  /** The series known, the most recently held first. */
  series(): MeetingSeriesView[] {
    const rows = this.db
      .prepare(
        `SELECT (SELECT m2.series FROM meeting m2 WHERE m2.series_key = m.series_key ORDER BY m2.held_on DESC, m2.recorded_at DESC LIMIT 1) AS series,
                count(*) AS meetings, max(m.held_on) AS last_held
         FROM meeting m GROUP BY m.series_key ORDER BY last_held DESC, series LIMIT ?`,
      )
      .all(MEETING_SERIES_LIST_MAX) as { series: string; meetings: number; last_held: string }[];
    return rows.map((r) => ({ series: r.series, meetings: r.meetings, lastHeld: r.last_held }));
  }

  /** Where a series stands, or null when no meeting was recorded under it. */
  state(series: string): MeetingSeriesState | null {
    const key = meetingSeriesKey(series);
    const name = this.db
      .prepare('SELECT series FROM meeting WHERE series_key = ? ORDER BY held_on DESC, recorded_at DESC LIMIT 1')
      .get(key) as { series: string } | undefined;
    if (name === undefined) return null;
    // The newest MEETING_LOOK_MAX of each, then shown oldest first.
    const decisions = this.db
      .prepare(
        `SELECT * FROM (
           SELECT i.id, i.text, m.held_on, r.text AS replaced_text, m.recorded_at, i.position FROM meeting_item i
           JOIN meeting m ON m.id = i.meeting_id
           LEFT JOIN meeting_item r ON r.id = i.replaces
           WHERE m.series_key = ? AND i.kind = 'decision'
             AND NOT EXISTS (SELECT 1 FROM meeting_item x JOIN meeting mx ON mx.id = x.meeting_id
                             WHERE x.replaces = i.id AND mx.series_key = m.series_key)
           ORDER BY m.held_on DESC, m.recorded_at DESC, i.position DESC LIMIT ?)
         ORDER BY held_on, recorded_at, position`,
      )
      .all(key, MEETING_LOOK_MAX) as unknown as DecisionRow[];
    const actions = this.db
      .prepare(
        `SELECT * FROM (
           SELECT i.id, i.text, i.owner, i.due, m.held_on, m.recorded_at, i.position FROM meeting_item i
           JOIN meeting m ON m.id = i.meeting_id
           WHERE m.series_key = ? AND i.kind = 'action' AND i.done_on IS NULL
           ORDER BY m.held_on DESC, m.recorded_at DESC, i.position DESC LIMIT ?)
         ORDER BY held_on, recorded_at, position`,
      )
      .all(key, MEETING_LOOK_MAX) as unknown as ActionRow[];
    return {
      series: name.series,
      decisions: decisions.map(
        (d): MeetingDecisionView => ({ id: d.id, text: d.text, decidedOn: d.held_on, ...(d.replaced_text !== null && { replaced: d.replaced_text }) }),
      ),
      openActions: actions.map(
        (a): MeetingActionView => ({
          id: a.id,
          text: a.text,
          setOn: a.held_on,
          ...(a.owner !== null && { owner: a.owner }),
          ...(a.due !== null && { due: a.due }),
        }),
      ),
    };
  }

  /** The meetings of one series, newest first. */
  meetings(series: string): MeetingListed[] {
    return (
      this.db
        .prepare(
          `SELECT m.id, m.title, m.held_on,
                  (SELECT count(*) FROM meeting_item i WHERE i.meeting_id = m.id AND i.kind = 'decision') AS decisions,
                  (SELECT count(*) FROM meeting_item i WHERE i.meeting_id = m.id AND i.kind = 'action') AS actions
           FROM meeting m WHERE m.series_key = ? ORDER BY m.held_on DESC, m.recorded_at DESC`,
        )
        .all(meetingSeriesKey(series)) as { id: string; title: string; held_on: string; decisions: number; actions: number }[]
    ).map((m) => ({ id: m.id, title: m.title, heldOn: m.held_on, decisions: m.decisions, actions: m.actions }));
  }

  /** A meeting's summary, or null for an unknown id. */
  summary(id: string): { readonly series: string; readonly title: string; readonly heldOn: string; readonly summary: string } | null {
    const row = this.db.prepare('SELECT series, title, held_on, summary FROM meeting WHERE id = ?').get(id) as
      | { series: string; title: string; held_on: string; summary: string }
      | undefined;
    return row === undefined ? null : { series: row.series, title: row.title, heldOn: row.held_on, summary: row.summary };
  }

  /** Forget one meeting with its decisions and actions. False for an unknown id. */
  forgetMeeting(id: string): boolean {
    return inSavepoint(this.db, () => {
      this.#unlinkReplaced(this.db.prepare("SELECT id FROM meeting_item WHERE meeting_id = ? AND kind = 'decision'").all(id) as { id: string }[]);
      return Number(this.db.prepare('DELETE FROM meeting WHERE id = ?').run(id).changes) > 0;
    });
  }

  /** Forget a whole series. Answers how many meetings went. */
  forgetSeries(series: string): number {
    return Number(this.db.prepare('DELETE FROM meeting WHERE series_key = ?').run(meetingSeriesKey(series)).changes);
  }

  #decisionInForce(key: string, id: string): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM meeting_item i JOIN meeting m ON m.id = i.meeting_id
           WHERE i.id = ? AND i.kind = 'decision' AND m.series_key = ?
             AND NOT EXISTS (SELECT 1 FROM meeting_item x WHERE x.replaces = i.id)`,
        )
        .get(id, key) !== undefined
    );
  }

  #actionOpen(key: string, id: string): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM meeting_item i JOIN meeting m ON m.id = i.meeting_id
           WHERE i.id = ? AND i.kind = 'action' AND i.done_on IS NULL AND m.series_key = ?`,
        )
        .get(id, key) !== undefined
    );
  }

  /** A decision whose replaced one is forgotten no longer points at it, so it is not shown as replacing anything. */
  #unlinkReplaced(gone: readonly { id: string }[]): void {
    const clear = this.db.prepare('UPDATE meeting_item SET replaces = NULL WHERE replaces = ?');
    for (const g of gone) clear.run(g.id);
  }

  #trim(key: string): void {
    const old = this.db
      .prepare('SELECT id FROM meeting WHERE series_key = ? ORDER BY held_on DESC, recorded_at DESC LIMIT -1 OFFSET ?')
      .all(key, MEETINGS_PER_SERIES_MAX) as { id: string }[];
    for (const m of old) {
      this.#unlinkReplaced(this.db.prepare("SELECT id FROM meeting_item WHERE meeting_id = ? AND kind = 'decision'").all(m.id) as { id: string }[]);
      this.db.prepare('DELETE FROM meeting WHERE id = ?').run(m.id);
    }
  }
}
