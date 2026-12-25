/** What God mode did: live while it runs, the same afterwards, with the copies that can be put back. */
import { describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, GodModeSession, MajarraBridge } from '../src/bridge';
import { GodReport } from '../src/godmode/GodReport';
import { PastSessionsSection } from '../src/godmode/PastSessionsSection';
import { useGodReport } from '../src/godmode/useGodReport';
import { useParked } from '../src/godmode/useParked';
import en from '../src/i18n/en.json';
import { SAMPLE_GOD_PAST, SAMPLE_GOD_REPORT } from '../src/mock/god';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

const LIVE = SAMPLE_GOD_REPORT.session.id;
const PAST = SAMPLE_GOD_PAST.session.id;
const THREAD = SAMPLE_GOD_REPORT.session.scope.threadId;

/** The mock, with some channels answered by the test. */
function bridgeWith(answers: Partial<Record<BridgeChannel, unknown>> = {}, options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn(async (channel: BridgeChannel, payload: unknown) => (channel in answers ? { ok: true, data: answers[channel] } : mock.invoke(channel, payload as never)));
  return { bridge: { ...mock, invoke } as unknown as MajarraBridge, invoke };
}
const part = (name: string) => screen.queryByRole('region', { name });

describe('the report', () => {
  it('says where it stands, what is done with its proof, and what it chose', async () => {
    render(<GodReport bridge={bridgeWith().bridge} sessionId={LIVE} />);
    const done = await screen.findByRole('region', { name: en.godPartDone });
    expect(within(done).getAllByRole('listitem')).toHaveLength(2);
    expect(done).toHaveTextContent('site/index.html is there');
    expect(part(en.godPartChose)).toHaveTextContent('Your notes name three');
    const report = screen.getByRole('region', { name: en.godReportLive });
    expect(report).toHaveTextContent(en.godReportOn.split('{place}')[0] ?? '');
    expect(within(report).getAllByRole('definition').map((d) => d.textContent)).toEqual(['2', '2', '1', '$12']);
  });

  it('an empty report section is not drawn', async () => {
    render(<GodReport bridge={bridgeWith().bridge} sessionId={LIVE} />);
    await screen.findByRole('region', { name: en.godPartDone });
    // Nothing was bought, sent or left, and it has not ended.
    for (const name of [en.godPartBought, en.godPartSent, en.godPartLeft, en.godPartKeeps, en.godPartChanged, en.godPartSentBack]) expect(part(name)).toBeNull();
  });

  it('one that ended says how, what it left, what keeps running and what was refused, in words', async () => {
    render(<GodReport bridge={bridgeWith().bridge} sessionId={PAST} />);
    const left = await screen.findByRole('region', { name: en.godPartLeft });
    expect(left).toHaveTextContent('Send the summary to the accountant');
    expect(screen.getByRole('region', { name: en.godReportTitle })).toHaveTextContent(en.godEndWindow);
    expect(part(en.godPartKeeps)).toHaveTextContent('A nightly backup');
    expect(part(en.godPartRefused)).toHaveTextContent(en.godWhySecurity);
    expect(part(en.godPartRefused)).not.toHaveTextContent('security_off');
  });

  it('Put back asks once and says how many files', async () => {
    const { bridge, invoke } = bridgeWith();
    const user = userEvent.setup();
    render(<GodReport bridge={bridge} sessionId={LIVE} />);
    const copies = await screen.findByRole('region', { name: en.godPartCopies });
    await user.click(within(copies).getByRole('button', { name: /^Put back/ }));
    expect(invoke).not.toHaveBeenCalledWith('godMode.restore', expect.anything());
    expect(within(copies).getByRole('button', { name: en.godBackYes })).toHaveFocus();
    // Esc goes back to where it was.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(within(copies).getByRole('button', { name: /^Put back/ })).toHaveFocus());
    await user.keyboard('{Enter}');
    await user.click(within(copies).getByRole('button', { name: en.godBackYes }));
    expect(await within(copies).findByRole('status')).toHaveTextContent(en.godBackMany.replace('{n}', '3'));
    expect(copies).toHaveTextContent('site/notes.md');
    expect(invoke.mock.calls.filter(([channel]) => channel === 'godMode.restore')).toHaveLength(1);
  });

  it('never calls it put back when files are still not as they were', async () => {
    const { bridge } = bridgeWith({ 'godMode.restore': { putBack: 2, keptNewer: [], notPutBack: ['/etc/nginx/nginx.conf'] } });
    const user = userEvent.setup();
    render(<GodReport bridge={bridge} sessionId={LIVE} />);
    const copies = await screen.findByRole('region', { name: en.godPartCopies });
    await user.click(within(copies).getByRole('button', { name: /^Put back/ }));
    await user.click(within(copies).getByRole('button', { name: en.godBackYes }));
    const said = await within(copies).findByRole('status');
    expect(said).toHaveTextContent('Files put back: 2. Not put back: 1.');
    expect(said).toHaveTextContent('/etc/nginx/nginx.conf');
    expect(said).not.toHaveTextContent(en.godBackMany.replace('{n}', '2'));
  });

  it('a long part shows five lines and opens on request', async () => {
    const entries = Array.from({ length: 9 }, (_, i) => ({ ...SAMPLE_GOD_REPORT.entries[1], id: `6d0de000-0000-4000-8000-00000000090${String(i)}`, itemPosition: null, kind: 'sent', text: `Mail ${String(i)}` }));
    const { bridge } = bridgeWith({ 'godMode.report': { ...SAMPLE_GOD_REPORT, entries } });
    render(<GodReport bridge={bridge} sessionId={LIVE} />);
    const sent = await screen.findByRole('region', { name: en.godPartSent });
    expect(within(sent).getAllByRole('listitem')).toHaveLength(5);
    await userEvent.setup().click(within(sent).getByRole('button', { name: 'Show all 9' }));
    expect(within(sent).getAllByRole('listitem')).toHaveLength(9);
  });

  it('one that could not be loaded can be tried again', async () => {
    const { bridge } = bridgeWith({}, { fail: { 'godMode.report': 'INTERNAL' } });
    render(<GodReport bridge={bridge} sessionId={LIVE} />);
    expect(await screen.findByText(en.godReportFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.retry })).toBeInTheDocument();
  });
});

describe('past sessions in Settings', () => {
  it('lists them with how they ended and opens a report in place', async () => {
    render(<PastSessionsSection bridge={bridgeWith().bridge} />);
    const row = await screen.findByRole('button', { name: /Sort the invoices/ });
    expect(row).toHaveTextContent(en.godEndWindow);
    expect(row).toHaveTextContent(en.godWaitsOne);
    await userEvent.setup().click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('region', { name: en.godPartLeft })).toBeInTheDocument();
  });

  it('says what will be here while there are none, and is not drawn where main has no such list', async () => {
    const { unmount } = render(<PastSessionsSection bridge={bridgeWith({ 'godMode.history': { sessions: [] } }).bridge} />);
    expect(await screen.findByText(en.godPastEmpty)).toBeInTheDocument();
    unmount();
    const { container } = render(<PastSessionsSection bridge={bridgeWith({}, { fail: { 'godMode.history': 'NOT_IMPLEMENTED' } }).bridge} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe('where the report shows', () => {
  const session = { ...SAMPLE_GOD_REPORT.session, endsAt: new Date(Date.now() + 3_600_000).toISOString() } as GodModeSession;

  it('the chat of a session that is on has its report, and keeps it when it ends', async () => {
    const { bridge } = bridgeWith({}, { godSessions: [session] });
    const { result, rerender } = renderHook(({ thread }) => useGodReport(bridge, thread), { initialProps: { thread: THREAD as string | null } });
    await waitFor(() => expect(result.current).toBe(LIVE));
    await bridge.invoke('godMode.stop', {});
    rerender({ thread: THREAD });
    expect(result.current).toBe(LIVE);
    rerender({ thread: 'another-chat' });
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('a chat with parked steps is one row in Needs you', async () => {
    const { bridge } = bridgeWith({}, { godSessions: [session] });
    const threads = [{ id: THREAD, title: 'Site', botId: 'b1', updatedAt: '2026-12-24T08:00:00.000Z' }] as never;
    const { result } = renderHook(() => useParked(bridge, threads));
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0]).toMatchObject({ threadId: THREAD, botId: 'b1', line: 'Sign in to the hosting account' });
  });
});
