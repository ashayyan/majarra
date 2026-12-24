import { API_ENGINES } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { ACP_BOT_ENGINES, checkEngineUse, enginePolicy, holdsAccess, isSubscriptionEngine, modelAllowed, subscriptionEngines } from '../../src/engines/engine-policy.js';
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
    expect(checkEngineUse('qwen', {})).toBe('ENGINE_UNKNOWN');
  });

  it('subscriptions (owner, 2026-12-19): Antigravity, Grok Build and Cursor run in chat, never in routines', () => {
    expect(enginePolicy('antigravity')).toMatchObject({ acpAgentId: 'antigravity', termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('antigravity', {})).toBeNull();
    expect(checkEngineUse('antigravity', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
    expect(checkEngineUse('antigravity', { model: 'gemini-3-pro' })).toBeNull();
    expect(checkEngineUse('antigravity', { model: 'claude-opus' })).toBe('ENGINE_MODEL_NOT_ALLOWED');
    expect(enginePolicy('grok')).toMatchObject({ acpAgentId: 'grok-build', termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('grok', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
    expect(enginePolicy('cursor')).toMatchObject({ acpAgentId: 'cursor', termsChecked: true, allowUnattended: false });
    expect(checkEngineUse('cursor', { unattended: true })).toBe('ENGINE_NOT_UNATTENDED');
  });

  it('a subscription engine spends plan limits, not money; model APIs and unknown engines are not subscriptions', () => {
    for (const e of ['claude', 'codex', 'copilot', 'opencode', 'devin', 'antigravity', 'grok', 'cursor']) expect(isSubscriptionEngine(e), e).toBe(true);
    for (const e of ['anthropic', 'openai', 'gemini', 'xai', 'ollama', 'fake', 'qwen']) expect(isSubscriptionEngine(e), e).toBe(false);
    expect(subscriptionEngines().sort()).toEqual(['antigravity', 'claude', 'codex', 'copilot', 'cursor', 'devin', 'grok', 'opencode']);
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
    // The rest stay unchecked until their own terms rows land.
    expect(ACP_AGENTS.filter((a) => a.termsChecked).map((a) => a.id)).toEqual(['github-copilot-cli', 'antigravity', 'grok-build', 'cursor', 'opencode']);
  });

  it('trusts only the engines Majarra can hold to reading with a plan', () => {
    for (const engine of ['claude', 'codex', ...API_ENGINES]) expect(holdsAccess(engine), engine).toBe(true);
    for (const engine of [...Object.keys(ACP_BOT_ENGINES), 'devin', 'nobody']) expect(holdsAccess(engine), engine).toBe(false);
  });
});
