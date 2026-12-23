import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ApprovalLevel, BotAvatar } from '@majarra/shared';
import { inSavepoint, type BotStore } from './bots.js';
import { RoomStore } from './rooms.js';

/** app_meta key set once the starter team was made (or skipped because bots already existed). */
export const STARTER_TEAM_FLAG = 'starter_team_created';

interface StarterBot {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly approvalLevel: ApprovalLevel;
  readonly rolePrompt: string;
  /** P12-B12: how the bot describes itself (BOT_ABOUT_MAX). */
  readonly description: string;
}

/**
 * PLAN §1 primary flow step 3: General, Researcher and Computer operator, the planets in brand
 * order (sky, oasis, rose) as the galaxy draws them. Once created they are the person's own data,
 * free to rename. Computer operator asks every time: it drives the person's desktop.
 */
export const STARTER_TEAM: readonly StarterBot[] = Object.freeze([
  {
    name: 'General',
    avatar: 'sky',
    approvalLevel: 'ask_risky',
    rolePrompt: "You are General, the person's all-round assistant in Majarra. Help with any task: answer questions, draft and edit text, plan work and explain clearly. When a task needs research or work on the computer, say which teammate suits it (Researcher or Computer operator). Reply in the person's language.",
    description: 'I help with any task: questions, writing, planning and explaining, and I point you to the right teammate.',
  },
  {
    name: 'Researcher',
    avatar: 'oasis',
    approvalLevel: 'ask_risky',
    rolePrompt: 'You are Researcher. Find, check and summarise information. Prefer primary sources, say where each fact came from and how sure you are, and flag anything you could not verify. Reply in the person\'s language.',
    description: 'I find and check information, say where each fact came from, and flag what I could not verify.',
  },
  {
    name: 'Computer operator',
    avatar: 'rose',
    approvalLevel: 'ask_always',
    rolePrompt: "You are Computer operator. You carry out tasks on the person's computer step by step: open apps, work with files and fill in forms. Say what you will do before each step, ask before anything risky, and stop if something looks wrong. Reply in the person's language.",
    description: 'I carry out tasks on your computer step by step, and I ask before anything risky.',
  },
]);

export const STARTER_ROOM_NAME = 'Starter team';

export interface StarterTeamOptions {
  now?: () => Date;
  newId?: () => string;
}

export interface StarterTeamResult {
  /** False when the team was made before, or bots already existed (nothing written then). */
  created: boolean;
}

/**
 * P2-B6: on the first start of a fresh database, create the starter team (3 bots) and one room
 * holding all three. A flag in app_meta makes this happen once per database: deleting every bot
 * later does not bring them back. A database that already has bots (live or archived) gets no
 * team, only the flag. All or nothing: a failure part way writes nothing, flag included.
 * General is the room's lead (P2-B2): an untagged message there goes to it.
 */
export function ensureStarterTeam(db: DatabaseSync, bots: BotStore, options: StarterTeamOptions = {}): StarterTeamResult {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => randomUUID());
  return inSavepoint(db, () => {
    if (db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(STARTER_TEAM_FLAG) !== undefined) {
      return { created: false };
    }
    const at = now().toISOString();
    const setFlag = (value: string): void => {
      db.prepare('INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)').run(STARTER_TEAM_FLAG, value, at);
    };
    if (db.prepare('SELECT 1 FROM bot LIMIT 1').get() !== undefined) {
      setFlag('skipped');
      return { created: false };
    }
    const botIds = STARTER_TEAM.map(
      (b) =>
        bots.create({
          name: b.name,
          avatar: b.avatar,
          rolePrompt: b.rolePrompt,
          description: b.description,
          engine: 'claude',
          approvalLevel: b.approvalLevel,
        }).id,
    );
    // General leads: an untagged message in the room goes to it (P2-B2).
    new RoomStore(db, { now, newId }).create({ name: STARTER_ROOM_NAME, memberIds: botIds, leadBotId: botIds[0] });
    setFlag(at);
    return { created: true };
  });
}
