import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { engineName } from '../src/bots/engineNames';
import { readRunEvent } from '../src/chat/api';
import { chatReducer, initialChat, type RunEvent } from '../src/chat/chatState';
import { FallbackNote } from '../src/chat/ReplyChips';

const TID = '00000000-0000-4000-8000-000000000001';
const result = { type: 'result', runId: 'r', seq: 2, status: 'completed' };

describe('P3-B7 a backup answered: the chat says so', () => {
  it('reads the fallback main puts on a result, and drops an off-shape one', () => {
    const ok = readRunEvent({ threadId: TID, event: { ...result, fallback: { engine: 'openai', reason: 'RATE_LIMITED' } } });
    expect(ok?.event).toMatchObject({ fallback: { engine: 'openai', reason: 'RATE_LIMITED' } });
    for (const fallback of [
      { engine: 'openai', reason: 'INVALID_OUTPUT' },
      { engine: '', reason: 'NETWORK' },
      { engine: 'openai' },
      { engine: 'openai', reason: 'NETWORK', note: 'x' },
      'openai',
    ]) {
      expect(readRunEvent({ threadId: TID, event: { ...result, fallback } })).toBeNull();
    }
  });

  it('the finished reply carries which backup wrote it', () => {
    const ev = (seq: number, body: Record<string, unknown>) => ({ runId: 'r', seq, ...body }) as RunEvent;
    let s = chatReducer(initialChat('t'), { type: 'loaded', messages: [] });
    s = chatReducer(s, { type: 'submit', localId: 'l', text: 'go', at: 0 });
    s = chatReducer(s, {
      type: 'events',
      at: 900,
      events: [ev(0, { type: 'text_delta', text: 'hi' }), ev(1, { type: 'result', status: 'completed', fallback: { engine: 'codex', reason: 'AUTH_REQUIRED' } })],
    });
    expect(s.messages.at(-1)?.meta?.answeredBy).toEqual({ engine: 'codex', reason: 'AUTH_REQUIRED' });
    // A turn the bot's own engine answered says nothing of backups.
    s = chatReducer(s, { type: 'submit', localId: 'm', text: 'again', at: 1000 });
    s = chatReducer(s, { type: 'events', at: 1500, events: [{ ...ev(0, { type: 'text_delta', text: 'ok' }), runId: 'r2' }, { ...ev(1, { type: 'result', status: 'completed' }), runId: 'r2' }] });
    expect(s.messages.at(-1)?.meta?.answeredBy).toBeUndefined();
  });

  const show = (reason: 'AUTH_REQUIRED' | 'UNKNOWN', engine = 'openai') =>
    render(
      <FallbackNote meta={{ answeredBy: { engine, reason } }} />,
    );

  it('names the backup and the reason, even with no chips', () => {
    show('AUTH_REQUIRED');
    expect(screen.getByText(/OpenAI API.*answered because the bot's own engine wasn't signed in\./)).toBeInTheDocument();
    show('UNKNOWN', 'codex');
    expect(screen.getByText(/Codex.* answered because the bot's own engine isn't available\./)).toBeInTheDocument();
  });

  it('an engine this build does not know is shown by its id', () => {
    expect(engineName('claude')).toBe('Claude Code');
    expect(engineName('future-engine')).toBe('future-engine');
    expect(engineName('toString')).toBe('toString');
  });
});

describe('P3-B12 a backup answered because the plan was out of room', () => {
  const until = new Date().setHours(15, 40, 0, 0);

  it('reads the plan and its reset time, and drops an off-shape one', () => {
    const fallback = { engine: 'codex', reason: 'PLAN_FULL', from: 'claude', until };
    expect(readRunEvent({ threadId: TID, event: { ...result, fallback } })?.event).toMatchObject({ fallback });
    expect(readRunEvent({ threadId: TID, event: { ...result, fallback: { engine: 'codex', reason: 'PLAN_FULL', from: 'claude' } } })).not.toBeNull();
    for (const bad of [
      { ...fallback, until: -1 },
      { ...fallback, until: 1.5 },
      { ...fallback, from: '' },
      { ...fallback, note: 'x' },
    ]) {
      expect(readRunEvent({ threadId: TID, event: { ...result, fallback: bad } })).toBeNull();
    }
  });

  const showFull = (withUntil: boolean) =>
    render(
      <FallbackNote meta={{ answeredBy: { engine: 'codex', reason: 'PLAN_FULL', from: 'claude', ...(withUntil && { until }) } }} />,
    );

  it("says which plan was out of room and until when,", () => {
    showFull(true);
    expect(screen.getByText(/Codex.* answered because .*Claude Code.*'s plan was out of room until \d{1,2}:40( PM)?\./)).toBeInTheDocument();
    showFull(false);
    expect(screen.getByText(/Codex.* answered because .*Claude Code.*'s plan hit its limit a short while ago\./)).toBeInTheDocument();
  });
});
