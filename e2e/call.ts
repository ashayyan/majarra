import type { Page } from '@playwright/test';

// The preload bridge as the window calls it, for specs that prepare or read what a person would
// press many buttons for.

export interface Answer<T> {
  ok: boolean;
  data: T;
  error?: { code: string };
}

export const ask = <T>(page: Page, channel: string, payload: unknown): Promise<Answer<T>> =>
  page.evaluate(
    ([name, body]) => (window as unknown as { majarra: { invoke(c: unknown, p: unknown): Promise<unknown> } }).majarra.invoke(name, body),
    [channel, payload] as const,
  ) as Promise<Answer<T>>;

export async function call<T = unknown>(page: Page, channel: string, payload: unknown): Promise<T> {
  const answer = await ask<T>(page, channel, payload);
  if (!answer.ok) throw new Error(`${channel}: ${answer.error?.code ?? 'unknown'}`);
  return answer.data;
}
