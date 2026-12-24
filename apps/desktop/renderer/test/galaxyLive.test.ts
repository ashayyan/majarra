import { describe, expect, it } from 'vitest';
import { botStates, EMPTY_SKY, HANDOFF_MS, skyReducer, type SkyAction, type SkyLive } from '../src/galaxy/live';

const ev = (runId: string, kind: string, at: number, botId: string | null = 'b1', threadId = 't1'): SkyAction => ({
  type: 'event',
  threadId,
  botId,
  runId,
  kind,
  at,
});
const play = (...actions: SkyAction[]): SkyLive => actions.reduce(skyReducer, EMPTY_SKY);

describe('P2-F1 galaxy live state', () => {
  it('a run makes its bot work; the result makes it idle again', () => {
    let sky = play(ev('r1', 'text_delta', 0));
    expect(botStates(sky).get('b1')).toBe('thinking');
    sky = skyReducer(sky, ev('r1', 'result', 10));
    expect(botStates(sky).get('b1')).toBeUndefined();
  });

  it('runs of a plain chat (no bot) are ignored', () => {
    expect(play(ev('r1', 'text_delta', 0, null)).runs.size).toBe(0);
  });

  it('an approval request makes it wait for you; a usage line does not end the wait, a tool call does', () => {
    let sky = play(ev('r1', 'text_delta', 0), ev('r1', 'approval_request', 1));
    expect(botStates(sky).get('b1')).toBe('waiting');
    sky = skyReducer(sky, ev('r1', 'usage', 2));
    expect(botStates(sky).get('b1')).toBe('waiting');
    sky = skyReducer(sky, ev('r1', 'tool_call', 3));
    expect(botStates(sky).get('b1')).toBe('thinking');
  });

  it('waiting beats working when one bot has two runs', () => {
    const sky = play(ev('r1', 'text_delta', 0, 'b1', 't1'), ev('r2', 'approval_request', 0, 'b1', 't2'));
    expect(botStates(sky).get('b1')).toBe('waiting');
  });

  it('an engine error leaves the bot stopped until it runs again', () => {
    let sky = play(ev('r1', 'text_delta', 0), ev('r1', 'error', 1));
    expect(botStates(sky).get('b1')).toBe('error');
    sky = skyReducer(sky, ev('r2', 'text_delta', 2));
    expect(botStates(sky).get('b1')).toBe('thinking');
  });

  it('a limit is its own state, not an error, until the bot runs again', () => {
    let sky = play(ev('r1', 'text_delta', 0), { ...ev('r1', 'error', 1), limit: true } as SkyAction);
    expect(botStates(sky).get('b1')).toBe('limit');
    sky = skyReducer(sky, ev('r2', 'text_delta', 2));
    expect(botStates(sky).get('b1')).toBe('thinking');
    // A run main stopped at the bot's budget ends as a result.
    sky = skyReducer(sky, { ...ev('r2', 'result', 3), limit: true } as SkyAction);
    expect(botStates(sky).get('b1')).toBe('limit');
    // Refused before it ran: no run, only the refusal.
    expect(botStates(play({ type: 'limit', botId: 'b9' })).get('b9')).toBe('limit');
  });

  it('a late event of a finished run never wakes it', () => {
    const sky = play(ev('r1', 'text_delta', 0), ev('r1', 'result', 1), ev('r1', 'usage', 2));
    expect(botStates(sky).size).toBe(0);
  });

  it('a member starting right after another in the same thread is a hand-off (a comet)', () => {
    const sky = play(ev('r1', 'text_delta', 0, 'a'), ev('r1', 'result', 100, 'a'), ev('r2', 'text_delta', 400, 'b'));
    expect(sky.handoffs).toEqual([{ id: 'r2', from: 'a', to: 'b', threadId: 't1', at: 400 }]);
    expect(skyReducer(sky, { type: 'handoffDone', id: 'r2' }).handoffs).toEqual([]);
  });

  it('no comet for the same bot, another thread, or after the hand-off window', () => {
    const base = [ev('r1', 'text_delta', 0, 'a'), ev('r1', 'result', 100, 'a')];
    expect(play(...base, ev('r2', 'text_delta', 200, 'a')).handoffs).toEqual([]);
    expect(play(...base, ev('r2', 'text_delta', 200, 'b', 't2')).handoffs).toEqual([]);
    expect(play(...base, ev('r2', 'text_delta', 100 + HANDOFF_MS + 1, 'b')).handoffs).toEqual([]);
  });

  it('approvals left waiting when the app opened show as waiting until their run moves on', () => {
    let sky = play({ type: 'pending', items: [{ runId: 'r9', threadId: 't1', botId: 'b1' }] });
    expect(botStates(sky).get('b1')).toBe('waiting');
    sky = skyReducer(sky, ev('r9', 'text_delta', 5, null));
    expect(botStates(sky).get('b1')).toBe('thinking');
  });

  it('an answered approval makes it work again before the run says anything', () => {
    const sky = play(ev('r1', 'approval_request', 0), { type: 'answered', runId: 'r1' });
    expect(botStates(sky).get('b1')).toBe('thinking');
    expect(skyReducer(sky, { type: 'answered', runId: 'r1' })).toBe(sky);
    expect(skyReducer(EMPTY_SKY, { type: 'answered', runId: 'r9' })).toBe(EMPTY_SKY);
  });
});
