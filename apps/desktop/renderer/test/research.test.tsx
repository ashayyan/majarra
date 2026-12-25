import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import type { ChatMessage, ToolEntry } from '../src/chat/chatState';
import type { PlusContext } from '../src/chat/PlusMenu';
import en from '../src/i18n/en.json';
import { dayAndClock } from '../src/i18n/clock';
import { Message } from '../src/messages/Message';
import { MessageToolsContext } from '../src/messages/messageTools';
import { createMockBridge } from '../src/mockBridge';
import { citedIn } from '../src/research/cited';
import { PictureResult } from '../src/research/PictureResult';
import { researchPlus } from '../src/research/plus';
import { ResearchChip } from '../src/research/ResearchChip';
import { SourceList } from '../src/research/SourceList';
import { SourceMark } from '../src/research/SourceMark';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const READ_AT = '2026-12-24T09:00:00.000Z';
const page = (n: number, over: object = {}) => ({ n, url: `https://site${String(n)}.example/a`, title: `Page ${String(n)}`, site: `site${String(n)}.example`, readAt: READ_AT, ...over });

type Answers = Partial<Record<BridgeChannel, (payload: Record<string, unknown>) => unknown>>;
/** A bridge that answers only what the test says, keeps what was asked and can end a run. */
function bridgeWith(answers: Answers) {
  const asked: [string, unknown][] = [];
  const runs = new Set<(payload: unknown) => void>();
  const files = new Set<(payload: unknown) => void>();
  const listen = (to: typeof runs) => (tell: (payload: unknown) => void) => {
    to.add(tell);
    return () => void to.delete(tell);
  };
  const bridge = {
    channels: Object.keys(answers),
    onRunEvent: listen(runs),
    onFilesChanged: listen(files),
    invoke: async (channel: BridgeChannel, payload: Record<string, unknown>) => {
      asked.push([channel, payload]);
      const say = answers[channel];
      return say ? { ok: true, data: say(payload) } : { ok: false, error: { code: 'INTERNAL', message: '' } };
    },
  } as unknown as MajarraBridge;
  return {
    bridge,
    count: (channel: BridgeChannel) => asked.filter(([c]) => c === channel).length,
    endRun: (threadId = THREAD) => act(async () => runs.forEach((tell) => tell({ threadId, event: { type: 'result', status: 'completed', runId: 'r', seq: 9 } }))),
    libraryChanged: () => act(async () => files.forEach((tell) => tell({ kind: 'library' }))),
  };
}
const withSources = (sources: () => unknown[]) => bridgeWith({ 'research.sources': () => ({ sources: sources() }) });

const reply = (text: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', role: 'assistant', text, ...over });
const tool = (name: string, input: unknown = {}, over: Partial<ToolEntry> = {}): ToolEntry => ({ toolCallId: `t-${name}-${JSON.stringify(input)}`, name, input, state: 'done', ...over });

function Reply({ bridge, message }: { bridge: MajarraBridge; message: ChatMessage }) {
  return (
    <MessageToolsContext value={{ cite: (numbers, written) => <SourceMark bridge={bridge} threadId={THREAD} numbers={numbers} written={written} /> }}>
      <Message role="assistant" text={message.text} />
      <SourceList bridge={bridge} threadId={THREAD} message={message} />
    </MessageToolsContext>
  );
}

afterEach(() => vi.useRealTimers());

describe('the pages a reply names', () => {
  it('are read from its words, once each, and never from its code', () => {
    expect(citedIn('Up [2], and [1, 4] and again [2].\n\n- **In bold [3]**\n\n| a |\n|---|\n| [5] |')).toEqual([1, 2, 3, 4, 5]);
    expect(citedIn('`list[1]`\n\n```\na[2]\n```\n\n[3](https://example.com) and [0]')).toEqual([]);
  });

  it("a reply's [n] links to its source, outside the app", async () => {
    const { bridge } = withSources(() => [page(1), page(2)]);
    render(<Reply bridge={bridge} message={reply('Boxes got dearer [2].')} />);
    const mark = await within(screen.getByRole('article')).findByRole('link', { name: 'Source 2: Page 2' });
    expect(mark).toHaveTextContent('2');
    expect(mark).toHaveAttribute('href', 'https://site2.example/a');
    expect(mark).toHaveAttribute('target', '_blank');
    expect(mark.getAttribute('rel')).toContain('noopener');
  });

  it('several in one bracket are a link each, and only a bracket in a chat that read no page', async () => {
    const { bridge } = withSources(() => [page(1), page(4)]);
    const { unmount } = render(<Reply bridge={bridge} message={reply('Up again [1, 4].')} />);
    const text = within(screen.getByRole('article'));
    expect(await text.findByRole('link', { name: 'Source 1: Page 1' })).toBeInTheDocument();
    expect(text.getByRole('link', { name: 'Source 4: Page 4' })).toBeInTheDocument();
    unmount();
    render(<Reply bridge={withSources(() => []).bridge} message={reply('The cell [1, 4].')} />);
    expect(screen.getByRole('article')).toHaveTextContent('The cell [1, 4].');
  });

  it('says what a page is when the mark has the focus, and Escape puts that away and does nothing else', async () => {
    const { bridge } = withSources(() => [page(1)]);
    const behind = vi.fn();
    render(<div onKeyDown={behind}><Reply bridge={bridge} message={reply('So [1].')} /></div>);
    await within(screen.getByRole('article')).findByRole('link');
    await userEvent.tab();
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Page 1');
    expect(tip).toHaveTextContent('site1.example');
    expect(tip).toHaveTextContent(dayAndClock(READ_AT));
    behind.mockClear();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(behind).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(behind).toHaveBeenCalled();
  });

  it('the list under the reply shows title, site and time read of what it names', async () => {
    const { bridge } = withSources(() => [page(1), page(2), page(3)]);
    render(<Reply bridge={bridge} message={reply('One [3]. Two [1].')} />);
    const list = await screen.findByRole('list', { name: en.modelSourcesTitle });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByRole('link', { name: 'Page 1' })).toHaveAttribute('href', 'https://site1.example/a');
    expect(rows[0]).toHaveTextContent('site1.example');
    expect(rows[0]).toHaveTextContent(dayAndClock(READ_AT));
    expect(rows[1]).toHaveTextContent('Page 3');
  });

  it('a long list starts short, and the rest is one press away', async () => {
    const { bridge } = withSources(() => Array.from({ length: 7 }, (_, i) => page(i + 1)));
    render(<Reply bridge={bridge} message={reply('[1][2][3][4][5][6][7]')} />);
    const list = await screen.findByRole('list', { name: en.modelSourcesTitle });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(screen.getByRole('button', { name: '3 more' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(within(list).getByRole('link', { name: 'Page 5' })).toHaveFocus();
  });

  it('a number with no source is shown plainly as "No source for [7]"', async () => {
    const { bridge, count } = withSources(() => [page(1)]);
    render(<Reply bridge={bridge} message={reply('True [1]. Not so sure [7].')} />);
    expect(await screen.findByText('No source for [7]')).toBeInTheDocument();
    // Asked for once more before it was said, and not again and again.
    expect(count('research.sources')).toBe(2);
  });

  it('brackets in a chat that read no page stay as they were written', async () => {
    const { bridge } = withSources(() => []);
    render(<Reply bridge={bridge} message={reply('Take row [2].')} />);
    await act(async () => {});
    expect(screen.getByRole('article')).toHaveTextContent('Take row [2].');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('are read again when a run in this chat ends', async () => {
    const sources: unknown[] = [];
    const { bridge, count, endRun } = withSources(() => sources);
    render(<Reply bridge={bridge} message={reply('New [1].')} />);
    await waitFor(() => expect(count('research.sources')).toBeGreaterThan(0));
    sources.push(page(1));
    const before = count('research.sources');
    await endRun('3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e99');
    expect(count('research.sources')).toBe(before);
    await endRun();
    expect(await within(screen.getByRole('article')).findByRole('link', { name: 'Source 1: Page 1' })).toBeInTheDocument();
  });

  it('a title with markup is shown as text', async () => {
    const { bridge } = withSources(() => [page(1, { title: '<img src=x onerror=alert(1)> **Sale**' })]);
    const { container } = render(<Reply bridge={bridge} message={reply('See [1].')} />);
    expect(await screen.findByText('<img src=x onerror=alert(1)> **Sale**')).toBeInTheDocument();
    expect(container.querySelector('img, strong')).toBeNull();
  });

  it('an address that is no web page is never a link', async () => {
    const { bridge } = withSources(() => [page(1, { url: 'javascript:alert(1)' }), page(2)]);
    render(<Reply bridge={bridge} message={reply('Odd [1], fine [2].')} />);
    await screen.findByRole('link', { name: 'Page 2' });
    expect(screen.queryByRole('link', { name: /Page 1/ })).not.toBeInTheDocument();
  });

  it('a reply that read the web and names no page says so', async () => {
    const { bridge } = withSources(() => [page(1)]);
    const read = tool('mcp__majarra__web_research__read_pages');
    const view = render(<SourceList bridge={bridge} threadId={THREAD} message={reply('All true.', { tools: [read] })} />);
    expect(await screen.findByText(en.modelSourcesNone)).toBeInTheDocument();
    view.rerender(<SourceList bridge={bridge} threadId={THREAD} message={reply('All true.')} />);
    expect(screen.queryByText(en.modelSourcesNone)).not.toBeInTheDocument();
  });
});

describe('Research with sources, from the plus menu', () => {
  const plusFor = (bridge: MajarraBridge, setResearch = vi.fn()) => {
    const [entry] = researchPlus({ bridge, setResearch } as unknown as PlusContext);
    return { entry, setResearch };
  };

  it('is on for the next message once there is a key', async () => {
    const { bridge } = bridgeWith({ 'research.status': () => ({ key: true }) });
    const { entry, setResearch } = plusFor(bridge);
    expect(entry).toMatchObject({ label: en.modelResearchPlus, hint: en.modelResearchPlusHint, icon: 'research' });
    render(<ResearchChip on={false} onChange={setResearch} />);
    await act(async () => entry?.run());
    expect(setResearch).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('with no key it opens the setting, and a pasted key turns it on', async () => {
    let key = false;
    const { bridge } = bridgeWith({
      'research.status': () => ({ key }),
      'research.pasteKey': () => {
        key = true;
        return { ok: true };
      },
    });
    const { entry, setResearch } = plusFor(bridge);
    render(<><textarea className="chat-box" aria-label="box" /><ResearchChip on={false} onChange={setResearch} /></>);
    await act(async () => entry?.run());
    const dialog = screen.getByRole('dialog', { name: en.modelResearchAskTitle });
    expect(setResearch).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: en.modelResearchPaste }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(setResearch).toHaveBeenCalledWith(true);
  });

  it('can be put away again without a key', async () => {
    const { bridge } = bridgeWith({ 'research.status': () => ({ key: false }) });
    const { entry, setResearch } = plusFor(bridge);
    render(<ResearchChip on={false} onChange={setResearch} />);
    await act(async () => entry?.run());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(setResearch).not.toHaveBeenCalled();
  });

  it('is a chip that can be removed, and the words are ready to be typed on', async () => {
    const onChange = vi.fn();
    render(<form className="chat-composer"><textarea className="chat-box" aria-label="box" /><ResearchChip on onChange={onChange} /></form>);
    expect(screen.getByText(en.modelResearchChip)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: en.modelResearchOff }));
    expect(onChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('textbox', { name: 'box' })).toHaveFocus();
  });

  it('shows nothing while it is off', () => {
    const { container } = render(<ResearchChip on={false} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('a picture a reply made', () => {
  const FRAME = 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3303.png';
  const image = (id: string, name: string, over: object = {}) => ({ id, kind: 'image', title: name, name, source: 'file', boardId: null, botId: null, threadId: THREAD, bytes: 10, at: '2026-12-24T09:00:00.000Z', kept: false, missing: false, words: false, ...over });
  const shown = (name: string) => ({ ok: true, file: { token: 't', name, format: 'image', bytes: 10, text: '', frameUrl: FRAME, canSave: false, savesAs: false } });
  const make = tool('mcp__majarra__pictures__generate', { prompt: 'A red kite over a green hill at dawn' });
  const NAME = 'A red kite over a green.png';

  const show = (bridge: MajarraBridge, message: ChatMessage, openFile = vi.fn()) => ({
    openFile,
    ...render(<MessageToolsContext value={{ openFile }}><PictureResult bridge={bridge} threadId={THREAD} message={message} /></MessageToolsContext>),
  });

  it('shows in the reply and opens in the Files tab', async () => {
    const { bridge } = bridgeWith({
      'library.list': (p) => ({ items: [image('other', 'Boat.png'), image('kite', NAME), image('theirs', NAME, { threadId: 'another' })].filter((i) => i.kind === p.kind), more: false }),
      'fileView.open': (p) => (p.libraryId === 'kite' ? shown(NAME) : { ok: false, problem: 'gone' }),
    });
    const { openFile } = show(bridge, reply('Here it is.', { tools: [make] }));
    const picture = await screen.findByRole('img', { name: 'A red kite over a green hill at dawn' });
    expect(picture).toHaveAttribute('src', FRAME);
    expect(screen.getByText(NAME)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'A red kite over a green hill at dawn' }));
    expect(openFile).toHaveBeenCalledWith(NAME);
  });

  it('is found by the words of a stored step, and a changed picture opens beside its source', async () => {
    const { bridge } = bridgeWith({
      'tool.get': () => ({ id: 's1', name: 'mcp__majarra__pictures__edit', status: 'done', input: JSON.stringify({ prompt: 'Make it blue', file_path: 'art/kite.png' }, null, 2) }),
      'library.list': () => ({ items: [image('new', 'kite 2.png', { at: '2026-12-24T09:05:00.000Z' }), image('old', 'kite.png')], more: false }),
      'fileView.open': (p) => (p.libraryId === 'new' ? shown('kite 2.png') : { ok: false, problem: 'gone' }),
    });
    const step = tool('mcp__majarra__pictures__edit', null, { storedId: 's1' });
    const { openFile } = show(bridge, reply('Blue now.', { tools: [step], at: '2026-12-24T09:05:10.000Z' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make it blue' }));
    expect(openFile).toHaveBeenCalledWith('art/kite 2.png');
  });

  it('comes once the library knows it', async () => {
    const items: unknown[] = [];
    const { bridge, libraryChanged } = bridgeWith({ 'library.list': () => ({ items, more: false }), 'fileView.open': () => shown(NAME) });
    show(bridge, reply('Here.', { tools: [make] }));
    await act(async () => {});
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    items.push(image('kite', NAME));
    await libraryChanged();
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });

  it('that is gone from its folder says so', async () => {
    const { bridge } = bridgeWith({ 'library.list': () => ({ items: [image('kite', NAME, { missing: true })], more: false }) });
    show(bridge, reply('Here.', { tools: [make] }));
    expect(await screen.findByText(en.modelPictureGone.replace('{name}', NAME))).toBeInTheDocument();
  });

  it('is asked for once more when its view has lapsed, and only once', async () => {
    const { bridge, count } = bridgeWith({ 'library.list': () => ({ items: [image('kite', NAME)], more: false }), 'fileView.open': () => shown(NAME) });
    show(bridge, reply('Here.', { tools: [make] }));
    const fail = async () => {
      fireEvent.error(await screen.findByRole('img'));
      await act(async () => {});
    };
    await fail();
    expect(count('fileView.open')).toBe(2);
    await fail();
    expect(count('fileView.open')).toBe(2);
    expect(screen.getByText(en.modelPictureFailed.replace('{name}', NAME))).toBeInTheDocument();
  });

  it('asks for nothing under a reply that made none', async () => {
    const { bridge, count } = bridgeWith({ 'library.list': () => ({ items: [], more: false }) });
    const { container } = show(bridge, reply('Hi.', { tools: [tool('Read', { file_path: 'a.png' }), { ...make, state: 'stopped' }] }));
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(count('library.list')).toBe(0);
  });
});

it('the sample bridge has a researched chat and a made picture to look at', async () => {
  const bridge = createMockBridge();
  expect(await bridge.invoke('research.sources', { threadId: THREAD })).toMatchObject({ ok: true, data: { sources: expect.arrayContaining([expect.objectContaining({ n: 1 })]) } });
});
