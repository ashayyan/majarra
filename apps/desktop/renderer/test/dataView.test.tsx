import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardData, DataView as View } from '../src/boards/types';
import en from '../src/i18n/en.json';
import { chartTable } from '../src/viz/Chart';
import { DataBody, DataView } from '../src/viz/DataView';

const data: BoardData = {
  kind: 'data',
  columns: ['Month', 'Sales', 'Costs'],
  rows: [['Sep', 9200, 6100], ['Oct', 10400, 6900], ['Nov', 12800, 7200]],
};
const bar: View = { as: 'bar', x: 'Month', y: ['Sales', 'Costs'], stacked: false, filters: [], sort: null };

function open(start: View = bar, from: BoardData = data) {
  const views: View[] = [];
  const Kept = () => {
    const [view, setView] = useState(start);
    return (
      <DataView
        title="Money"
        data={from}
        view={view}
        onView={(next) => {
          views.push(next);
          setView(next);
        }}
      />
    );
  };
  render(<Kept />);
  return { views, user: userEvent.setup() };
}
const plot = () => document.querySelector('.viz-chart')?.getAttribute('data-type');
const change = () => screen.getByRole('button', { name: en.vizChange });
const legend = () => within(screen.getByRole('group', { name: en.vizLegend })).getAllByRole('button').map((b) => b.textContent);

afterEach(() => vi.useRealTimers());

describe('the names of the axes', () => {
  const axes = () => [...document.querySelectorAll('.viz-axis-label')].map((p) => p.textContent);
  const kept = (title: string, columns: string[], as: View['as'] = 'bar') =>
    render(<DataBody title={title} data={{ kind: 'data', columns, rows: [[1, 2], [2, 4]] }} view={{ ...bar, as, x: columns[0] ?? null, y: columns.slice(1) }} />);

  it.each(['Sales', 'sales '])('are not said when they are the title %j over it, or the name a column got for want of one', (title) => {
    kept(title, ['Label', 'Sales']);
    expect(plot()).toBe('bar');
    expect(axes()).toEqual([]);
  });

  it('are said when they tell something', () => {
    kept('Money', ['Month', 'Sales']);
    expect(axes()).toEqual(['Sales', 'Month']);
  });

  it('are still in the words for a point when the title says them', () => {
    kept('Sales', ['Label', 'Sales'], 'scatter');
    expect(axes()).toEqual([]);
    expect(chartTable({ type: 'scatter', title: 'Sales', xLabel: '', yLabel: 'Sales', labels: [], series: [{ name: 'Sales', values: [], points: [[1, 2]] }], stacked: false }).columns).toEqual(['', 'x', 'Sales']);
  });
});

describe('what the person changes', () => {
  it('a bar chart becomes a line chart and a table by keyboard', async () => {
    const { user, views } = open();
    expect(plot()).toBe('bar');
    change().focus();
    await user.keyboard('{Enter}');
    await user.tab();
    expect(screen.getByRole('radio', { name: en.vizAsBar })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(plot()).toBe('line');
    expect(screen.getByRole('radio', { name: en.vizAsLine })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(plot()).toBeUndefined();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(views.map((v) => v.as)).toEqual(['line', 'table']);
  });

  it('picks what runs across, which columns are drawn, and stacks them', async () => {
    const { user, views } = open();
    await user.click(change());
    await user.click(screen.getByRole('checkbox', { name: 'Costs' }));
    expect(views.at(-1)?.y).toEqual(['Sales']);
    // One column always stays.
    await user.click(screen.getByRole('checkbox', { name: 'Sales' }));
    expect(views).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Costs' }));
    await user.click(screen.getByRole('checkbox', { name: en.vizStacked }));
    expect(views.at(-1)?.stacked).toBe(true);
    await user.selectOptions(screen.getByRole('combobox', { name: en.vizAcross }), 'Costs');
    // What runs across is not drawn as well.
    expect(views.at(-1)).toMatchObject({ x: 'Costs', y: ['Sales'] });
  });

  it('a pie draws one column', async () => {
    const { user, views } = open();
    await user.click(change());
    await user.click(screen.getByRole('radio', { name: en.vizAsPie }));
    expect(views.at(-1)).toMatchObject({ as: 'pie', y: ['Sales'] });
    expect(legend().map((l) => l?.split(' ')[0])).toEqual(['Sep', 'Oct', 'Nov']);
    await user.click(screen.getByRole('radio', { name: 'Costs' }));
    expect(views.at(-1)?.y).toEqual(['Costs']);
  });

  it('sorts by a column, one way and the other', async () => {
    const { user, views } = open({ ...bar, as: 'table' });
    const first = () => within(screen.getByRole('table')).getAllByRole('row')[1]?.textContent;
    await user.click(change());
    await user.selectOptions(screen.getByRole('combobox', { name: en.vizSort }), 'Sales');
    expect(first()).toContain('Sep');
    await user.click(screen.getByRole('button', { name: en.vizSortUp }));
    expect(first()).toContain('Nov');
    // The header of the table says and does the same.
    expect(screen.getByRole('columnheader', { name: /Sales/ })).toHaveAttribute('aria-sort', 'descending');
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: /Sales/ }));
    expect(views.at(-1)?.sort).toBeNull();
  });
});

describe('filters', () => {
  it('leave the rows that fit once the typing rests', async () => {
    vi.useFakeTimers();
    const { views } = open({ ...bar, as: 'table' });
    fireEvent.click(change());
    fireEvent.click(screen.getByRole('button', { name: en.vizFilterAdd }));
    fireEvent.change(screen.getByRole('combobox', { name: en.vizFilterColumn }), { target: { value: 'Sales' } });
    fireEvent.change(screen.getByRole('combobox', { name: en.vizFilterOp }), { target: { value: 'over' } });
    const before = views.length;
    for (const value of ['1', '10', '10000']) fireEvent.change(screen.getByRole('textbox', { name: en.vizFilterValue }), { target: { value } });
    expect(views).toHaveLength(before);
    act(() => vi.advanceTimersByTime(600));
    expect(views).toHaveLength(before + 1);
    expect(views.at(-1)?.filters).toEqual([{ column: 'Sales', op: 'over', value: '10000' }]);
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: en.vizFilterRemove }));
    expect(views.at(-1)?.filters).toEqual([]);
  });

  it('that leave nothing say so, with the way back', async () => {
    const { user, views } = open({ ...bar, filters: [{ column: 'Sales', op: 'over', value: '99999' }] });
    expect(plot()).toBeUndefined();
    expect(screen.getByText(en.vizNoRows)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.vizFilterClear }));
    expect(views.at(-1)?.filters).toEqual([]);
    expect(plot()).toBe('bar');
  });
});

describe('data that no longer fits', () => {
  it('names the column that is gone, draws what is left, and never an empty chart', () => {
    open({ ...bar, y: ['Price', 'Sales'] });
    expect(screen.getByRole('note')).toHaveTextContent(en.vizColumnGone.replace('{column}', 'Price'));
    expect(plot()).toBe('bar');
  });

  it('shows the rows when nothing is left to draw', () => {
    open({ ...bar, x: 'Week' });
    expect(plot()).toBeUndefined();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(en.vizColumnGone.replace('{column}', 'Week'));
  });
});
