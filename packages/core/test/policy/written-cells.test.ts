/** What our own writers put in a cell, a paragraph or a slide is text: only the path is judged as a path. */
import { describe, expect, it } from 'vitest';
import { floorFor, isUntrustedSource, type ApprovalCall } from '../../src/policy/approval-policy.js';
import { godFloorFor } from '../../src/policy/god-floors.js';

const call = (tool: string, input: unknown): ApprovalCall => ({ tool, engineRisk: 'medium', input });
const HOSTILE = ['/etc/passwd', "=cmd|'/c calc'!A1", 'C:\\Windows\\System32', 'sudo rm -rf /', 'secrets.json', '~/.ssh/id_rsa'];
const inputs: [string, Record<string, unknown>][] = [
  ['mcp__majarra__sheets__write', { sheets: [{ name: 'S', header: HOSTILE, rows: [HOSTILE] }] }],
  ['mcp__majarra__sheets__edit', { ops: [{ op: 'set', cells: HOSTILE.map((v) => [v]) }] }],
  ['mcp__majarra__documents__write', { title: 'T', blocks: HOSTILE.map((text) => ({ type: 'paragraph', text })) }],
  ['mcp__majarra__documents__write', { title: 'T', slides: [{ title: '/pricing', bullets: HOSTILE }] }],
];

describe('cells and paragraphs of our own writers', () => {
  it.each(inputs)('%s: the words are not a path or a command', (tool, input) => {
    expect(floorFor(call(tool, { path: 'plan.xlsx', ...input }), ['/w'])).toBeNull();
    expect(godFloorFor(call(tool, { path: 'plan.xlsx', ...input }))).toBeNull();
  });

  it.each(inputs)('%s: the path is still judged', (tool, input) => {
    expect(floorFor(call(tool, { path: '/etc/cron.d/x', ...input }), ['/w'])).toBe('outside_workspace');
    expect(floorFor(call(tool, { path: '/w/.env', ...input }), ['/w'])).toBe('credential');
    expect(godFloorFor(call(tool, { path: '/w/.env', ...input }))).toBe('credential');
  });

  it('a card number in a cell is still refused in God mode', () => {
    expect(godFloorFor(call('mcp__majarra__sheets__write', { path: 'a.xlsx', sheets: [{ name: 'S', rows: [['4111 1111 1111 1111']] }] }))).toBe('card_number');
  });

  it('another app\u2019s rows are read as before', () => {
    for (const tool of ['mcp__majarra__airtable__write', 'mcp__sheets__write']) {
      expect(floorFor(call(tool, { rows: [['/etc/passwd']] }), ['/w']), tool).toBe('credential');
    }
  });

  it('what a sheet or a document holds counts as outside content', () => {
    for (const tool of ['mcp__majarra__sheets__read', 'mcp__majarra__documents__read']) expect(isUntrustedSource(tool)).toBe(true);
  });
});
