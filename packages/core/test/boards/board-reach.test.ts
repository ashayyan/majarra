import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MachineStore } from '../../src/machines/machine-store.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { BoardReach } from '../../src/boards/board-reach.js';

let db: DatabaseSync;
let bots: BotStore;
let rooms: RoomStore;
let threads: ThreadStore;
let machines: MachineStore;
let routines: RoutineStore;
let reach: BoardReach;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  threads = new ThreadStore(db);
  machines = new MachineStore(db);
  routines = new RoutineStore(db);
  reach = new BoardReach({ db, rooms, machines, routines });
});
afterEach(() => db.close());

const bot = (name: string, engine: string): string => bots.create({ name, avatar: 'sky', engine: engine as never }).id;
const chat = (botId?: string): string => threads.create({ title: 'x', ...(botId !== undefined && { botId }) }).id;
const daily = (target: { botId: string } | { roomId: string }, threadMode: 'new' | 'same' = 'new'): string =>
  routines.create({ name: 'Morning', ...target, prompt: 'x', threadMode, schedule: { kind: 'cron', expr: '0 9 * * *' } }).id;
const wsl = (): string => machines.add({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu' } as never).id;
const windowsServer = (): string =>
  machines.add({ kind: 'ssh', name: 'Server', host: 'server', port: 22, user: 'me', keyFile: null, os: 'windows', workdir: 'C:\\work' } as never).id;

describe('which chats have the board tools', () => {
  it('a plain chat, a Claude Code bot and a bot on an API key do; the other tools do not', () => {
    expect(reach.chat(chat())).toBe(true);
    expect(reach.chat(chat(bot('Atlas', 'claude')))).toBe(true);
    for (const engine of ['codex', 'copilot', 'opencode', 'devin', 'antigravity', 'grok', 'cursor']) {
      const id = bot('Other', engine);
      expect(reach.chat(chat(id)), engine).toBe(false);
      bots.delete(id);
    }
  });

  it("the chat's own engine wins over its bot's", () => {
    const id = threads.create({ title: 'x', botId: bot('Atlas', 'claude'), engine: 'codex' }).id;
    expect(reach.chat(id)).toBe(false);
  });

  it('a chat on an API key has them wherever it works, because Majarra itself answers it', () => {
    const id = chat(bot('Atlas', 'claude'));
    machines.setForThread(id, wsl());
    expect(reach.chat(id)).toBe(false);
    const api = threads.create({ title: 'x', botId: bot('Nova', 'claude'), engine: 'openai' }).id;
    machines.setForThread(api, wsl());
    expect(reach.chat(api)).toBe(true);
    machines.setForThread(api, windowsServer());
    expect(reach.chat(api)).toBe(false);
  });

  it('a room chat goes by the member that has its work', () => {
    const [claude, codex] = [bot('Atlas', 'claude'), bot('Nova', 'codex')];
    const room = rooms.create({ name: 'Team', memberIds: [codex, claude], leadBotId: codex });
    const id = threads.create({ title: 'x', roomId: room.id }).id;
    expect(reach.chat(id)).toBe(false);
    rooms.setOwner(id, claude);
    expect(reach.chat(id)).toBe(true);
  });

  it('a chat that is gone has none', () => {
    expect(reach.chat('4d3f6a1e-0000-4000-8000-000000000000')).toBe(false);
  });
});

describe('which routines have the board tools', () => {
  it('goes by the bot, where the bot works, or the lead of the room', () => {
    const [claude, codex] = [bot('Atlas', 'claude'), bot('Nova', 'codex')];
    const mine = daily({ botId: claude });
    expect(reach.routine(mine)).toBe(true);
    machines.setForBot(claude, wsl());
    expect(reach.routine(mine)).toBe(false);
    machines.setForBot(claude, null);
    expect(reach.routine(daily({ botId: codex }))).toBe(false);
    const room = rooms.create({ name: 'Team', memberIds: [codex, claude], leadBotId: codex });
    const theirs = daily({ roomId: room.id });
    expect(reach.routine(theirs)).toBe(false);
    rooms.setLead(room.id, claude);
    expect(reach.routine(theirs)).toBe(true);
  });

  it('one that writes in the same chat each time goes by that chat', () => {
    const claude = bot('Atlas', 'claude');
    const id = daily({ botId: claude }, 'same');
    const thread = chat(claude);
    routines.recordFiring(id, { at: Date.now(), status: 'done', threadId: thread });
    machines.setForThread(thread, wsl());
    expect(reach.routine(id)).toBe(false);
    db.prepare('UPDATE thread SET deleted_at = ? WHERE id = ?').run('2026-12-24T00:00:00.000Z', thread);
    expect(reach.routine(id)).toBe(true);
  });

  it('a routine that is gone has none', () => {
    expect(reach.routine('4d3f6a1e-0000-4000-8000-000000000000')).toBe(false);
  });
});
