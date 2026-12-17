import { describe, expect, it } from 'vitest';
import { checkEngineUse, enginePolicy, modelAllowed } from '../../src/engines/engine-policy.js';
import { ACP_AGENTS, type AcpAgentSpec } from '../../src/engines/acp/agents.js';

describe('engine policy (P3-B9)', () => {
  it('Claude may run attended and unattended, with any model', () => {
    expect(checkEngineUse('claude', { unattended: true, model: 'haiku' })).toBeNull();
  });

  it('Copilot is checked for chat but not for routines (its terms row allows signed-in desktop use only)', () => {
    expect(enginePolicy('copilot')).toMatchObject({ acpAgentId: 'github-copilot-cli', termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('copilot', {})).toBeNull();
    expect(checkEngineUse('copilot', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
  });

  it('Codex runs in chat on the person\'s own CLI but not in routines; an unknown engine is refused', () => {
    expect(enginePolicy('codex')).toMatchObject({ acpAgentId: null, termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('codex', { model: 'gpt-5.1-codex' })).toBeNull();
    expect(checkEngineUse('codex', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
    // Devin through its API: chat only, since unattended runs would spend ACUs with nobody there.
    expect(enginePolicy('devin')).toMatchObject({ acpAgentId: null, termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('devin', {})).toBeNull();
    expect(checkEngineUse('devin', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
    expect(checkEngineUse('grok', {})).toBe('ENGINE_UNKNOWN');
  });

  it('a model outside an engine\'s allowed list is refused; `*` matches any run of characters', () => {
    expect(modelAllowed(['gemini-*'], 'gemini-3-pro')).toBe(true);
    expect(modelAllowed(['gemini-*'], 'claude-opus')).toBe(false);
    expect(modelAllowed(['gemini-*'], 'xgemini-3')).toBe(false);
    expect(modelAllowed(null, 'anything')).toBe(true);
    const antigravity = ACP_AGENTS.find((a: AcpAgentSpec) => a.id === 'antigravity');
    expect(antigravity?.allowedModels).toEqual(['gemini-*']);
  });

  it('every ACP agent a bot can pick is terms-checked (D24)', () => {
    const copilot = ACP_AGENTS.find((a) => a.id === 'github-copilot-cli');
    expect(copilot?.termsCheckedOn).toBe('2026-12-11');
    // Copilot and OpenCode so far; the rest stay unchecked until their own terms rows land.
    expect(ACP_AGENTS.filter((a) => a.termsChecked).map((a) => a.id)).toEqual(['github-copilot-cli', 'opencode']);
  });
});
