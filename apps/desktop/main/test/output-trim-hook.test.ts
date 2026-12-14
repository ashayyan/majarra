import { describe, expect, it } from 'vitest';
import { outputTrimHook } from '../src/output-trim-hook.js';

const passing = Array.from({ length: 150 }, (_, i) => ` ✓ test/m-${String(i)}.test.ts > case ${String(i)} 2ms`).join('\n') + '\n Tests  150 passed (150)';
const bash = (response: unknown, command = 'pnpm exec vitest run') => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command },
  tool_response: response,
});
const ok = { stdout: passing, stderr: '', interrupted: false, isImage: false, noOutputExpected: false };

describe('outputTrimHook (P9-B3)', () => {
  it('replaces a long Bash result with its trimmed form and keeps every other field', () => {
    const answer = outputTrimHook(bash(ok), true) as {
      hookSpecificOutput: { hookEventName: string; updatedToolOutput: Record<string, unknown> };
    };
    expect(answer.hookSpecificOutput.hookEventName).toBe('PostToolUse');
    const out = answer.hookSpecificOutput.updatedToolOutput;
    expect(out).toMatchObject({ stderr: '', interrupted: false, isImage: false, noOutputExpected: false });
    expect(String(out['stdout']).length).toBeLessThan(passing.length / 5);
    expect(out['stdout']).toContain('Tests  150 passed (150)');
  });

  it('changes nothing while the switch is off', () => {
    expect(outputTrimHook(bash(ok), false)).toEqual({});
  });

  it('changes nothing for another tool, a failed call, an interrupted command, an image or odd input', () => {
    expect(outputTrimHook({ ...bash(ok), tool_name: 'Read' }, true)).toEqual({});
    expect(outputTrimHook(bash(`Exit code 1\n${passing}`), true)).toEqual({});
    expect(outputTrimHook(bash({ ...ok, interrupted: true }), true)).toEqual({});
    expect(outputTrimHook(bash({ ...ok, isImage: true }), true)).toEqual({});
    expect(outputTrimHook(bash({ stdout: 1, stderr: '' }), true)).toEqual({});
    for (const odd of [null, 'x', [], {}]) expect(outputTrimHook(odd, true)).toEqual({});
  });

  it('changes nothing when trimming would not help', () => {
    expect(outputTrimHook(bash({ ...ok, stdout: 'hello' }), true)).toEqual({});
  });
});
