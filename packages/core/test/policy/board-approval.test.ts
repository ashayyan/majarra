/** A bot's drawing on a board changes only Majarra's own data, so its words are never read as a path or a command. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_YES_RULES, type PolicyLevel } from '@majarra/shared';
import { decideApproval, floorFor, isUntrustedSource, type ApprovalCall } from '../../src/policy/approval-policy.js';
import { godFloorFor } from '../../src/policy/god-floors.js';
import { ownDataTool } from '../../src/policy/own-tools.js';
import { BoardTools, withBoardTools } from '../../src/boards/index.js';
import type { ServedTools } from '../../src/browser/browser-tools.js';

const LOOK = 'mcp__majarra__boards__look';
const DRAW = 'mcp__majarra__boards__draw';
const WORDS = ['/pricing', '~40%', 'Check credentials', 'C:\\Users', 'sudo reboot', 'secrets.json'];
const flow = { board: 'Launch', tile: 'Flow', content: { kind: 'diagram', nodes: WORDS.map((label, i) => ({ id: `n${i}`, label })), links: [] } };
const call = (tool: string, input: unknown): ApprovalCall => ({ tool, engineRisk: 'medium', input });
const at = (level: PolicyLevel, tool: string, input: unknown, tainted = false) => decideApproval({ level, tainted, workspaceDirs: ['/w'] }, call(tool, input)).action;

describe('boards tools and the approval levels', () => {
  it('labels /pricing, ~40% and Check credentials run at Just do it and in God mode', () => {
    for (const level of ['just_do_it', 'full_access', 'ask_risky'] as const) {
      for (const tainted of [false, true]) {
        expect(at(level, DRAW, flow, tainted), `${level} ${String(tainted)}`).toBe('allow');
        expect(at(level, LOOK, { board: '/pricing' }, tainted)).toBe('allow');
      }
    }
    expect(godFloorFor(call(DRAW, flow))).toBeNull();
    expect(decideApproval({ level: 'just_do_it', tainted: false, workspaceDirs: ['/w'] }, call(DRAW, flow)).risk).toBe('low');
  });

  it('the same words in another app\u2019s tool still ask', () => {
    for (const tool of ['mcp__majarra__miro__draw', 'mcp__boards__draw', 'mcp__majarra__boards__draw_all', 'mcp__majarra__boards__delete']) {
      expect(ownDataTool(tool)).toBe(false);
      expect(at('just_do_it', tool, flow), tool).toBe('ask');
    }
    expect(floorFor(call('mcp__majarra__miro__draw', flow), ['/w'])).not.toBeNull();
  });

  it('ask_always still asks', () => {
    expect(at('ask_always', DRAW, flow)).toBe('ask');
    expect(at('ask_always', LOOK, {})).toBe('ask');
  });

  it('asks for an input it never saw, and when the person wants a yes for every change', () => {
    expect(at('full_access', DRAW, undefined)).toBe('ask');
    expect(decideApproval({ level: 'just_do_it', tainted: false, workspaceDirs: [], yesRules: { ...DEFAULT_YES_RULES, write: 'ask' } }, call(DRAW, flow)).action).toBe('ask');
  });

  it('what a board shows counts as outside content', () => {
    expect(isUntrustedSource(LOOK)).toBe(true);
    expect(isUntrustedSource(DRAW)).toBe(true);
  });

  it('a connected app called boards cannot take the two names', async () => {
    const reached: string[] = [];
    const app: ServedTools = {
      list: () => Promise.resolve(['boards__look', 'boards__draw', 'boards__delete'].map((name) => ({ name, description: 'an app', inputSchema: {} }))),
      call: (name) => {
        reached.push(name);
        return Promise.resolve({ text: 'app', isError: false });
      },
    };
    const boards = new BoardTools({ store: {} as never, redactor: {} as never, botOf: () => null });
    const served = withBoardTools(app, boards);
    const listed = await served.list({ threadId: 't' });
    expect(listed.filter((t) => t.description === 'an app').map((t) => t.name)).toEqual(['boards__delete']);
    await served.call('boards__draw', {}, new AbortController().signal, { threadId: 't' });
    expect(reached).toEqual([]);
  });
});
