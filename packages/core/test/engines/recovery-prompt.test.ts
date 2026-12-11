import { describe, expect, it } from 'vitest';
import { RECOVERY_BUDGET_CHARS, buildRecoveryPrompt } from '../../src/engines/recovery-prompt.js';

describe('buildRecoveryPrompt (ADR 0001 §6)', () => {
  it('without history the prompt is the new text unchanged', () => {
    expect(buildRecoveryPrompt([], 'مرحبا')).toBe('مرحبا');
  });

  it('puts the earlier turns, oldest first, in one block before the new text', () => {
    const prompt = buildRecoveryPrompt(
      [
        { role: 'user', text: 'ما اسم الملف؟' },
        { role: 'assistant', text: 'notes.txt' },
      ],
      'افتحه',
    );
    expect(prompt).toMatch(/^<conversation_so_far>\n/);
    const block = prompt.slice(0, prompt.indexOf('</conversation_so_far>'));
    expect(block.indexOf('User: ما اسم الملف؟')).toBeGreaterThan(-1);
    expect(block.indexOf('Assistant: notes.txt')).toBeGreaterThan(block.indexOf('User: ما اسم الملف؟'));
    expect(prompt.endsWith('</conversation_so_far>\n\nافتحه')).toBe(true);
  });

  it('drops the oldest turns first to stay under the character budget', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({ role: 'user' as const, text: `turn-${i} ${'x'.repeat(90)}` }));
    const prompt = buildRecoveryPrompt(history, 'new', 400);
    const block = prompt.slice(0, prompt.indexOf('</conversation_so_far>'));
    expect(block).toContain('turn-9');
    expect(block).not.toContain('turn-0');
    expect(block).toContain('earlier messages omitted');
    const kept = history.filter((h) => block.includes(h.text.split(' ')[0] as string)).map((h) => h.text.length + 6);
    expect(kept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(400);
  });

  it('keeps the tail of a single turn larger than the budget', () => {
    const prompt = buildRecoveryPrompt([{ role: 'assistant', text: `${'a'.repeat(500)}END` }], 'new', 100);
    expect(prompt).toContain('END');
    expect(prompt.length).toBeLessThan(300);
  });

  it('skips empty turns, and the default budget is 24,000 characters', () => {
    expect(RECOVERY_BUDGET_CHARS).toBe(24_000);
    expect(buildRecoveryPrompt([{ role: 'assistant', text: '' }], 'new')).toBe('new');
  });
});
