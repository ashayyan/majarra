import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import en from '../src/i18n/en.json';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';
import { SAMPLE_BOOK, SAMPLE_LIBRARY } from '../src/mock/sheets';
import { SheetTile } from '../src/sheets/SheetTile';

const ID = SAMPLE_LIBRARY[0]?.id ?? '';

function setup(range?: string) {
  const mock = createMockBridge();
  const sent: string[] = [];
  let down = false;
  const bridge = {
    ...mock,
    invoke: ((channel: never, payload: never) => {
      sent.push(channel);
      return down ? Promise.resolve({ ok: false, error: { code: 'NOT_FOUND', message: '' } }) : mock.invoke(channel, payload);
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const view = render(<SheetTile bridge={bridge} libraryId={ID} range={range} />);
  return { ...view, mock, sent, fail: (now: boolean) => (down = now) };
}

describe('a sheet in a small place', () => {
  it('shows the values, follows a change as it lands, and lets go of the book', async () => {
    const { mock, sent, unmount } = setup();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['A', 'B', 'C']);
    expect(within(table).getByRole('row', { name: /^2/ })).toHaveTextContent('Rent4,0004,000');
    await act(async () => void (await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: SAMPLE_BOOK.rev, ops: [{ op: 'set', sheet: 'December', cells: [{ at: 'A2', v: 'Shop rent' }] }] })));
    await waitFor(() => expect(within(table).getByRole('row', { name: /^2/ })).toHaveTextContent('Shop rent'));
    unmount();
    expect(sent.filter((c) => c === 'sheets.close')).toHaveLength(1);
  });

  it('keeps to the range it was given', async () => {
    setup('B2:C3');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual(['BC', '24,0004,000', '3600745']);
  });

  it('says why it cannot be shown, and reads again on request', async () => {
    const mock = createMockBridge();
    let ok = false;
    const bridge = { ...mock, invoke: ((channel: never, payload: never) => (ok ? mock.invoke(channel, payload) : Promise.resolve({ ok: true, data: { ok: false, problem: 'gone' } }))) as MajarraBridge['invoke'] } as MajarraBridge;
    render(<SheetTile bridge={bridge} libraryId={ID} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.fileViewGone);
    ok = true;
    await userEvent.setup().click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});
