import { describe, expect, it } from 'vitest';
import ar from '../src/i18n/ar.json';
import { formatCost, formatLatency, replyChips } from '../src/chat/replyMeta';
import { toolInputText, toolKind, toolTarget } from '../src/chat/tools';

describe('reply chips (UX-3)', () => {
  it('formats tokens, cost and time in English with Latin digits', () => {
    expect(replyChips({ tokens: 1234, costUsd: 0.0042, ms: 4210 }, 'en')).toEqual([
      { kind: 'tokens', text: '1.2K tokens', label: 'Tokens' },
      { kind: 'cost', text: '$0.004', label: 'Cost' },
      { kind: 'time', text: '4.2 s', label: 'Reply time' },
    ]);
  });

  it('formats the same reply in Arabic, still with Latin digits like the header', () => {
    expect(replyChips({ tokens: 1234, costUsd: 0.0042, ms: 4210 }, 'ar')).toEqual([
      { kind: 'tokens', text: '1.2K توكن', label: 'التوكنات' },
      { kind: 'cost', text: '$0.004', label: 'التكلفة' },
      { kind: 'time', text: '4.2 ث', label: ar.chipTimeLabel },
    ]);
  });

  it('says one token in the singular', () => {
    expect(replyChips({ tokens: 1 }, 'en')[0]?.text).toBe('1 token');
    expect(replyChips({ tokens: 21 }, 'en')[0]?.text).toBe('21 tokens');
  });

  it('agrees the Arabic noun with 1, 2, 3-10, 11-99 and 100+ (docs/ARABIC.md §4)', () => {
    const text = (tokens: number) => replyChips({ tokens }, 'ar')[0]?.text;
    expect(text(1)).toBe('توكن واحد');
    expect(text(2)).toBe('توكنان');
    expect(text(5)).toBe('5 توكنات');
    expect(text(10)).toBe('10 توكنات');
    expect(text(15)).toBe('15 توكنًا');
    expect(text(99)).toBe('99 توكنًا');
    expect(text(100)).toBe('100 توكن');
    expect(text(250)).toBe('250 توكنًا');
    expect(text(1234)).toBe('1.2K توكن');
    expect(text(103)).toBe('103 توكنات');
    expect(text(0)).toBe('0 توكن');
    expect(replyChips({ tokens: 2 }, 'en')[0]?.text).toBe('2 tokens');
    expect(replyChips({ tokens: 5 }, 'en')[0]?.text).toBe('5 tokens');
  });

  it('leaves out a chip whose value is unknown instead of showing a fake', () => {
    expect(replyChips({ tokens: 21 }, 'en').map((c) => c.kind)).toEqual(['tokens']);
    expect(replyChips({ ms: 900 }, 'ar').map((c) => c.kind)).toEqual(['time']);
    expect(replyChips({}, 'en')).toEqual([]);
    expect(replyChips({ tokens: Number.NaN, costUsd: -1, ms: Number.POSITIVE_INFINITY }, 'en')).toEqual([]);
  });

  it('keeps small costs readable without inventing precision', () => {
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(0.0004)).toBe('<$0.001');
    expect(formatCost(0.0042)).toBe('$0.004');
    expect(formatCost(0.31)).toBe('$0.31');
    expect(formatCost(0.0315)).toBe('$0.032');
    expect(formatCost(2)).toBe('$2.00');
    expect(formatCost(12.345)).toBe('$12.35');
  });

  it('formats reply time in seconds, then minutes, in both languages', () => {
    expect(formatLatency(640, 'en')).toBe('0.6 s');
    expect(formatLatency(40, 'en')).toBe('0.1 s');
    expect(formatLatency(12_400, 'en')).toBe('12 s');
    expect(formatLatency(125_000, 'en')).toBe('2 min 5 s');
    expect(formatLatency(640, 'ar')).toBe('0.6 ث');
    expect(formatLatency(125_000, 'ar')).toBe('2 د 5 ث');
  });
});

describe('tool rows (UX-3)', () => {
  it('sorts tool names into a few kinds for the icon', () => {
    expect(toolKind('Bash')).toBe('shell');
    expect(toolKind('shell')).toBe('shell');
    expect(toolKind('Read')).toBe('file');
    expect(toolKind('Edit')).toBe('file');
    expect(toolKind('Grep')).toBe('search');
    expect(toolKind('Glob')).toBe('search');
    expect(toolKind('WebFetch')).toBe('web');
    expect(toolKind('mcp__notes__save')).toBe('other');
  });

  it('picks a short target from the usual input fields', () => {
    expect(toolTarget({ command: 'pnpm test' })).toBe('pnpm test');
    expect(toolTarget({ file_path: 'C:\\repo\\src\\app.ts' })).toBe('C:\\repo\\src\\app.ts');
    expect(toolTarget({ pattern: 'TODO', path: 'src' })).toBe('TODO');
    expect(toolTarget({ url: 'https://example.com/a' })).toBe('https://example.com/a');
    expect(toolTarget({ other: 1 })).toBeNull();
    expect(toolTarget('dir')).toBe('dir');
    expect(toolTarget(null)).toBeNull();
  });

  it('cuts a long target to one line', () => {
    const long = `echo ${'x'.repeat(200)}\nsecond line`;
    const target = toolTarget({ command: long }) ?? '';
    expect(target.length).toBeLessThanOrEqual(60);
    expect(target.endsWith('…')).toBe(true);
    expect(target).not.toContain('\n');
  });

  it('shows the full input as readable JSON, capped', () => {
    expect(toolInputText({ command: 'dir' })).toBe('{\n  "command": "dir"\n}');
    expect(toolInputText(undefined)).toBe('');
    expect(toolInputText({ blob: 'y'.repeat(10_000) }).length).toBeLessThanOrEqual(2_001);
  });
});
