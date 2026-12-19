import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { FileViewer } from '../src/fileview/FileViewer';
import { createMockBridge } from '../src/mockBridge';
import type { MajarraBridge } from '../src/bridge';
import ar from '../src/i18n/ar.json';

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');

function open(options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge(options);
  const calls: { channel: string; payload: unknown }[] = [];
  const bridge = {
    ...mock,
    invoke: (async (channel: string, payload: unknown) => {
      calls.push({ channel, payload });
      return mock.invoke(channel as never, payload as never);
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const onClose = vi.fn();
  render(
    <I18nProvider locale="ar">
      <FileViewer bridge={bridge} request={{ attachmentId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }} onClose={onClose} />
    </I18nProvider>,
  );
  return { calls, onClose, user: userEvent.setup() };
}

describe('the file viewer', () => {
  it('edits a CSV as a grid and saves it back only after a yes', async () => {
    const { calls, user } = open();
    const cell = await screen.findByRole('textbox', { name: fill(ar.fileViewCell, { row: '2', column: '1' }) });
    expect(cell).toHaveValue('Riyadh');
    await user.clear(cell);
    await user.type(cell, 'الرياض');
    await user.click(screen.getByRole('button', { name: ar.fileViewAddRow }));
    await user.click(screen.getByRole('button', { name: ar.fileViewSave }));
    expect(calls.some((c) => c.channel === 'fileView.save')).toBe(false);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(fill(ar.fileViewConfirmSave, { name: 'cities.csv' }));
    await user.click(screen.getByRole('button', { name: ar.fileViewReplace }));
    await waitFor(() => expect(calls.find((c) => c.channel === 'fileView.save')).toBeDefined());
    const saved = calls.find((c) => c.channel === 'fileView.save')?.payload as { text: string };
    expect(saved.text).toBe('city,people\nالرياض,7700000\n,\nJeddah,3700000\n');
    expect(await screen.findByRole('status')).toHaveTextContent(fill(ar.fileViewSaved, { name: 'cities.csv' }));
  });

  it('sorts a column with the header kept first, and asks before closing with changes', async () => {
    const { user, onClose } = open();
    const second = await screen.findByRole('textbox', { name: fill(ar.fileViewCell, { row: '2', column: '2' }) });
    await user.click(second);
    await user.click(screen.getByRole('button', { name: ar.fileViewSortAsc }));
    expect(screen.getByRole('textbox', { name: fill(ar.fileViewCell, { row: '2', column: '1' }) })).toHaveValue('Jeddah');
    expect(screen.getByRole('textbox', { name: fill(ar.fileViewHeaderCell, { row: '1', column: '1' }) })).toHaveValue('city');
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(ar.fileViewConfirmClose);
    await user.click(screen.getByRole('button', { name: ar.fileViewDiscard }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says why a file did not open', async () => {
    open({ fileView: () => ({ ok: false, problem: 'outside' }) });
    expect(await screen.findByRole('alert')).toHaveTextContent(ar.fileViewOutside);
  });

  it('shows a PDF in Chromium’s own viewer, with its words a press away, and no Save', async () => {
    const { user } = open({
      fileView: () => ({
        ok: true,
        file: { token: '3f2504e0-4f89-41d3-9a0c-0305e82c3302', name: 'r.pdf', format: 'pdf', bytes: 10, text: 'Hello PDF', frameUrl: 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3303.pdf', canSave: false, savesAs: false },
      }),
    });
    const frame = await screen.findByTitle('r.pdf');
    expect(frame).toHaveAttribute('src', 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3303.pdf');
    expect(screen.queryByRole('button', { name: ar.fileViewSave })).toBeNull();
    await user.click(screen.getByRole('button', { name: ar.fileViewPdfText }));
    expect(screen.getByText('Hello PDF')).toBeInTheDocument();
  });
});
