import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';
import { PlansBlock } from '../src/usage/PlansBlock';
import { planLine, readUsagePlan, type UsagePlanView } from '../src/usage/plans';

/** P3-B12: "Your plans" on the usage screen: what each subscription tool last reported. */
const NOW = new Date(2026, 11, 12, 13, 30).getTime();
const at = (h: number, m: number) => new Date(2026, 11, 12, h, m).getTime();

const codex: UsagePlanView = {
  engine: 'codex',
  usedPercent: 62.4,
  windowMins: 300,
  resetsAt: at(15, 40),
  reportedAt: at(13, 0),
  limitedAt: null,
  limitedUntil: null,
  full: false,
};
const claude: UsagePlanView = {
  engine: 'claude',
  usedPercent: 100,
  windowMins: 300,
  resetsAt: at(15, 40),
  reportedAt: at(13, 10),
  limitedAt: at(13, 10),
  limitedUntil: at(15, 40),
  full: true,
};
const copilot: UsagePlanView = {
  engine: 'copilot',
  usedPercent: null,
  windowMins: null,
  resetsAt: null,
  reportedAt: null,
  limitedAt: null,
  limitedUntil: null,
  full: false,
};

/** Product names are isolated so they keep their direction in Arabic; the words are what matter here. */
const plain = (s: string | null) => (s ?? '').replace(/[\u2068\u2069]/g, '');

function show(plans: readonly UsagePlanView[], locale: Locale = 'en') {
  const bridge = createMockBridge({ usage: { runs: {}, daily: () => [], plans: () => [...plans] } });
  render(
    <I18nProvider locale={locale}>
      <PlansBlock bridge={bridge} now={() => NOW} />
    </I18nProvider>,
  );
}

describe('P3-B12 plans on the usage screen', () => {
  it('says each plan in plain words, and that it is what the tool last reported', async () => {
    show([claude, codex, copilot]);
    const block = await screen.findByRole('region', { name: 'Your plans' });
    expect(within(block).getByText("What each tool last reported, not a live reading.")).toBeInTheDocument();
    const items = within(block).getAllByRole('listitem').map((li) => plain(li.textContent));
    expect(items).toEqual([
      'Claude Code: hit its limit at 13:10, room again at 15:40',
      'Codex: 62% of this 5-hour window used, resets 15:40',
      'GitHub Copilot: no limit seen lately',
    ]);
  });

  it('a limit with no reset time, an old reading and a weekly window read plainly', async () => {
    show([
      { ...claude, limitedUntil: null, resetsAt: null },
      { ...codex, windowMins: 10_080, usedPercent: 40 },
      { ...copilot, usedPercent: 90, windowMins: 300, resetsAt: at(12, 0), reportedAt: at(7, 0) },
    ]);
    const block = await screen.findByRole('region', { name: 'Your plans' });
    expect(within(block).getAllByRole('listitem').map((li) => plain(li.textContent))).toEqual([
      'Claude Code: hit its limit at 13:10',
      "Codex: 40% of this week's window used, resets 15:40",
      // The window it reported has reset since, so nothing current is known.
      'GitHub Copilot: no limit seen lately',
    ]);
  });

  it('says where plans will show when none has run yet, in Arabic too', async () => {
    show([], 'ar');
    const block = await screen.findByRole('region', { name: 'خططك' });
    expect(within(block).getByText('تظهر خططك هنا بعد أن يعمل Claude Code أو Codex أو GitHub Copilot.')).toBeInTheDocument();
  });

  it('reads Arabic lines with the product names kept as they are', async () => {
    show([codex], 'ar');
    const block = await screen.findByRole('region', { name: 'خططك' });
    expect(plain(within(block).getByRole('listitem').textContent)).toBe('Codex: استُخدم 62% من نافذة الساعات الخمس هذه، وتتجدد عند 15:40');
  });

  it('refuses an off-shape row, and picks the line from the fields', () => {
    expect(readUsagePlan({ ...codex, account: 'me@example.com' })).toBeNull();
    expect(readUsagePlan({ ...codex, engine: 'openai' })).toBeNull();
    expect(readUsagePlan({ ...codex, usedPercent: -3 })).toBeNull();
    expect(readUsagePlan(codex)).toEqual(codex);
    expect(planLine(claude, NOW)).toEqual({ kind: 'full', at: at(13, 10), until: at(15, 40) });
    expect(planLine(codex, NOW)).toEqual({ kind: 'window', percent: 62, window: 'fiveHour', resets: at(15, 40) });
    expect(planLine(copilot, NOW)).toEqual({ kind: 'quiet' });
  });
});
