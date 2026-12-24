import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PlanLine } from '../src/shell/PlanLine';
import { planInUse } from '../src/shell/planUse';
import type { UsagePlanView } from '../src/usage/plans';
import en from '../src/i18n/en.json';

const NOW = Date.UTC(2026, 11, 24, 10, 0);
const HOUR = 3_600_000;
const plan = (over: Partial<UsagePlanView>): UsagePlanView => ({
  engine: 'claude',
  usedPercent: null,
  windowMins: 300,
  resetsAt: null,
  reportedAt: NOW - HOUR,
  limitedAt: null,
  limitedUntil: null,
  full: false,
  ...over,
});
const today = (costUsd = 0, capUsd: number | null = null) => ({ tokens: 0, costUsd, capUsd });

describe('the plan line', () => {
  it('is the plan most in use, with its percent and when it resets', () => {
    const plans = [plan({ usedPercent: 20, resetsAt: NOW + HOUR }), plan({ engine: 'codex', usedPercent: 62, resetsAt: NOW + 2 * HOUR })];
    expect(planInUse(plans, today(), NOW)).toEqual({ kind: 'plan', engine: 'codex', percent: 62, full: false, resetsAt: NOW + 2 * HOUR });
  });

  it('puts a plan with nothing left first', () => {
    const plans = [plan({ usedPercent: 99, resetsAt: NOW + HOUR }), plan({ engine: 'codex', full: true, limitedAt: NOW - HOUR, limitedUntil: NOW + HOUR })];
    expect(planInUse(plans, today(), NOW)).toMatchObject({ engine: 'codex', percent: 100, full: true });
  });

  it('leaves out a window that has already reset', () => {
    expect(planInUse([plan({ usedPercent: 80, resetsAt: NOW - 1 })], today(), NOW)).toBeNull();
  });

  it('counts the daily cap as a plan, as a share and never as money', () => {
    expect(planInUse([], today(1.5, 2), NOW)).toEqual({ kind: 'cap', percent: 75, full: false, resetsAt: null });
    render(<PlanLine use={planInUse([], today(1.5, 2), NOW)} now={NOW} onOpen={vi.fn()} current={false} />);
    const line = screen.getByRole('button', { name: /75% used/ });
    expect(line).toHaveTextContent(en.budgetLabel);
    expect(line.textContent).not.toMatch(/\$/);
  });

  it('says it in words, names the page it opens and marks it when open', () => {
    render(<PlanLine use={{ kind: 'plan', engine: 'claude', percent: 62, full: false, resetsAt: NOW + HOUR }} now={NOW} onOpen={vi.fn()} current />);
    const line = screen.getByRole('button', { name: /Claude.*62% used/ });
    expect(line).toHaveTextContent(/Resets today at/);
    expect(line).toHaveAttribute('aria-current', 'page');
    expect(line).toHaveAttribute('title', en.usageOpen);
  });

  it('still opens usage before any plan has reported', () => {
    render(<PlanLine use={null} now={NOW} onOpen={vi.fn()} current={false} />);
    expect(screen.getByRole('button', { name: new RegExp(en.usageTitle) })).toBeInTheDocument();
  });
});
