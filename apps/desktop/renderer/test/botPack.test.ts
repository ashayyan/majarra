import { describe, expect, it } from 'vitest';
import { readBotPackPreview, readImportedBots, readPackText } from '../src/bridge';

const BOT = {
  name: 'Closer',
  avatar: 'ember',
  description: '',
  rolePrompt: 'Write follow-ups.',
  tone: null,
  engine: 'claude',
  model: null,
  apps: ['hubspot'],
  approvalLevel: 'ask_always',
};

describe('P12-B13 bot pack answers', () => {
  it('reads a preview and refuses one of the wrong shape', () => {
    const good = { title: 'Sales', tier: 'community', bots: [BOT], apps: ['hubspot'], room: 5 };
    expect(readBotPackPreview(good)).toEqual(good);
    expect(readBotPackPreview({ ...good, tier: 'trusted' })).toBeNull();
    expect(readBotPackPreview({ ...good, bots: [] })).toBeNull();
    expect(readBotPackPreview({ ...good, bots: [{ ...BOT, budgetDaily: 5 }] })).toBeNull();
    expect(readBotPackPreview({ ...good, apps: ['Not An App'] })).toBeNull();
    expect(readBotPackPreview({ ...good, room: 9 })).toBeNull();
    expect(readBotPackPreview({ ...good, extra: 1 })).toBeNull();
  });

  it('reads export text and imported bots', () => {
    expect(readPackText({ text: '{}' })).toBe('{}');
    expect(readPackText({ text: '' })).toBeNull();
    expect(readPackText({ text: 'x'.repeat(100_001) })).toBeNull();
    expect(readImportedBots({ bots: [] })).toBeNull();
    expect(readImportedBots({ bots: [{ id: 'x' }] })).toBeNull();
  });
});
