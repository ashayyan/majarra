import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileViewer } from '../src/fileview/FileViewer';
import { createMockBridge } from '../src/mockBridge';
import type { MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';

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
    <FileViewer bridge={bridge} request={{ attachmentId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }} onClose={onClose} />,
  );
  return { calls, onClose, user: userEvent.setup() };
}

describe('the file viewer', () => {
  it('edits a CSV as a grid and saves it back only after a yes', async () => {
    const { calls, user } = open();
    const cell = await screen.findByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '1' }) });
    expect(cell).toHaveValue('Riyadh');
    await user.clear(cell);
    await user.type(cell, 'Riyadh');
    await user.click(screen.getByRole('button', { name: en.fileViewAddRow }));
    // Which row and column the tools work on is said as it changes, not only shown.
    expect(screen.getByText(fill(en.fileViewAtRow, { row: '3' }))).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText(fill(en.fileViewAtColumn, { column: '1' }))).toHaveAttribute('aria-live', 'polite');
    await user.click(screen.getByRole('button', { name: en.fileViewSave }));
    expect(calls.some((c) => c.channel === 'fileView.save')).toBe(false);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(fill(en.fileViewConfirmSave, { name: 'cities.csv' }));
    await user.click(screen.getByRole('button', { name: en.fileViewReplace }));
    await waitFor(() => expect(calls.find((c) => c.channel === 'fileView.save')).toBeDefined());
    const saved = calls.find((c) => c.channel === 'fileView.save')?.payload as { text: string };
    expect(saved.text).toBe('city,people\nRiyadh,7700000\n,\nJeddah,3700000\n');
    expect(await screen.findByRole('status')).toHaveTextContent(fill(en.fileViewSaved, { name: 'cities.csv' }));
  });

  it('sorts a column with the header kept first, and asks before closing with changes', async () => {
    const { user, onClose } = open();
    const second = await screen.findByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '2' }) });
    await user.click(second);
    await user.click(screen.getByRole('button', { name: en.fileViewSortAsc }));
    expect(screen.getByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '1' }) })).toHaveValue('Jeddah');
    expect(screen.getByRole('textbox', { name: fill(en.fileViewHeaderCell, { row: '1', column: '1' }) })).toHaveValue('city');
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(en.fileViewConfirmClose);
    await user.click(screen.getByRole('button', { name: en.fileViewDiscard }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says why a file did not open', async () => {
    open({ fileView: () => ({ ok: false, problem: 'outside' }) });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.fileViewOutside);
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
    expect(screen.queryByRole('button', { name: en.fileViewSave })).toBeNull();
    await user.click(screen.getByRole('button', { name: en.fileViewPdfText }));
    expect(screen.getByText('Hello PDF')).toBeInTheDocument();
  });
});

describe('the file viewer as a tool', () => {
  it('says which row and column its tools work on', async () => {
    const { user } = open();
    const cell = await screen.findByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '2' }) });
    await user.click(cell);
    const tools = screen.getByRole('group', { name: en.fileViewGridTools });
    expect(tools).toHaveTextContent(fill(en.fileViewAtRow, { row: '2' }));
    expect(tools).toHaveTextContent(fill(en.fileViewAtColumn, { column: '2' }));
    // Numbers line up at their end; names do not.
    expect(cell.closest('td')).toHaveAttribute('data-number');
    expect(screen.getByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '1' }) }).closest('td')).not.toHaveAttribute('data-number');
  });

  it('has one filled button at a time, and says what is unsaved without a middle dot', async () => {
    const { user } = open();
    await user.type(await screen.findByRole('textbox', { name: fill(en.fileViewCell, { row: '2', column: '1' }) }), 'x');
    expect(document.querySelector('.fv-meta')?.textContent).toMatch(new RegExp(`^${en.fileViewFormatCsv}, .+, ${en.fileViewUnsaved}$`));
    const filled = () => [...document.querySelectorAll('.btn-primary, .btn-bad-fill')].map((b) => b.textContent);
    expect(filled()).toEqual([en.fileViewSave]);
    await user.keyboard('{Control>}s{/Control}');
    expect(filled()).toEqual([en.fileViewReplace]);
    await user.click(screen.getByRole('button', { name: en.fileViewKeepEditing }));
    await user.click(screen.getByRole('button', { name: en.fileViewClose }));
    expect(filled()).toEqual([en.fileViewDiscard]);
  });
});
