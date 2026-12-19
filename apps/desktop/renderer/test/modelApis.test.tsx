import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { ModelApisSection } from '../src/settings/ModelApisSection';
import { checkModelApi, getModelApis, pasteModelApiKey, readApiProviders } from '../src/connections/modelApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P3-F1: model APIs with the person's own key, and model servers on this PC.
const CLOUD = { id: 'openai' as const, place: 'cloud' as const, hasKey: false, model: '' };
const LOCAL = { id: 'ollama' as const, place: 'local' as const, hasKey: false, model: 'qwen3:8b' };
// Built at run time so secret scanners see no key in the source.
const FAKE_KEY = ['sk', 'proj', 'x'.repeat(30)].join('-');

function renderSection(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <main>
        <ModelApisSection bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

const row = (id: string) => {
  const found = document.querySelector(`[data-model-api="${id}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no row for ${id}`);
  return within(found);
};

describe('P3-F1 model API reader', () => {
  it('reads each provider field by field and refuses a key, an odd place or a repeat', () => {
    expect(readApiProviders({ providers: [{ ...CLOUD, extra: 'x' }, LOCAL] })).toEqual([CLOUD, LOCAL]);
    for (const bad of [
      { providers: [{ ...CLOUD, hasKey: FAKE_KEY }] },
      { providers: [{ ...CLOUD, place: 'moon' }] },
      { providers: [{ ...CLOUD, id: 'nope' }] },
      { providers: [{ ...CLOUD, model: '-rm' }] },
      { providers: [CLOUD, CLOUD] },
      null,
    ]) {
      expect(readApiProviders(bad)).toBeNull();
    }
  });

  it('asks main to paste by id only, reads a check, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { providers: [CLOUD] } }));
    await pasteModelApiKey({ invoke } as unknown as MajarraBridge, 'openai');
    expect(invoke).toHaveBeenLastCalledWith('apiProviders.pasteKey', { id: 'openai' });
    const checked = { invoke: vi.fn(async () => ({ ok: true, data: { id: 'openai', health: 'key_refused' } })) } as unknown as MajarraBridge;
    expect(await checkModelApi(checked, 'openai')).toEqual({ ok: true, value: 'key_refused' });
    const other = { invoke: vi.fn(async () => ({ ok: true, data: { id: 'gemini', health: 'ready' } })) } as unknown as MajarraBridge;
    expect(await checkModelApi(other, 'openai')).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getModelApis(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P3-F1 model APIs section', () => {
  it('sits folded under "Pay-as-you-go API keys (advanced)": subscriptions need no key (owner, 2026-12-19)', async () => {
    const bridge = createMockBridge({ apiProviders: [CLOUD, LOCAL] });
    renderSection(bridge);
    await screen.findByText('OpenAI API');
    const folded = document.querySelector('[data-api-keys-advanced]');
    expect(folded).toBeInstanceOf(HTMLDetailsElement);
    expect((folded as HTMLDetailsElement).open).toBe(false);
    expect(within(folded as HTMLElement).getByText(en.apiKeysAdvanced).tagName).toBe('SUMMARY');
    expect(within(folded as HTMLElement).getByText(en.apiKeysAdvancedHint)).toBeInTheDocument();
  });

  it('pastes a key from the clipboard without showing it, then removes it', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ apiProviders: [CLOUD, LOCAL], apiClipboard: '' });
    renderSection(bridge);
    await screen.findByText('OpenAI API');
    expect(row('openai').getByText('No key yet')).toBeInTheDocument();

    await user.click(row('openai').getByRole('button', { name: 'Paste key' }));
    expect(await row('openai').findByRole('alert')).toHaveTextContent('Nothing is copied');

    const bridge2 = createMockBridge({ apiProviders: [CLOUD], apiClipboard: FAKE_KEY });
    document.body.innerHTML = '';
    renderSection(bridge2);
    await screen.findByText('OpenAI API');
    await user.click(row('openai').getByRole('button', { name: 'Paste key' }));
    expect(await row('openai').findByText('Key saved')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FAKE_KEY);
    expect(bridge2.apiProvidersView()[0]?.hasKey).toBe(true);

    await user.click(row('openai').getByRole('button', { name: 'Remove key' }));
    expect(await row('openai').findByText('No key yet')).toBeInTheDocument();
  });

  it('offers no key on a model server on this PC, saves a model and shows a check', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ apiProviders: [LOCAL], apiHealth: 'not_running' });
    renderSection(bridge);
    await screen.findByText('Ollama');
    expect(row('ollama').getByText('Runs on this PC, no key needed')).toBeInTheDocument();
    expect(row('ollama').queryByRole('button', { name: 'Paste key' })).toBeNull();

    const input = row('ollama').getByRole('textbox', { name: 'Model bots use here' });
    expect(input).toHaveValue('qwen3:8b');
    await user.clear(input);
    await user.type(input, '-bad');
    expect(row('ollama').getByRole('alert')).toHaveTextContent('A model id has');
    expect(row('ollama').getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'library/llama3.2:3b');
    await user.click(row('ollama').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.apiProvidersView()[0]?.model).toBe('library/llama3.2:3b'));

    await user.click(row('ollama').getByRole('button', { name: 'Check' }));
    expect(await row('ollama').findByText(/Nothing answered on this PC/)).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    renderSection(createMockBridge({ apiProviders: [CLOUD] }), 'ar');
    expect(await screen.findByText('واجهات النماذج')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ألصق المفتاح' })).toBeInTheDocument();
  });
});
