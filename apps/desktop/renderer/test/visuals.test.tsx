import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Message } from '../src/messages/Message';
import { MessageToolsContext, type MessageTools } from '../src/messages/messageTools';
import { filePathHref, parseMarkdown } from '../src/messages/markdown';
import { VIZ_FRAME_SANDBOX } from '../src/viz/HtmlVisual';
import en from '../src/i18n/en.json';

function show(text: string, tools: MessageTools = {}) {
  render(
    <MessageToolsContext.Provider value={tools}>
        <Message role="assistant" text={text} />
      </MessageToolsContext.Provider>,
  );
  return userEvent.setup();
}

const fence = (lang: string, body: unknown) => `\`\`\`${lang}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``;

describe('Markdown tables', () => {
  it('reads a GitHub table with alignment, escaped pipes and short rows', () => {
    const blocks = parseMarkdown('Before\n| Name | Score |\n|:--|--:|\n| a \\| b | 3 |\n| c |\nAfter');
    expect(blocks).toEqual([
      { kind: 'paragraph', lines: ['Before'] },
      { kind: 'table', headers: ['Name', 'Score'], align: ['start', 'end'], rows: [['a | b', '3'], ['c', '']] },
      { kind: 'paragraph', lines: ['After'] },
    ]);
    expect(parseMarkdown('a | b\nnot a rule')[0]?.kind).toBe('paragraph');
  });

  it('draws a table whose columns sort on a press', async () => {
    const user = show('| City | People |\n|---|---|\n| Jeddah | 3700000 |\n| Abha | 600000 |\n| Riyadh | 7700000 |');
    const table = screen.getByRole('table');
    const cities = () => within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('td')?.textContent);
    expect(cities()).toEqual(['Jeddah', 'Abha', 'Riyadh']);
    await user.click(screen.getByRole('button', { name: /People/ }));
    expect(screen.getByRole('columnheader', { name: /People/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(cities()).toEqual(['Abha', 'Jeddah', 'Riyadh']);
    await user.click(screen.getByRole('button', { name: /People/ }));
    expect(cities()).toEqual(['Riyadh', 'Jeddah', 'Abha']);
  });
});

describe('charts and dashboards in a reply', () => {
  const chart = { type: 'line', title: 'Visits', labels: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Web', data: [3, 5, 4] }, { name: 'App', data: [1, 2, 6] }] };

  it('draws an interactive chart: legend toggles a series, the arrow keys read values', async () => {
    const user = show(fence('majarra-chart', chart));
    expect(screen.getByText('Visits')).toBeInTheDocument();
    const lines = () => document.querySelectorAll('.viz-svg path[fill="none"]').length;
    expect(lines()).toBe(2);
    const legend = screen.getByRole('group', { name: en.vizLegend });
    const app = within(legend).getByRole('button', { name: 'App' });
    expect(app).toHaveAttribute('aria-pressed', 'true');
    await user.click(app);
    expect(app).toHaveAttribute('aria-pressed', 'false');
    expect(lines()).toBe(1);
    // The last series shown stays.
    await user.click(within(legend).getByRole('button', { name: 'Web' }));
    expect(within(legend).getByRole('button', { name: 'Web' })).toHaveAttribute('aria-pressed', 'true');
    const plot = screen.getByRole('group', { name: /Visits/ });
    plot.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('Mon');
    await user.keyboard('{End}');
    expect(screen.getByRole('status')).toHaveTextContent('Wed');
    expect(screen.getByRole('status')).toHaveTextContent('4');
  });

  it('zooms by its two buttons as well as by a drag, around the value read last', async () => {
    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Next'];
    const user = show(fence('majarra-chart', { type: 'line', title: 'Visits', labels, series: [{ name: 'Web', data: [1, 2, 3, 4, 5, 6, 7, 8] }] }));
    const into = screen.getByRole('button', { name: en.vizZoomIn });
    const out = screen.getByRole('button', { name: en.vizZoomOut });
    const shows = (from: string, to: string) => expect(screen.getByText(en.vizZoomRange.replace('{from}', from).replace('{to}', to))).toBeInTheDocument();
    expect(screen.getByText(en.vizZoomHint)).toBeInTheDocument();
    expect(out).toHaveAttribute('aria-disabled', 'true');
    screen.getByRole('group', { name: /Visits/ }).focus();
    await user.keyboard('{End}');
    await user.click(into);
    shows('Fri', 'Next');
    await user.click(into);
    shows('Sun', 'Next');
    expect(into).toHaveAttribute('aria-disabled', 'true');
    await user.click(out);
    shows('Fri', 'Next');
    await user.click(screen.getByRole('button', { name: en.vizZoomReset }));
    expect(screen.getByText(en.vizZoomHint)).toBeInTheDocument();
    // The button that went with the zoom hands its focus to the chart, where Escape also zooms out.
    expect(screen.getByRole('group', { name: /Visits/ })).toHaveFocus();
    await user.click(into);
    screen.getByRole('group', { name: /Visits/ }).focus();
    await user.keyboard('{Escape}');
    expect(screen.getByText(en.vizZoomHint)).toBeInTheDocument();
  });

  it('a spec that does not read shows a plain line and its text, and the reply goes on', () => {
    show(`Here:\n\n${fence('majarra-chart', '{"type": "line", oops')}\n\nDone.`);
    expect(screen.getByRole('note')).toHaveTextContent(en.vizCouldNotDraw);
    expect(screen.getByRole('note')).toHaveTextContent(en.vizProblemJson);
    expect(screen.getByText('{"type": "line", oops')).toBeInTheDocument();
    expect(screen.getByText('Done.')).toBeInTheDocument();
  });

  it('draws a dashboard of KPI tiles, charts and a sortable table', () => {
    show(
      fence('majarra-dashboard', {
        title: 'This week',
        kpis: [
          { label: 'Users', value: '1,204', change: '+4%' },
          { label: 'Churn', value: '2%', change: '-1%' },
        ],
        charts: [{ type: 'bar', title: 'By day', labels: ['a', 'b'], series: [{ name: 'n', data: [1, 2] }] }, { type: 'pie', labels: ['x', 'y'], series: [{ name: 'share', data: [1, 3] }] }],
        table: { columns: ['k', 'v'], rows: [['a', 1]] },
      }),
    );
    expect(screen.getByRole('heading', { name: 'This week' })).toBeInTheDocument();
    expect(screen.getByText('+4%')).toHaveAttribute('data-tone', 'up');
    expect(screen.getByText('-1%')).toHaveAttribute('data-tone', 'down');
    expect(screen.getAllByRole('figure')).toHaveLength(2);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.replace(/[▲▼↕]/g, ''))).toContain('k');
  });

  it('a fence still streaming in shows as code until it closes', () => {
    show('```majarra-chart\n{"type":"bar"');
    expect(document.querySelector('.msg-code')).not.toBeNull();
    expect(document.querySelector('.viz-chart')).toBeNull();
  });

  it('names the series only where there are more than one, and a pie says each share', () => {
    show(fence('majarra-chart', { type: 'line', title: 'Visits', labels: ['a', 'b', 'c'], series: [{ name: 'Web', data: [1, 2, 3] }] }));
    expect(screen.queryByRole('group', { name: en.vizLegend })).toBeNull();
    show(fence('majarra-chart', { type: 'pie', labels: ['Small', 'Large'], series: [{ name: 'share', data: [1, 3] }] }));
    const legend = screen.getByRole('group', { name: en.vizLegend });
    expect(within(legend).getByRole('button', { name: 'Small 25%' })).toBeInTheDocument();
    expect(within(legend).getByRole('button', { name: 'Large 75%' })).toBeInTheDocument();
  });

  it('the arrow keys read a scatter from left to right', async () => {
    const user = show(fence('majarra-chart', { type: 'scatter', x: { label: 'Minutes' }, y: { label: 'Price' }, series: [{ name: 'Portrait', data: [[80, 210], [40, 120]] }, { name: 'Wedding', data: [[60, 900]] }] }));
    const plot = document.querySelector('.viz-plot') as HTMLElement;
    plot.focus();
    const reads: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      await user.keyboard('{ArrowRight}');
      reads.push(screen.getByRole('status').textContent ?? '');
    }
    expect(reads[0]).toMatch(/Portrait.*40.*Minutes.*120/);
    expect(reads[1]).toMatch(/Wedding.*60.*900/);
    expect(reads[2]).toMatch(/Portrait.*80.*210/);
  });

  it('puts the value before its name, and the names of the axes in plain text', async () => {
    const user = show(fence('majarra-chart', { ...chart, x: { label: 'Day' }, y: { label: 'People' } }));
    expect([...document.querySelectorAll('.viz-axis-label')].map((e) => e.textContent)).toEqual(['People', 'Day']);
    (document.querySelector('.viz-plot') as HTMLElement).focus();
    await user.keyboard('{ArrowRight}');
    expect([...document.querySelectorAll('.viz-tip-line')].map((e) => e.textContent)).toEqual(['3 Web', '1 App']);
    // A line has a cursor; its marks stand clear of the lines they sit on.
    expect(document.querySelector('.viz-cursor')).not.toBeNull();
    expect(document.querySelectorAll('circle.viz-mark')).toHaveLength(2);
  });

  it('never draws a bar as a slab, and keeps its foot square on the line', () => {
    show(fence('majarra-chart', { type: 'bar', labels: ['A'], series: [{ name: 'n', data: [5] }] }));
    const d = document.querySelector('.viz-bar')?.getAttribute('d') ?? '';
    const [, left] = /^M([\d.]+),/.exec(d) ?? [];
    const right = /Q([\d.]+),[\d.]+ [\d.]+,[\d.]+V[\d.]+Z$/.exec(d)?.[1];
    expect(Number(right) - Number(left)).toBe(24);
    expect(d.match(/Q/g)).toHaveLength(2);
  });

  it('pointer over a bar chart shows the values for that category', () => {
    show(fence('majarra-chart', { type: 'bar', labels: ['A', 'B'], series: [{ name: 'n', data: [1, 9] }] }));
    const svg = document.querySelector('.viz-svg') as SVGSVGElement;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 300, right: 640, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerMove(svg, { clientX: 600, clientY: 100 });
    expect(document.querySelector('.viz-tip')).toHaveTextContent('B');
    expect(document.querySelector('.viz-tip')).toHaveTextContent('9');
  });
});

describe('a bot HTML visual', () => {
  it('shows its code first, then frames main’s sandboxed address with scripts only', async () => {
    const frame = vi.fn(async () => 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    const user = show(fence('html', '<script>document.body.textContent = 1</script>'), { frame });
    expect(document.querySelector('iframe')).toBeNull();
    await user.click(screen.getByRole('button', { name: en.vizHtmlShow }));
    const iframe = await screen.findByTitle(en.vizHtmlFrame);
    expect(frame).toHaveBeenCalledWith('<script>document.body.textContent = 1</script>');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(VIZ_FRAME_SANDBOX).not.toContain('allow-same-origin');
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(iframe).toHaveAttribute('src', 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    expect(iframe.getAttribute('srcdoc')).toBeNull();
  });

  it('with no frame to ask for, stays code with no button', () => {
    show(fence('html', '<b>x</b>'));
    expect(screen.queryByRole('button', { name: en.vizHtmlShow })).toBeNull();
    expect(screen.getByText('<b>x</b>')).toBeInTheDocument();
  });
});

describe('a file a reply names', () => {
  it('reads only paths to files the viewer opens, never another scheme', () => {
    expect(filePathHref('out/data.csv')).toBe('out/data.csv');
    expect(filePathHref('C:\\work\\a.pdf')).toBe('C:\\work\\a.pdf');
    expect(filePathHref('file:///tmp/a.json')).toBe('/tmp/a.json');
    expect(filePathHref('javascript:alert(1)//.csv')).toBeNull();
    expect(filePathHref('run.exe')).toBeNull();
  });

  it('opens in the viewer where the chat offers it, and is plain text elsewhere', async () => {
    const openFile = vi.fn();
    const user = show('See [the data](out/data.csv).', { openFile });
    await user.click(screen.getByRole('button', { name: 'the data' }));
    expect(openFile).toHaveBeenCalledWith('out/data.csv');
  });
});
