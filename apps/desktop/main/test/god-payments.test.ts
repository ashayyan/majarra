import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectorToolView } from '@majarra/core';
import { createGodPayments } from '../src/god-payments.js';

const tool = (name: string): ConnectorToolView => ({ name, description: '', inputSchema: {}, hints: {} }) as unknown as ConnectorToolView;
const list = vi.fn<() => Promise<ConnectorToolView[]>>();

beforeEach(() => {
  vi.useFakeTimers();
  list.mockReset().mockResolvedValue([tool('shop__checkout')]);
});
afterEach(() => vi.useRealTimers());

it('knows whether an app can pay once it was read, and not before', async () => {
  const payments = createGodPayments({ list });
  expect(payments.ready()).toBe(false);
  await payments.read();
  expect(payments.ready()).toBe(true);
  list.mockResolvedValue([tool('notes__search')]);
  await payments.read();
  expect(payments.ready()).toBe(false);
});

it('opens no connection at the start by itself, and looks once a minute after that', async () => {
  const payments = createGodPayments({ list });
  payments.look();
  expect(list).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  payments.look();
  payments.look();
  expect(list).toHaveBeenCalledTimes(1);
});

it('an app that does not answer, or a list that fails, holds nothing up', async () => {
  const payments = createGodPayments({ list });
  let answer: (tools: ConnectorToolView[]) => void = () => undefined;
  list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const done = vi.fn();
  void payments.read().then(done);
  await vi.advanceTimersByTimeAsync(19_000);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(done).toHaveBeenCalled();
  answer([tool('shop__checkout')]);
  await vi.advanceTimersByTimeAsync(0);
  expect(payments.ready()).toBe(true);
  list.mockRejectedValueOnce(new Error('offline'));
  await expect(payments.read()).resolves.toBeUndefined();
  expect(payments.ready()).toBe(true);
});
