import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { AccountsSection } from '../src/accounts/AccountsSection';
import { checkDevin, getDevin, pasteDevinToken } from '../src/connections/devin';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// Devin as a bot engine (owner, 2026-12-17). Built at run time so secret scanners see no token in the source.
const FAKE_TOKEN = ['cog', 'x'.repeat(30)].join('_');

/** Devin signs in where every other plan does: its row among the subscriptions in Settings, under Accounts. */
async function renderRow(bridge: MajarraBridge) {
  render(<AccountsSection bridge={bridge} />);
  await screen.findByRole('button', { name: `${en.devinPasteToken}, Devin` });
  const row = document.querySelector<HTMLElement>('[data-subscription="devin"]');
  if (!row) throw new Error('no Devin row');
  return within(row);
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

describe('Devin among the subscriptions', () => {
  it('says how to make a token and that none is here yet', async () => {
    const row = await renderRow(createMockBridge({}));
    expect(row.getByText(en.subsDevinHow)).toBeInTheDocument();
    expect(row.getByText(en.subsNotAdded)).toBeInTheDocument();
  });

  it('says why nothing was pasted, and never shows a token that was', async () => {
    const user = userEvent.setup();
    const paste = async (clipboard: string) => {
      cleanup();
      const row = await renderRow(createMockBridge({ devinClipboard: clipboard, devinHealth: 'ready' }));
      await user.click(row.getByRole('button', { name: `${en.devinPasteToken}, Devin` }));
      return row;
    };
    await paste('');
    expect(await screen.findByText(en.devinErrClipboardEmpty)).toBeInTheDocument();
    await paste('not a token at all');
    expect(await screen.findByText(en.devinErrKeyShape)).toBeInTheDocument();
    const row = await paste(FAKE_TOKEN);
    expect(await screen.findByText(en.devinTokenSaved)).toBeInTheDocument();
    expect(row.getByText(en.subsDevinCost)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FAKE_TOKEN);
  });
});
