import { describe, expect, it } from 'vitest';
import {
  APPROVAL_LEVELS,
  AVAILABLE_BOT_ENGINES,
  BOT_AVATARS,
  BOT_BUDGET_MAX_USD,
  BOT_CHANNELS,
  BOT_ENGINES,
  BOT_NAME_MAX,
  BOT_ROLE_PROMPT_MAX,
  BOT_TONES,
  MAX_BOTS,
  fallbackRepeatsMain,
  isApiEngine,
  lightModelProblem,
  BOT_DESCRIPTION_MAX,
  botCreateSchema,
  botDraftSchema,
  botResponseSchemas,
  botSchema,
  isBotModelId,
} from '../src/bot.js';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

/** P2-B1: bot CRUD over IPC. Requests and responses are strict; nothing extra crosses. */
const BOT_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

const bot = {
  id: BOT_ID,
  name: 'Researcher',
  avatar: 'oasis',
  rolePrompt: 'You research.',
  description: 'I look things up and cite my sources.',
  engine: 'claude',
  model: null,
  fallbacks: [],
  lightModel: null,
  skipFullPlan: false,
  approvalLevel: 'ask_risky',
  budgetDaily: 2,
  tone: null,
  createdAt: '2026-12-11T08:00:00.000Z',
  updatedAt: '2026-12-11T08:00:00.000Z',
};

const ok = (channel: string, payload: unknown) => parseIpcRequest(channel, payload).ok;

describe('bot.* channels (P2-B1)', () => {
  it('are allowlisted', () => {
    expect([...BOT_CHANNELS].sort()).toEqual(['bot.create', 'bot.delete', 'bot.draft', 'bot.get', 'bot.list', 'bot.update']);
    for (const c of BOT_CHANNELS) expect(IPC_CHANNEL_NAMES).toContain(c);
  });

  it('match the eight planets, the policy levels and PLAN tones', () => {
    // One planet per bot of a full sky. The first five are stored in databases and packs already made.
    expect(BOT_AVATARS).toEqual(['sky', 'oasis', 'rose', 'gold', 'ember', 'violet', 'silver', 'sulphur']);
    expect(BOT_AVATARS).toHaveLength(MAX_BOTS);
    expect(APPROVAL_LEVELS).toEqual(['ask_always', 'ask_risky', 'just_do_it']);
    expect(BOT_ENGINES).toEqual([
      'claude',
      'codex',
      'copilot',
      'opencode',
      'devin',
      'antigravity',
      'grok',
      'cursor',
      'anthropic',
      'openai',
      'gemini',
      'deepseek',
      'xai',
      'mistral',
      'groq',
      'openrouter',
      'ollama',
      'lmstudio',
    ]);
    expect(AVAILABLE_BOT_ENGINES).toEqual(BOT_ENGINES);
    expect(BOT_TONES).toEqual(['brief']);
    expect(MAX_BOTS).toBe(8);
  });

  it('bot.list takes no arguments; bot.get and bot.delete a bot id only', () => {
    expect(ok('bot.list', {})).toBe(true);
    expect(ok('bot.list', { all: true })).toBe(false);
    for (const c of ['bot.get', 'bot.delete']) {
      expect(ok(c, { botId: BOT_ID })).toBe(true);
      expect(ok(c, { botId: 'bot-general' })).toBe(false);
      expect(ok(c, { botId: BOT_ID, hard: true })).toBe(false);
      expect(ok(c, {})).toBe(false);
    }
  });

  it('bot.create needs a name and an avatar; the rest is optional', () => {
    expect(parseIpcRequest('bot.create', { name: '  General  ', avatar: 'sky' })).toEqual({
      ok: true,
      channel: 'bot.create',
      payload: { name: 'General', avatar: 'sky' },
    });
    for (const avatar of BOT_AVATARS) expect(ok('bot.create', { name: 'General', avatar }), avatar).toBe(true);
    expect(ok('bot.create', { name: 'General' })).toBe(false);
    expect(ok('bot.create', { avatar: 'sky' })).toBe(false);
    expect(
      ok('bot.create', {
        name: 'Computer operator',
        avatar: 'rose',
        rolePrompt: 'x'.repeat(BOT_ROLE_PROMPT_MAX),
        engine: 'claude',
        model: 'claude-sonnet-4-5[1m]',
        approvalLevel: 'ask_always',
        budgetDaily: 0,
        tone: 'brief',
      }),
    ).toBe(true);
    expect(ok('bot.create', { name: 'a', avatar: 'sky', id: BOT_ID })).toBe(false);
  });

  it('bot names are trimmed, 1 to 40 characters, no control or bidi override characters', () => {
    const name = (n: string) => ok('bot.create', { name: n, avatar: 'sky' });
    expect(name('é'.repeat(BOT_NAME_MAX))).toBe(true);
    expect(name(`  ${'b'.repeat(BOT_NAME_MAX)}  `)).toBe(true);
    expect(name('b'.repeat(BOT_NAME_MAX + 1))).toBe(false);
    expect(name('   ')).toBe(false);
    expect(name('')).toBe(false);
    expect(name('a\nb')).toBe(false);
    expect(name('evil‮gnp.exe')).toBe(false);
    expect(name('⁧x')).toBe(false);
    // ZWNJ is ordinary in names in some scripts, Hindi among them.
    expect(name('क्\u200cष')).toBe(true);
  });

  it('checks avatar, engine, model, approval level, budget and tone', () => {
    const base = { name: 'x', avatar: 'sky' };
    expect(ok('bot.create', { ...base, avatar: 'moon' })).toBe(false);
    expect(ok('bot.create', { ...base, engine: 'copilot' })).toBe(true);
    expect(ok('bot.create', { ...base, engine: 'opencode' })).toBe(true);
    expect(ok('bot.create', { ...base, engine: 'devin' })).toBe(true);
    expect(ok('bot.create', { ...base, engine: 'codex', model: 'gpt-5.1-codex' })).toBe(true);
    expect(ok('bot.create', { ...base, engine: 'gpt' })).toBe(false);
    expect(ok('bot.create', { ...base, model: '--bare' })).toBe(false);
    expect(ok('bot.create', { ...base, model: 'a b' })).toBe(false);
    expect(ok('bot.create', { ...base, model: 'x'.repeat(101) })).toBe(false);
    expect(ok('bot.create', { ...base, model: null })).toBe(true);
    // P3-B7: up to two backups, each an engine and its model or default, never the same one twice.
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'openai', model: 'gpt-5-mini' }, { engine: 'ollama', model: null }] })).toBe(true);
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'openai', model: null }, { engine: 'openai', model: null }] })).toBe(false);
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'openai', model: 'a' }, { engine: 'groq', model: null }, { engine: 'ollama', model: null }] })).toBe(false);
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'nope', model: null }] })).toBe(false);
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'openai' }] })).toBe(false);
    expect(ok('bot.create', { ...base, fallbacks: [{ engine: 'openai', model: '-x' }] })).toBe(false);
    expect(ok('bot.update', { botId: BOT_ID, fallbacks: [] })).toBe(true);
    expect(fallbackRepeatsMain({ engine: 'claude', model: null }, [{ engine: 'claude', model: null }])).toBe(true);
    expect(fallbackRepeatsMain({ engine: 'claude', model: null }, [{ engine: 'claude', model: 'opus' }])).toBe(false);
    // P3-B7: a light model is a model id like the bot's own, or none.
    expect(ok('bot.create', { ...base, engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' })).toBe(true);
    expect(ok('bot.create', { ...base, lightModel: '--x' })).toBe(false);
    expect(ok('bot.update', { botId: BOT_ID, lightModel: null })).toBe(true);
    expect(ok('bot.create', { ...base, approvalLevel: 'yolo' })).toBe(false);
    expect(ok('bot.create', { ...base, budgetDaily: -0.01 })).toBe(false);
    expect(ok('bot.create', { ...base, budgetDaily: BOT_BUDGET_MAX_USD })).toBe(true);
    expect(ok('bot.create', { ...base, budgetDaily: BOT_BUDGET_MAX_USD + 1 })).toBe(false);
    expect(ok('bot.create', { ...base, budgetDaily: Number.NaN })).toBe(false);
    expect(ok('bot.create', { ...base, budgetDaily: null })).toBe(true);
    for (const tone of ['shouty', 'fusha', 'khaleeji']) expect(ok('bot.create', { ...base, tone })).toBe(false);
    expect(ok('bot.create', { ...base, rolePrompt: 'x'.repeat(BOT_ROLE_PROMPT_MAX + 1) })).toBe(false);
  });

  it('bot.update takes the id and at least one field', () => {
    expect(ok('bot.update', { botId: BOT_ID, rolePrompt: 'new' })).toBe(true);
    expect(ok('bot.update', { botId: BOT_ID, name: ' Renamed ' })).toBe(true);
    expect(ok('bot.update', { botId: BOT_ID })).toBe(false);
    expect(ok('bot.update', { botId: BOT_ID, name: '' })).toBe(false);
    expect(ok('bot.update', { botId: BOT_ID, engine: 'codex' })).toBe(true);
    expect(ok('bot.update', { botId: BOT_ID, createdAt: 'x' })).toBe(false);
    expect(ok('bot.update', { rolePrompt: 'new' })).toBe(false);
  });

  it('isBotModelId accepts model ids and aliases, vendor/model included, and nothing that poses as a flag', () => {
    for (const m of ['sonnet', 'opus', 'claude-opus-4-1-20250805', 'claude-sonnet-4-5[1m]', 'qwen3:8b', 'a/b']) expect(isBotModelId(m)).toBe(true);
    for (const m of ['', '-x', '/a', 'a b', 'x'.repeat(101)]) expect(isBotModelId(m)).toBe(false);
  });

  it('botCreateSchema is the same schema bot.create uses', () => {
    expect(botCreateSchema.safeParse({ name: 'x', avatar: 'sky' }).success).toBe(true);
  });

  it('responses are strict', () => {
    expect(botSchema.parse(bot)).toEqual(bot);
    expect(botSchema.safeParse({ ...bot, roleSecret: 'x' }).success).toBe(false);
    expect(botSchema.safeParse({ ...bot, engine: 'codex' }).success).toBe(true);
    expect(botResponseSchemas['bot.list'].parse({ bots: [bot] })).toEqual({ bots: [bot] });
    expect(botResponseSchemas['bot.list'].safeParse({ bots: Array(MAX_BOTS + 1).fill(bot) }).success).toBe(false);
    expect(botResponseSchemas['bot.get'].parse(null)).toBeNull();
    expect(botResponseSchemas['bot.delete'].parse({ deleted: true, archived: true })).toEqual({
      deleted: true,
      archived: true,
    });
    expect(botResponseSchemas['bot.delete'].safeParse({ deleted: true }).success).toBe(false);
  });
});

describe('thread.create with a bot (P2-B1)', () => {
  it('takes an optional bot id', () => {
    expect(ok('thread.create', { title: 't', botId: BOT_ID })).toBe(true);
    expect(ok('thread.create', { title: 't' })).toBe(true);
    expect(ok('thread.create', { title: 't', botId: 'bot-general' })).toBe(false);
  });
});

describe("thread.create with the chat's own mode and model (owner, 2026-12-11)", () => {
  it('takes one of the three chat modes and a model id', () => {
    for (const mode of ['ask_always', 'ask_risky', 'full_access']) expect(ok('thread.create', { title: 't', mode })).toBe(true);
    expect(ok('thread.create', { title: 't', mode: 'full_access', model: 'claude-opus-5-5' })).toBe(true);
    expect(ok('thread.create', { title: 't', botId: BOT_ID, mode: 'ask_always', model: 'sonnet' })).toBe(true);
  });

  it('refuses any other mode, a model that could pose as a flag, and a pick on a room', () => {
    expect(ok('thread.create', { title: 't', mode: 'just_do_it' })).toBe(false);
    expect(ok('thread.create', { title: 't', mode: 'bypass' })).toBe(false);
    expect(ok('thread.create', { title: 't', model: '--dangerously-skip-permissions' })).toBe(false);
    expect(ok('thread.create', { title: 't', model: '' })).toBe(false);
    expect(ok('thread.create', { title: 't', roomId: BOT_ID, mode: 'ask_always' })).toBe(false);
    expect(ok('thread.create', { title: 't', roomId: BOT_ID, model: 'sonnet' })).toBe(false);
  });
});

describe('bot.draft (P12-B10)', () => {
  it('takes one trimmed description of 1 to BOT_DESCRIPTION_MAX characters', () => {
    expect(parseIpcRequest('bot.draft', { description: '  Books my dentist  ' })).toEqual({
      ok: true,
      channel: 'bot.draft',
      payload: { description: 'Books my dentist' },
    });
    expect(ok('bot.draft', { description: '   ' })).toBe(false);
    expect(ok('bot.draft', { description: 'x'.repeat(BOT_DESCRIPTION_MAX + 1) })).toBe(false);
    expect(ok('bot.draft', { description: 'x', name: 'y' })).toBe(false);
  });

  it('answers a draft with a source and no id, so it cannot pass for a stored bot', () => {
    const draft = {
      name: 'Dentist',
      avatar: 'sky',
      rolePrompt: 'Books visits.',
      description: 'I book dental visits.',
      engine: 'claude',
      approvalLevel: 'ask_risky',
      budgetDaily: null,
      tone: null,
      source: 'words',
    };
    expect(botResponseSchemas['bot.draft'].safeParse(draft).success).toBe(true);
    expect(botDraftSchema.safeParse({ ...draft, id: 'x' }).success).toBe(false);
    expect(botDraftSchema.safeParse({ ...draft, source: 'other' }).success).toBe(false);
    expect(botDraftSchema.safeParse({ ...draft, engine: 'windsurf' }).success).toBe(false);
  });
});

describe('light model (P3-B7, P9-B8)', () => {
  it('is only for API engines and must differ from the bot model', () => {
    expect(isApiEngine('openai')).toBe(true);
    expect(isApiEngine('ollama')).toBe(true);
    expect(isApiEngine('claude')).toBe(false);
    expect(isApiEngine('codex')).toBe(false);
    expect(isApiEngine('copilot')).toBe(false);
    expect(isApiEngine('opencode')).toBe(false);
    expect(isApiEngine('devin')).toBe(false);
    expect(lightModelProblem({ engine: 'openai', model: 'gpt-5', lightModel: null })).toBeNull();
    expect(lightModelProblem({ engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' })).toBeNull();
    expect(lightModelProblem({ engine: 'openai', model: null, lightModel: 'gpt-5-mini' })).toBeNull();
    expect(lightModelProblem({ engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5' })).toBe('same');
    // A subscription CLI is never rerouted.
    expect(lightModelProblem({ engine: 'claude', model: null, lightModel: 'haiku' })).toBe('notApi');
    expect(lightModelProblem({ engine: 'codex', model: null, lightModel: 'gpt-5-mini' })).toBe('notApi');
    expect(lightModelProblem({ engine: 'copilot', model: null, lightModel: 'x' })).toBe('notApi');
  });
});

describe('subscription accounts (owner, 2026-12-19)', () => {
  it('each subscription kind runs on its own engine, names its company and signs in with its CLI', async () => {
    const { KIND_ENGINE, PLAN_KINDS, SIGN_IN_KINDS, accountCompany, accountEngineValid, isPlanKind, accountRequestSchemas, accountResponseSchemas } = await import(
      '../src/accounts.js'
    );
    expect(KIND_ENGINE.google_plan).toBe('antigravity');
    expect(KIND_ENGINE.grok_plan).toBe('grok');
    expect(KIND_ENGINE.cursor_plan).toBe('cursor');
    expect(accountCompany('google_plan', 'antigravity')).toBe('google');
    expect(accountCompany('grok_plan', 'grok')).toBe('xai');
    expect(accountCompany('cursor_plan', 'cursor')).toBe('cursor');
    expect(accountEngineValid('grok_plan', 'xai')).toBe(false);
    for (const k of ['google_plan', 'grok_plan', 'cursor_plan'] as const) {
      expect(PLAN_KINDS).toContain(k);
      expect(SIGN_IN_KINDS).toContain(k);
      expect(isPlanKind(k)).toBe(true);
    }
    expect(isPlanKind('api_key')).toBe(false);
    expect(SIGN_IN_KINDS).not.toContain('devin');
    expect(accountRequestSchemas['accounts.checkSignIn'].safeParse({}).success).toBe(true);
    expect(accountRequestSchemas['accounts.checkSignIn'].safeParse({ accountId: 'x' }).success).toBe(false);
    const id = '11111111-1111-4111-8111-111111111111';
    expect(accountResponseSchemas['accounts.checkSignIn'].safeParse({ results: [{ accountId: id, state: 'not_installed' }] }).success).toBe(true);
    expect(accountResponseSchemas['accounts.checkSignIn'].safeParse({ results: [{ accountId: id, state: 'token=abc' }] }).success).toBe(false);
  });
});
