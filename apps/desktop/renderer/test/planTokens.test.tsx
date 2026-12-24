import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockBridge, SAMPLE_PLAN_VALUE_ACCOUNTS, type MockBridgeOptions } from '../src/mockBridge';
import { PlanTokensBlock } from '../src/usage/PlanTokensBlock';
import en from '../src/i18n/en.json';

const show = (options: MockBridgeOptions = {}) =>
  render(
    <main>
      <PlanTokensBlock bridge={createMockBridge(options)} />
    </main>,
  );

describe('what the plans did this month', () => {
  it('gives runs, and tokens by model, with no money anywhere', async () => {
    const { container } = show();
    const table = await screen.findByRole('region', { name: en.planTokensRegion });
    expect(within(table).getByRole('rowheader', { name: 'Claude Code 214 runs' })).toBeVisible();
    const opus = within(table).getByRole('row', { name: /claude-opus-5-5/ });
    expect(within(opus).getAllByRole('cell').map((c) => c.textContent)).toEqual(['18,400,000', '6,200,000', '1,010,000,000', '34,000,000']);
    // A model no price list names is a model like any other here.
    expect(within(table).getByRole('row', { name: /codex-mini-preview/ })).toBeVisible();
    expect(screen.getByText(en.planValueOnlyMajarra)).toBeVisible();
    expect(container.textContent).not.toMatch(/\$|price/i);
  });

  it("leaves out an engine on the person's own key, and a plan that ran nothing", async () => {
    const [first] = SAMPLE_PLAN_VALUE_ACCOUNTS;
    show({ planValue: { accounts: [{ ...first, engine: 'anthropic' }, { ...first, runs: 0 }] } });
    expect(await screen.findByText(en.planTokensEmpty)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says a failure and tries again', async () => {
    show({ fail: { 'usage.planValue': 'DB_ERROR' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(en.planTokensFailed);
    await userEvent.setup().click(screen.getByRole('button', { name: en.usageRetry }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.planTokensFailed);
  });

  it('stays out of the way with an older main', async () => {
    const { container } = show({ fail: { 'usage.planValue': 'NOT_IMPLEMENTED' } });
    await waitFor(() => expect(container.querySelector('.plan-tokens')).toBeNull());
  });
});
