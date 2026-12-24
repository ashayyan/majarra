import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import type { FileViewRequest } from '../src/fileview/api';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { FilesTab } from '../src/sheets/FilesTab';
import { useShellLayout } from '../src/shell/useShellLayout';
import { WorkPanel } from '../src/shell/WorkPanel';
import { createWorkPanelStore, WorkPanelContext } from '../src/shell/workPanelStore';
import { fakeWindow } from './helpers';

// The Files tab beside a chat: the file that is open, else what is in the chat's own folder.

const CHAT = SAMPLE_THREADS[0]?.id ?? '';
const win = fakeWindow(1440);
afterEach(() => win.restore());

function setup() {
  const mock = createMockBridge();
  const held: { name: string; folder: boolean; bytes: number; at: string; opens: boolean }[] = [];
  const bridge = {
    ...mock,
    invoke: ((channel: never, payload: { root?: string }) =>
      channel === 'folder.list' && payload.root === `chat:${CHAT}` ? Promise.resolve({ ok: true, data: { ok: true, entries: [...held], more: false } }) : mock.invoke(channel, payload as never)) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const store = createWorkPanelStore();
  store.show(CHAT, 'files');
  const context = { store, chat: CHAT, covered: false };
  function Stage() {
    const [request, setRequest] = useState<FileViewRequest | null>(null);
    return (
      <WorkPanelContext value={context}>
        <FilesTab bridge={bridge} threadId={CHAT} request={request} onOpen={setRequest} onClose={() => setRequest(null)} />
        <WorkPanel layout={useShellLayout()} />
      </WorkPanelContext>
    );
  }
  render(<Stage />);
  return { held, mock, user: userEvent.setup() };
}

describe('the Files tab', () => {
  it("shows the chat's own folder once there is something in it, and a file from it over that", async () => {
    const { held, mock, user } = setup();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(screen.queryByRole('tree')).toBeNull();
    held.push({ name: 'Budget.xlsx', folder: false, bytes: 18_000, at: '2026-12-23T10:00:00.000Z', opens: true });
    // The library says so when a bot made it.
    await act(async () => void (await mock.invoke('sheets.create', { threadId: CHAT, name: 'Budget' })));
    await user.click(await screen.findByRole('treeitem', { name: /^Budget\.xlsx/ }));
    const panel = screen.getByRole('complementary', { name: en.workPanel });
    expect(await within(panel).findByRole('grid')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: en.memoryClose }));
    await waitFor(() => expect(within(panel).getByRole('treeitem', { name: /^Budget\.xlsx/ })).toBeInTheDocument());
  });
});
