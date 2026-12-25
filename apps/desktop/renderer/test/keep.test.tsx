import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { KeepButton } from '../src/boards/KeepButton';
import { DiagramBlock } from '../src/boards/DiagramBlock';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { Message } from '../src/messages/Message';
import { MessageToolsContext, type MessageTools } from '../src/messages/messageTools';
import { createMockBridge } from '../src/mockBridge';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const fence = (lang: string, body: unknown) => `\`\`\`${lang}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``;
const words = (key: keyof typeof en, values: Record<string, string>) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
const chart = (title: string) => fence('majarra-chart', { type: 'bar', title, labels: ['Sep', 'Oct', 'Nov'], series: [{ name: 'Sales', data: [1, 2, 3] }, { name: 'Costs', data: [3, 2, 1] }] });

/** The mock app's bridge, with every call written down. */
function watched(over: Partial<Record<BridgeChannel, unknown>> = {}) {
  const bridge = createMockBridge({});
  const calls: { channel: string; payload: Record<string, unknown> }[] = [];
  const copyText = vi.fn(async () => true);
  const invoke = (async (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return channel in over ? over[channel] : bridge.invoke(channel, payload);
  }) as MajarraBridge['invoke'];
  return { bridge: { ...bridge, invoke, copyText } satisfies MajarraBridge, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload), copyText };
}
function show(text: string, { bridge, ...more }: { bridge?: MajarraBridge } & MessageTools = {}, around: (inside: ReactNode) => ReactNode = (x) => x) {
  const tools: MessageTools = {
    ...(bridge && { keep: (tiles) => <KeepButton bridge={bridge} threadId={THREAD} tiles={tiles} />, blocks: { mermaid: (code) => <DiagramBlock code={code} /> } }),
    ...more,
  };
  render(around(<MessageToolsContext.Provider value={tools}><Message role="assistant" text={text} /></MessageToolsContext.Provider>));
  return userEvent.setup();
}
const keepButton = () => screen.getByRole('button', { name: en.boardKeep });
const form = () => screen.getByRole('dialog', { name: en.boardKeepTitle });

describe('Keep', () => {
  it('is not there without a bridge', () => {
    show(`${chart('Money')}\n\n| a | b |\n|---|---|\n| 1 | 2 |`);
    expect(screen.queryByRole('button', { name: en.boardKeep })).not.toBeInTheDocument();
    // The chart can be changed all the same.
    expect(screen.getByRole('button', { name: en.vizChange })).toBeInTheDocument();
  });

  it('sends the view the person sees', async () => {
    const { bridge, sent } = watched();
    const user = show(chart('Money'), { bridge });
    await user.click(screen.getByRole('button', { name: en.vizChange }));
    await user.click(screen.getByRole('radio', { name: en.vizAsLine }));
    await user.click(screen.getByRole('checkbox', { name: 'Costs' }));
    await user.click(keepButton());
    // The board used last is chosen, and the chart's own title is the name.
    expect(await within(form()).findByRole('combobox', { name: en.boardKeepTo })).toHaveDisplayValue('Shop at a glance');
    expect(within(form()).getByRole('textbox', { name: en.boardTileName })).toHaveValue('Money');
    await user.click(within(form()).getByRole('button', { name: en.boardKeep }));
    await screen.findByText(words('boardKept', { tile: 'Money', board: 'Shop at a glance' }));
    expect(sent('board.keep')).toHaveLength(1);
    expect(sent('board.keep')[0]).toMatchObject({
      threadId: THREAD,
      tiles: [{ name: 'Money', content: { kind: 'data', columns: ['Label', 'Sales', 'Costs'] }, view: { as: 'line', y: ['Sales'] } }],
    });
    expect(sent('board.keep')[0]).not.toHaveProperty('over');
  });

  it('goes to a new board by its name', async () => {
    const { bridge, sent } = watched();
    const user = show(chart('Money'), { bridge });
    await user.click(keepButton());
    await user.selectOptions(await within(form()).findByRole('combobox', { name: en.boardKeepTo }), en.boardKeepNew);
    await user.type(within(form()).getByRole('textbox', { name: en.boardName }), 'Winter{Enter}');
    await screen.findByText(words('boardKept', { tile: 'Money', board: 'Winter' }));
    expect(sent('board.keep')[0]?.board).toEqual({ name: 'Winter' });
  });

  it('starts in the name of the board when there is none to pick, and Enter keeps it', async () => {
    const { bridge, sent } = watched({ 'board.list': { ok: true, data: { boards: [], removed: [] } } });
    const user = show(chart('Money'), { bridge });
    await user.click(keepButton());
    await waitFor(() => expect(within(form()).getByRole('textbox', { name: en.boardName })).toHaveFocus());
    expect(within(form()).getByRole('button', { name: en.boardKeep })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('Shop{Enter}');
    await waitFor(() => expect(sent('board.keep')[0]?.board).toEqual({ name: 'Shop' }));
  });

  it('starts on Keep when there is a board, so Enter alone keeps it', async () => {
    const { bridge, sent } = watched();
    const user = show(chart('Money'), { bridge });
    await user.click(keepButton());
    await waitFor(() => expect(within(form()).getByRole('button', { name: en.boardKeep })).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent('board.keep')).toHaveLength(1));
  });

  it('updates the tile of the same name and kind instead of adding another', async () => {
    const { bridge, sent } = watched();
    const user = show(chart('Sales by month'), { bridge });
    await user.click(keepButton());
    const update = words('boardKeepOver', { tile: 'Sales by month', board: 'Shop at a glance' });
    await user.click(await within(form()).findByRole('button', { name: update }));
    await screen.findByText(words('boardKept', { tile: 'Sales by month', board: 'Shop at a glance' }));
    expect(sent('board.keep')[0]?.over).toBe('b0a2d000-0000-4000-8000-000000000102');
  });

  it('keeps a dashboard as one step of several tiles', async () => {
    const { bridge, sent } = watched();
    const user = show(
      fence('majarra-dashboard', {
        title: 'Week',
        kpis: [{ label: 'Orders', value: '12' }],
        charts: [{ type: 'bar', title: 'By day', labels: ['a', 'b'], series: [{ name: 'n', data: [1, 2] }] }],
        table: { columns: ['k'], rows: [['x']] },
      }),
      { bridge },
    );
    // One for all of it, none of its own on the parts.
    await user.click(keepButton());
    await user.click(await within(form()).findByRole('button', { name: words('boardKeepMany', { n: '3' }) }));
    await screen.findByText(words('boardKeptMany', { n: '3', board: 'Shop at a glance' }));
    expect(sent('board.keep')).toHaveLength(1);
    expect((sent('board.keep')[0]?.tiles as { name: string; content: { kind: string } }[]).map((x) => [x.name, x.content.kind])).toEqual([['Week', 'numbers'], ['By day', 'data'], [en.boardKindTable, 'data']]);
  });

  it('is on a table, with its bold and links as plain words', async () => {
    const { bridge, sent } = watched();
    const user = show('| City | People |\n|---|---|\n| **Jeddah** | 5 |', { bridge });
    await user.click(keepButton());
    const name = await within(form()).findByRole('textbox', { name: en.boardTileName });
    await user.clear(name);
    await user.type(name, 'Cities{Enter}');
    await screen.findByText(words('boardKept', { tile: 'Cities', board: 'Shop at a glance' }));
    expect((sent('board.keep')[0]?.tiles as { content: unknown }[])[0]?.content).toEqual({ kind: 'data', columns: ['City', 'People'], rows: [['Jeddah', 5]] });
  });

  it('says what is wrong, and keeps what was typed', async () => {
    const { bridge } = watched({ 'board.keep': { ok: true, data: { ok: false, problem: 'full' } } });
    const user = show(chart('Money'), { bridge });
    await user.click(keepButton());
    await user.click(await within(form()).findByRole('button', { name: en.boardKeep }));
    expect(await within(form()).findByRole('alert')).toHaveTextContent(en.boardProblemFull);
    expect(within(form()).getByRole('textbox', { name: en.boardTileName })).toHaveValue('Money');
  });

  it('closes by Escape, with the focus back on its button', async () => {
    const { bridge } = watched();
    const user = show(chart('Money'), { bridge });
    await user.click(keepButton());
    await within(form()).findByRole('combobox', { name: en.boardKeepTo });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(keepButton()).toHaveFocus();
  });
});

describe('Copy and Save as', () => {
  const menu = () => screen.getByRole('button', { name: en.boardSaveMenu });

  it('a filter changes what is drawn and what is sent to sheets.export', async () => {
    const { bridge, sent, copyText } = watched();
    const user = show(chart('Money'), { bridge });
    await user.click(screen.getByRole('button', { name: en.vizChange }));
    await user.click(screen.getByRole('button', { name: en.vizFilterAdd }));
    await user.selectOptions(screen.getByRole('combobox', { name: en.vizFilterColumn }), 'Sales');
    await user.selectOptions(screen.getByRole('combobox', { name: en.vizFilterOp }), 'over');
    await user.type(screen.getByRole('textbox', { name: en.vizFilterValue }), '1');
    await waitFor(() => expect(document.querySelectorAll('.viz-bar')).toHaveLength(4));
    await user.click(menu());
    await user.click(screen.getByRole('menuitem', { name: en.boardSaveCsv }));
    await waitFor(() => expect(sent('sheets.export')).toHaveLength(1));
    expect(sent('sheets.export')[0]).toEqual({ name: 'Money', columns: ['Label', 'Sales', 'Costs'], rows: [['Oct', 2, 2], ['Nov', 3, 1]], as: 'csv' });
    expect(await screen.findByText(en.boardSavedLibrary)).toBeInTheDocument();
    await user.click(menu());
    await user.click(screen.getByRole('menuitem', { name: en.boardCopy }));
    expect(copyText).toHaveBeenCalledWith('Label\tSales\tCosts\nOct\t2\t2\nNov\t3\t1');
  });

  it('a diagram is saved as a picture or as Mermaid text', async () => {
    const { bridge, sent } = watched();
    const user = show(fence('mermaid', 'flowchart TD\n  a[Pay] --> b[Pack]'), { bridge });
    expect(screen.getByRole('button', { name: /^Pay, / })).toBeInTheDocument();
    await user.click(menu());
    await user.click(screen.getByRole('menuitem', { name: en.boardSavePicture }));
    await waitFor(() => expect(sent('viz.save')[0]).toMatchObject({ format: 'svg', text: expect.stringContaining('<svg') as string }));
    await user.click(menu());
    await user.click(screen.getByRole('menuitem', { name: en.boardSaveMermaid }));
    await waitFor(() => expect(sent('viz.save')[1]).toMatchObject({ format: 'mermaid', text: expect.stringContaining('flowchart TD') as string }));
  });
});

describe('a Mermaid block', () => {
  it('that is no flowchart shows its text and says why', () => {
    const { bridge } = watched();
    show(fence('mermaid', 'sequenceDiagram\n  A->>B: Hi'), { bridge });
    expect(screen.getByRole('note')).toHaveTextContent(en.boardMermaidKind);
    expect(screen.getByText(/A->>B: Hi/)).toBeInTheDocument();
  });
});
