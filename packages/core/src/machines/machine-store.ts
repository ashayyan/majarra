import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { MACHINES_MAX, machineDraftSchema, type Machine } from '@majarra/shared';
import { inSavepoint } from '../store/bots.js';

/**
 * Machines (owner, 2026-12-19; tables machine, bot_machine, thread_machine, v57). Only the person
 * adds, removes or picks one, from the window. Every draft is checked again with the shared schema,
 * so nothing reaches a command line that the window could not have sent.
 */

export type MachineStoreErrorCode = 'MACHINE_INVALID' | 'MACHINE_LIMIT' | 'MACHINE_NOT_FOUND' | 'BOT_NOT_FOUND' | 'THREAD_NOT_FOUND';

export class MachineStoreError extends Error {
  override readonly name = 'MachineStoreError';
  constructor(readonly code: MachineStoreErrorCode) {
    super(`Machine store refused the request: ${code}`);
  }
}

interface Row {
  id: string;
  kind: 'wsl' | 'ssh' | 'docker';
  name: string;
  distro: string | null;
  host: string | null;
  port: number | null;
  user: string | null;
  key_file: string | null;
  os: 'linux' | 'windows' | null;
  container: string | null;
  context: string | null;
  workdir: string | null;
  created_at: string;
}

const COLUMNS = 'id, kind, name, distro, host, port, user, key_file, os, container, context, workdir, created_at';

function toMachine(r: Row): Machine {
  const base = { id: r.id, name: r.name, createdAt: r.created_at };
  if (r.kind === 'wsl') return { ...base, kind: 'wsl', distro: r.distro ?? '' };
  if (r.kind === 'ssh') {
    return {
      ...base,
      kind: 'ssh',
      host: r.host ?? '',
      port: r.port ?? 22,
      user: r.user ?? '',
      keyFile: r.key_file,
      os: r.os ?? 'linux',
      workdir: r.workdir ?? '/',
    };
  }
  return { ...base, kind: 'docker', container: r.container ?? '', context: r.context, workdir: r.workdir ?? '/' };
}

export class MachineStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): Machine[] {
    const rows = this.db.prepare(`SELECT ${COLUMNS} FROM machine ORDER BY position, created_at`).all() as unknown as Row[];
    return rows.map(toMachine);
  }

  get(id: string): Machine | undefined {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM machine WHERE id = ?`).get(id) as Row | undefined;
    return row === undefined ? undefined : toMachine(row);
  }

  /** Throws MACHINE_INVALID for a draft the shared schema refuses, MACHINE_LIMIT past MACHINES_MAX. */
  add(input: unknown): Machine {
    const parsed = machineDraftSchema.safeParse(input);
    if (!parsed.success) throw new MachineStoreError('MACHINE_INVALID');
    const d = parsed.data;
    return inSavepoint(this.db, () => {
      const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM machine').get() as { n: number };
      if (n >= MACHINES_MAX) throw new MachineStoreError('MACHINE_LIMIT');
      const id = randomUUID();
      const at = this.now().toISOString();
      this.db
        .prepare(
          `INSERT INTO machine (id, kind, name, distro, host, port, user, key_file, os, container, context, workdir, position, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          d.kind,
          d.name,
          d.kind === 'wsl' ? d.distro : null,
          d.kind === 'ssh' ? d.host : null,
          d.kind === 'ssh' ? d.port : null,
          d.kind === 'ssh' ? d.user : null,
          d.kind === 'ssh' ? d.keyFile : null,
          d.kind === 'ssh' ? d.os : null,
          d.kind === 'docker' ? d.container : null,
          d.kind === 'docker' ? d.context : null,
          d.kind === 'wsl' ? null : d.workdir,
          n,
          at,
        );
      const made = this.get(id);
      if (!made) throw new MachineStoreError('MACHINE_INVALID');
      return made;
    });
  }

  /** False when there was no such machine. Its bots and chats go back to this PC. */
  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM machine WHERE id = ?').run(id).changes > 0;
  }

  /** The bot's own pick; null: this PC. */
  ofBot(botId: string): string | null {
    const row = this.db.prepare('SELECT machine_id AS id FROM bot_machine WHERE bot_id = ?').get(botId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  setForBot(botId: string, machineId: string | null): string | null {
    return inSavepoint(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(botId) === undefined) {
        throw new MachineStoreError('BOT_NOT_FOUND');
      }
      this.db.prepare('DELETE FROM bot_machine WHERE bot_id = ?').run(botId);
      if (machineId !== null) {
        if (!this.get(machineId)) throw new MachineStoreError('MACHINE_NOT_FOUND');
        this.db.prepare('INSERT INTO bot_machine (bot_id, machine_id, updated_at) VALUES (?, ?, ?)').run(botId, machineId, this.now().toISOString());
      }
      return this.ofBot(botId);
    });
  }

  /** The chat's own pick; null: its bot's (or this PC). */
  ofThread(threadId: string): string | null {
    const row = this.db.prepare('SELECT machine_id AS id FROM thread_machine WHERE thread_id = ?').get(threadId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  setForThread(threadId: string, machineId: string | null): string | null {
    return inSavepoint(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM thread WHERE id = ?').get(threadId) === undefined) throw new MachineStoreError('THREAD_NOT_FOUND');
      this.db.prepare('DELETE FROM thread_machine WHERE thread_id = ?').run(threadId);
      if (machineId !== null) {
        if (!this.get(machineId)) throw new MachineStoreError('MACHINE_NOT_FOUND');
        this.db.prepare('INSERT INTO thread_machine (thread_id, machine_id, updated_at) VALUES (?, ?, ?)').run(threadId, machineId, this.now().toISOString());
      }
      return this.ofThread(threadId);
    });
  }

  /**
   * A chat started for another chat (a helper's, a role's, one a task was handed to) runs where
   * that chat runs. On this PC there is no machine to pass on, so the new chat keeps its bot's.
   */
  inheritMachine(parentThreadId: string, childThreadId: string): void {
    const machine = this.machineOf(parentThreadId);
    if (machine !== null) this.setForThread(childThreadId, machine.id);
  }

  /** Where a chat's turns run: its own pick, else its bot's, else null (this PC). */
  machineOf(threadId: string): Machine | null {
    const row = this.db
      .prepare(
        `SELECT COALESCE(tm.machine_id, bm.machine_id) AS id FROM thread t
         LEFT JOIN thread_machine tm ON tm.thread_id = t.id
         LEFT JOIN bot_machine bm ON bm.bot_id = t.bot_id
         WHERE t.id = ?`,
      )
      .get(threadId) as { id: string | null } | undefined;
    if (!row?.id) return null;
    return this.get(row.id) ?? null;
  }
}
