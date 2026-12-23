import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CodePanel, useWorktree } from '../src/code/CodePanel';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

/**
 * P7-B4 / P7-F1: push the chat's branch and open a pull request from the Changes view. Each goes
 * through the approval card for that one step (repo, branch and remote shown; no Always allow),
 * and a missing GitHub connection is said plainly with a way to connect.
 */

const THREAD = SAMPLE_THREADS[0]?.id as string;
const CONNECTED = { clientId: 'Ov23li1234567890abcd', status: 'connected' as const, code: null, problem: null };

function Harness({ bridge, onOpenConnections }: { bridge: MajarraBridge; onOpenConnections: () => void }) {
  const code = useWorktree(bridge, THREAD, false);
  const [open, setOpen] = useState(true);
  return open ? (
    <CodePanel
      bridge={bridge}
      threadId={THREAD}
      worktree={code.worktree}
      onWorktree={code.setWorktree}
      onClose={() => setOpen(false)}
      onOpenConnections={onOpenConnections}
    />
  ) : null;
}

type Calls = [string, unknown][];
const invoked = (calls: Calls, channel: string) => calls.filter((c) => c[0] === channel);

async function committedCopy(connected = true) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, ...(connected && { githubClient: CONNECTED }) });
  const spy: Calls = [];
  const bridge: MajarraBridge = {
    ...mock,
    invoke: (channel, payload) => {
      spy.push([channel, payload]);
      return mock.invoke(channel, payload);
    },
  };
  const user = userEvent.setup();
  const onOpenConnections = vi.fn();
  render(
    <Harness bridge={bridge} onOpenConnections={onOpenConnections} />,
  );
  await user.click(await screen.findByRole('button', { name: en.codeStartPick }));
  await screen.findByText('src/greet.ts');
  await user.type(screen.getByLabelText(en.codeCommitLabel), 'Greet by name');
  await user.click(screen.getByRole('button', { name: en.codeCommit }));
  await screen.findByText(en.codeCommitted.replace('{branch}', `majarra/${THREAD.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8)}`));
  // Send to GitHub is folded until opened.
  const fold = screen.getByText(en.codeShareHeading).closest('details') as HTMLDetailsElement;
  expect(fold).not.toHaveAttribute('open');
  await user.click(screen.getByText(en.codeShareHeading));
  expect(fold).toHaveAttribute('open');
  return { spy, user, onOpenConnections };
}

describe('push and pull request from the changes (P7-B4)', () => {
  it('push waits for a yes on the card that shows repo, branch and remote', async () => {
    const { spy, user } = await committedCopy();
    await user.click(screen.getByRole('button', { name: en.codePush }));
    const card = await screen.findByRole('region', { name: en.codePushCardTitle });
    expect(within(card).getByText('majarra-sample/majarra')).toBeTruthy();
    expect(within(card).getByText('https://github.com/majarra-sample/majarra')).toBeTruthy();
    expect(within(card).getAllByText(/majarra\//).length).toBeGreaterThan(0);
    expect(within(card).getAllByText(/git push/).length).toBeGreaterThan(0);
    // One step, one yes: no standing yes on this card.
    expect(within(card).queryByRole('button', { name: en.approvalAlwaysAllow })).toBeNull();
    // Asking sent nothing.
    expect(invoked(spy, 'worktree.decide')).toHaveLength(0);

    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    await screen.findByText(en.codeShareDenied);
    expect(invoked(spy, 'worktree.decide')[0]?.[1]).toMatchObject({ decision: 'deny' });

    await user.click(screen.getByRole('button', { name: en.codePush }));
    const again = await screen.findByRole('region', { name: en.codePushCardTitle });
    await user.click(within(again).getByRole('button', { name: en.approvalApprove }));
    await screen.findByText(new RegExp(en.codePushed.split('{')[0] as string));
    expect(invoked(spy, 'worktree.decide')[1]?.[1]).toMatchObject({ decision: 'approve' });
    expect(screen.queryByRole('region', { name: en.codePushCardTitle })).toBeNull();
  });

  it('opens a pull request with the person’s title, after its own yes, and can show it on GitHub', async () => {
    const { spy, user } = await committedCopy();
    // Before a push, GitHub has nothing to open a pull request from.
    await user.click(screen.getByRole('button', { name: en.codePrStart }));
    await user.type(screen.getByLabelText(en.codePrTitle), 'Greet by name');
    await user.type(screen.getByLabelText(en.codePrBody), 'Asked in the chat.');
    await user.click(screen.getByRole('button', { name: en.codePrAsk }));
    await screen.findByText(en.codeErrNotPushed);

    await user.click(screen.getByRole('button', { name: en.codePush }));
    await user.click(within(await screen.findByRole('region', { name: en.codePushCardTitle })).getByRole('button', { name: en.approvalApprove }));
    await screen.findByText(new RegExp(en.codePushed.split('{')[0] as string));

    await user.click(screen.getByRole('button', { name: en.codePrAsk }));
    const card = await screen.findByRole('region', { name: en.codePrCardTitle });
    expect(within(card).getByText(/Greet by name/)).toBeTruthy();
    expect(within(card).getByText('main')).toBeTruthy();
    expect(invoked(spy, 'worktree.ask').at(-1)?.[1]).toMatchObject({ action: 'pr', title: 'Greet by name', body: 'Asked in the chat.' });
    await user.click(within(card).getByRole('button', { name: en.approvalApprove }));
    await screen.findByText(en.codePrOpened.replace('{number}', '1'));
    await user.click(screen.getByRole('button', { name: en.codePrView }));
    expect(invoked(spy, 'worktree.openPr')).toEqual([['worktree.openPr', { threadId: THREAD }]]);
  });

  it('says plainly when GitHub is not connected and offers to connect', async () => {
    const { user, onOpenConnections } = await committedCopy(false);
    await user.click(screen.getByRole('button', { name: en.codePush }));
    await screen.findByText(en.codeErrNoGithub);
    expect(screen.queryByRole('region', { name: en.codePushCardTitle })).toBeNull();
    await user.click(screen.getByRole('button', { name: en.codeConnectGithub }));
    expect(onOpenConnections).toHaveBeenCalledTimes(1);
  });
});
