import { describe, expect, it } from 'vitest';
import { buildClaudeArgs } from '../../src/engines/claude/claude-args.js';

const base = { mcpConfig: '{"mcpServers":{}}', tools: [] as string[] };

const valueOf = (args: readonly string[], flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};

describe('buildClaudeArgs', () => {
  it('passes a model team role effort as --effort and refuses anything else', () => {
    expect(valueOf(buildClaudeArgs({ ...base, effort: 'max' }), '--effort')).toBe('max');
    expect(buildClaudeArgs(base)).not.toContain('--effort');
    expect(() => buildClaudeArgs({ ...base, effort: '--danger' })).toThrow();
  });

  it('runs headless with stream-json in and out, verbose', () => {
    const args = buildClaudeArgs(base);
    expect(args[0]).toBe('-p');
    expect(valueOf(args, '--input-format')).toBe('stream-json');
    expect(valueOf(args, '--output-format')).toBe('stream-json');
    expect(args).toContain('--verbose');
  });

  it('asks for partial messages so text streams token by token (P1.5-B2)', () => {
    const args = buildClaudeArgs({ ...base, model: 'haiku', maxBudgetUsd: 0.5 });
    expect(args.filter((a) => a === '--include-partial-messages')).toHaveLength(1);
  });

  it('isolates the run from the user setup: strict MCP config, our config, no setting sources', () => {
    const args = buildClaudeArgs(base);
    expect(args).toContain('--strict-mcp-config');
    expect(valueOf(args, '--mcp-config')).toBe('{"mcpServers":{}}');
    expect(valueOf(args, '--setting-sources')).toBe('');
    expect(args).toContain('--no-session-persistence');
  });

  it('always passes an explicit tool list, empty means no tools', () => {
    expect(valueOf(buildClaudeArgs(base), '--tools')).toBe('');
    expect(valueOf(buildClaudeArgs({ ...base, tools: ['Read', 'Bash'] }), '--tools')).toBe('Read,Bash');
  });

  it('routes every permission prompt to the host over stdio, in default mode', () => {
    const args = buildClaudeArgs(base);
    expect(valueOf(args, '--permission-prompt-tool')).toBe('stdio');
    expect(valueOf(args, '--permission-mode')).toBe('default');
  });

  it('never bypasses permissions or forces API-key auth', () => {
    const args = buildClaudeArgs({ ...base, model: 'haiku', maxBudgetUsd: 0.5 });
    for (const banned of ['--bare', '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions']) {
      expect(args).not.toContain(banned);
    }
    expect(valueOf(args, '--permission-mode')).not.toBe('bypassPermissions');
  });

  it('adds model and budget cap only when given', () => {
    expect(buildClaudeArgs(base)).not.toContain('--model');
    expect(buildClaudeArgs(base)).not.toContain('--max-budget-usd');
    const args = buildClaudeArgs({ ...base, model: 'haiku', maxBudgetUsd: 0.25 });
    expect(valueOf(args, '--model')).toBe('haiku');
    expect(valueOf(args, '--max-budget-usd')).toBe('0.25');
  });

  it('never puts the prompt on the command line: no positional argument after -p', () => {
    const args = buildClaudeArgs({ ...base, model: 'haiku', maxBudgetUsd: 0.25 });
    expect(args[1]?.startsWith('--')).toBe(true);
    for (let i = 1; i < args.length; i++) {
      // Every token is either a flag or the value right after a value-taking flag.
      if (!args[i]?.startsWith('--')) expect(args[i - 1]?.startsWith('--')).toBe(true);
    }
  });

  it.each([['Bash;rm'], ['Read Write'], ['']])('rejects a bad tool name %j', (tool) => {
    expect(() => buildClaudeArgs({ ...base, tools: [tool] })).toThrow(/tool name/i);
  });

  it('rejects a model name that could smuggle a flag', () => {
    expect(() => buildClaudeArgs({ ...base, model: '--bare' })).toThrow(/model/i);
  });
});

describe('nothing can skip the permission prompt tool (P1-B6b)', () => {
  const count = (args: readonly string[], flag: string): number => args.filter((a) => a === flag).length;

  it('ignores allow lists and permission modes smuggled in as options', () => {
    const smuggled = {
      ...base,
      tools: ['Bash'],
      allowedTools: ['Bash'],
      allowed_tools: ['Bash'],
      permissionMode: 'bypassPermissions',
      dangerouslySkipPermissions: true,
    } as unknown as Parameters<typeof buildClaudeArgs>[0];
    const args = buildClaudeArgs(smuggled);
    for (const flag of ['--allowedTools', '--allowed-tools', '--dangerously-skip-permissions']) {
      expect(args).not.toContain(flag);
    }
    expect(valueOf(args, '--permission-mode')).toBe('default');
    expect(valueOf(args, '--permission-prompt-tool')).toBe('stdio');
  });

  it('passes the prompt tool and the permission mode exactly once, so nothing later overrides them', () => {
    const args = buildClaudeArgs({ ...base, tools: ['Read', 'Bash'], model: 'haiku', maxBudgetUsd: 1 });
    expect(count(args, '--permission-prompt-tool')).toBe(1);
    expect(count(args, '--permission-mode')).toBe(1);
  });

  it.each([['--allowedTools'], ['Bash(*)'], ['--permission-mode=bypassPermissions']])(
    'refuses %j as a tool name, so the tool list cannot pre-approve anything',
    (tool) => {
      expect(() => buildClaudeArgs({ ...base, tools: [tool] })).toThrow(/tool name/i);
    },
  );

  it('keeps --no-session-persistence: recovery rebuilds from our own history, never --resume (ADR 0001)', () => {
    const args = buildClaudeArgs(base);
    expect(args).toContain('--no-session-persistence');
    expect(args).not.toContain('--resume');
    expect(args).not.toContain('--session-id');
  });

  it('injects role/system text with --append-system-prompt only when given, as one argument', () => {
    expect(buildClaudeArgs(base)).not.toContain('--append-system-prompt');
    const text = 'You are a café assistant.\nLine "two" --tools Bash';
    const args = buildClaudeArgs({ ...base, appendSystemPrompt: text });
    expect(args.slice(args.indexOf('--append-system-prompt'), args.indexOf('--append-system-prompt') + 2)).toEqual([
      '--append-system-prompt',
      text,
    ]);
    expect(count(args, '--tools')).toBe(1);
  });

  it('ask_always (P2-B8): --settings with permission ask rules for the given tools, only when given', () => {
    expect(buildClaudeArgs(base)).not.toContain('--settings');
    expect(buildClaudeArgs({ ...base, askTools: [] })).not.toContain('--settings');
    const args = buildClaudeArgs({ ...base, tools: ['Read', 'Bash'], askTools: ['Read', 'Bash'] });
    expect(JSON.parse(valueOf(args, '--settings') ?? 'null')).toEqual({ permissions: { ask: ['Read', 'Bash'] } });
    // Never a looser mode alongside it.
    expect(valueOf(args, '--permission-mode')).toBe('default');
    expect(() => buildClaudeArgs({ ...base, askTools: ['Read --x'] })).toThrow(/Invalid Claude tool name/);
  });

  it('P9-B3: hooks go in the same --settings as the ask rules, and alone when there are none', () => {
    const hooks = { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'http', url: 'http://127.0.0.1:1/hooks/t/x/post-tool-use' }] }] };
    const alone = buildClaudeArgs({ ...base, hooks });
    expect(alone.filter((a) => a === '--settings')).toHaveLength(1);
    expect(JSON.parse(valueOf(alone, '--settings') ?? 'null')).toEqual({ hooks });
    const both = buildClaudeArgs({ ...base, tools: ['Bash'], askTools: ['Bash'], hooks });
    expect(both.filter((a) => a === '--settings')).toHaveLength(1);
    expect(JSON.parse(valueOf(both, '--settings') ?? 'null')).toEqual({ permissions: { ask: ['Bash'] }, hooks });
    expect(valueOf(both, '--setting-sources')).toBe('');
  });
});
