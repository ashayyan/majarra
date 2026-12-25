import { describe, expect, it } from 'vitest';
import {
  PLAN_TEXT_MAX,
  chatEssentialsRequestSchemas,
  parseSideEventPayload,
  parseThreadChangedPayload,
  parseToolOutputPayload,
} from '../src/chat-essentials.js';
import { PASTED_SECRET_KINDS, SECRET_IN_TEXT, secretOk } from '../src/paste.js';
import { ID, checkChannels, checkPush } from './channel-table.js';

const chat = { threadId: ID };

describe('chat essentials requests', () => {
  checkChannels(chatEssentialsRequestSchemas, {
    'thread.rename': { good: { ...chat, title: 'Plans' }, bad: { ...chat, title: ' ' } },
    'thread.pin': { good: { ...chat, on: true }, bad: chat },
    'thread.archive': { good: { ...chat, on: false }, bad: { ...chat, on: 'yes' } },
    'thread.deleteInfo': { good: chat, bad: {} },
    'thread.delete': { good: { ...chat, forgetFacts: false }, bad: chat },
    'thread.restore': { good: chat, bad: { threadId: 'x' } },
    'thread.search': { good: { query: 'rent', archived: true, limit: 50 }, bad: { query: 'rent', limit: 51 } },
    'thread.export': { good: { ...chat, format: 'pdf', steps: true }, bad: { ...chat, format: 'html', steps: true } },
    'thread.context': { good: chat, bad: null },
    'thread.compact': { good: chat, bad: {} },
    'plan.setMode': { good: { ...chat, on: true }, bad: { ...chat, on: null } },
    'plan.get': { good: chat, bad: {} },
    'plan.save': { good: { ...chat, planId: ID, text: 'First this' }, bad: { ...chat, planId: ID, text: 'x'.repeat(PLAN_TEXT_MAX + 1) } },
    'plan.approve': { good: { ...chat, planId: ID, text: 'First this', secretOk: true }, bad: { ...chat, planId: ID, text: 'First this', secretOk: false } },
    'plan.dismiss': { good: { ...chat, planId: ID }, bad: chat },
    'side.ask': { good: { ...chat, sideId: null, text: 'Why?' }, bad: { ...chat, sideId: null, text: '  ' } },
    'side.stop': { good: { sideId: ID }, bad: chat },
    'side.close': { good: { sideId: ID }, bad: {} },
    'thread.queue.edit': { good: { ...chat, id: 'q1', text: 'Then that' }, bad: { ...chat, id: '', text: 'Then that' } },
    'attach.text': { good: { name: 'notes.txt', text: 'long' }, bad: { name: 'notes.txt', text: '' } },
    'attach.chat': { good: chat, bad: {} },
    'attach.find': { good: { ...chat, query: '' }, bad: chat },
    'attach.file': { good: { ...chat, ref: ID }, bad: { ...chat, ref: '../a.txt' } },
    'prompt.list': { good: {}, bad: [] },
    'prompt.save': { good: { name: 'Weekly', text: 'Write the report' }, bad: { name: '', text: 'x' } },
    'prompt.remove': { good: { id: ID }, bad: {} },
  });
});

describe('the name of a chat', () => {
  it('is written by the person, or made by main from the words the chat starts with: one of the two', () => {
    const rename = chatEssentialsRequestSchemas['thread.rename'];
    expect(rename.safeParse({ ...chat, words: 'Tidy the shop\nthen close it' }).success).toBe(true);
    for (const bad of [chat, { ...chat, words: '  ' }, { ...chat, title: 'Shop', words: 'Tidy the shop' }]) expect(rename.safeParse(bad).success).toBe(false);
  });
});

describe('chat pushes', () => {
  it('say what to read again, answer a side question, and show a command at work', () => {
    checkPush(parseThreadChangedPayload, { ...chat, what: 'plan' });
    checkPush(parseSideEventPayload, { ...chat, sideId: ID, seq: 0, type: 'delta', text: 'Yes' });
    checkPush(parseSideEventPayload, { ...chat, sideId: ID, seq: 1, type: 'done' });
    checkPush(parseSideEventPayload, { ...chat, sideId: ID, seq: 1, type: 'error', code: 'ENGINE_FAILED' });
    checkPush(parseToolOutputPayload, { ...chat, runId: 'r1', toolCallId: 'c1', chunk: 'ok' });
    expect(parseToolOutputPayload({ ...chat, runId: 'r1', toolCallId: 'c1', chunk: 'x'.repeat(4001) }).ok).toBe(false);
  });
});

describe('secrets in pasted words', () => {
  it('are named by kind, and "send as it is" is true or left out', () => {
    expect(SECRET_IN_TEXT).toBe('SECRET_IN_TEXT');
    expect(PASTED_SECRET_KINDS).toEqual(['api_key', 'access_token', 'private_key', 'connection_string']);
    expect(secretOk.safeParse(true).success).toBe(true);
    expect(secretOk.safeParse(undefined).success).toBe(true);
    expect(secretOk.safeParse(false).success).toBe(false);
  });
});
