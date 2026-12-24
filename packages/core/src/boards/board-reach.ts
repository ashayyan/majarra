import type { DatabaseSync } from 'node:sqlite';
import { isApiEngine, type Machine } from '@majarra/shared';
import { runsPrograms } from '../machines/machine-command.js';
import type { MachineStore } from '../machines/machine-store.js';
import type { RoutineStore } from '../routines/routine-store.js';
import type { RoomStore } from '../store/rooms.js';

/** What a chat with no bot and no pick of its own runs on. */
const PLAIN_ENGINE = 'claude';

export interface BoardReachOptions {
  readonly db: DatabaseSync;
  readonly rooms: Pick<RoomStore, 'get' | 'routing'>;
  readonly machines: Pick<MachineStore, 'get' | 'machineOf' | 'ofBot'>;
  readonly routines: Pick<RoutineStore, 'get'>;
}

/**
 * Whether a chat or a routine can draw on a board, asked before a refresh is sent, so the person is
 * told when nothing would come of it. Majarra's own tools reach Claude Code on this PC and the
 * engines on an API key, which Majarra answers itself wherever the chat works. The other tools take
 * none. A room goes by the member that has its work; an empty one is refused when the message is sent.
 */
export class BoardReach {
  readonly #o: BoardReachOptions;

  constructor(options: BoardReachOptions) {
    this.#o = options;
  }

  chat(threadId: string): boolean {
    const row = this.#o.db
      .prepare(
        `SELECT t.engine, b.engine AS bot_engine FROM thread t LEFT JOIN bot b ON b.id = t.bot_id AND b.archived_at IS NULL
         WHERE t.id = ? AND t.deleted_at IS NULL`,
      )
      .get(threadId) as { engine: string | null; bot_engine: string | null } | undefined;
    if (!row) return false;
    const room = this.#o.rooms.routing(threadId);
    const engine = room ? room.members.find((m) => m.botId === room.leadBotId)?.engine : (row.engine ?? row.bot_engine);
    return draws(engine ?? PLAIN_ENGINE, this.#o.machines.machineOf(threadId));
  }

  /** The chat it writes in each time when there is one, else the new chat it will make. */
  routine(routineId: string): boolean {
    const routine = this.#o.routines.get(routineId);
    if (!routine) return false;
    if (routine.threadMode === 'same' && routine.threadId !== null && this.#live(routine.threadId)) return this.chat(routine.threadId);
    const botId = routine.botId ?? (routine.roomId === null ? null : (this.#o.rooms.get(routine.roomId)?.leadBotId ?? null));
    const bot = this.#o.db.prepare('SELECT engine FROM bot WHERE id = ?').get(botId) as { engine: string } | undefined;
    const machineId = routine.botId === null ? null : this.#o.machines.ofBot(routine.botId);
    return draws(bot?.engine ?? PLAIN_ENGINE, machineId === null ? null : (this.#o.machines.get(machineId) ?? null));
  }

  #live(threadId: string): boolean {
    return this.#o.db.prepare('SELECT 1 FROM thread WHERE id = ? AND deleted_at IS NULL').get(threadId) !== undefined;
  }
}

function draws(engine: string, machine: Machine | null): boolean {
  return isApiEngine(engine) ? runsPrograms(machine) : engine === 'claude' && machine === null;
}
