import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { DevinSection } from '../src/settings/DevinSection';
import { checkDevin, getDevin, pasteDevinToken } from '../src/connections/devin';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// Devin as a bot engine (owner, 2026-12-17). Built at run time so secret scanners see no token in the source.
const FAKE_TOKEN = ['cog', 'x'.repeat(30)].join('_');

function renderSection(bridge: MajarraBridge) {
  render(
    <main>
        <DevinSection bridge={bridge} />
      </main>,
  );
}

describe('Devin reader', () => {
  it('asks main to paste with no payload, reads answers field by field, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { hasKey: true } }));
    expect(await pasteDevinToken({ invoke } as unknown as MajarraBridge)).toEqual({ ok: true, value: { hasKey: true } });
    expect(invoke).toHaveBeenLastCalledWith('devin.pasteKey', {});
    const leaky = { invoke: vi.fn(async () => ({ ok: true, data: { hasKey: true, key: FAKE_TOKEN } })) } as unknown as MajarraBridge;
    expect(await getDevin(leaky)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const checked = { invoke: vi.fn(async () => ({ ok: true, data: { health: 'no_org' } })) } as unknown as MajarraBridge;
    expect(await checkDevin(checked)).toEqual({ ok: true, value: 'no_org' });
    const odd = { invoke: vi.fn(async () => ({ ok: true, data: { health: 'great' } })) } as unknown as MajarraBridge;
    expect(await checkDevin(odd)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getDevin(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('Devin section', () => {
  it('says where Devin runs and who bills it, pastes a token without showing it, checks it and removes it', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ devinClipboard: '' });
    renderSection(bridge);
    expect(await screen.findByRole('heading', { name: 'Devin' })).toBeInTheDocument();
    expect(screen.getByText(/Cognition's servers, not on this PC/)).toBeInTheDocument();
    expect(screen.getByText('No token yet')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Paste token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is copied');

    const filled = createMockBridge({ devinClipboard: 'not a token at all' });
    cleanup();
    renderSection(filled);
    await user.click(await screen.findByRole('button', { name: 'Paste token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('starts with cog_');

    const good = createMockBridge({ devinClipboard: FAKE_TOKEN, devinHealth: 'ready' });
    cleanup();
    renderSection(good);
    await user.click(await screen.findByRole('button', { name: 'Paste token' }));
    expect(await screen.findByText('Token saved. The clipboard is cleared.')).toBeInTheDocument();
    expect(screen.getByText('Token saved')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FAKE_TOKEN);
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Ready: Devin answered and your token works.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove token' }));
    expect(await screen.findByText('Token removed.')).toBeInTheDocument();
    expect(screen.getByText('No token yet')).toBeInTheDocument();
  });

  it('offers to paste a token and says where Devin runs', async () => {
    renderSection(createMockBridge({}));
    expect(await screen.findByRole('button', { name: en.devinPasteToken })).toBeInTheDocument();
    expect(screen.getByText(/Cognition's servers/)).toBeInTheDocument();
  });
});
