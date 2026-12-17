import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../src/App';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';

// UX-11 (DESIGN.md F4, STYLE.md §6): one gold primary per view at most. Gold leads to the one
// thing to do next; a second gold button on the same screen means neither leads.
const shown = () =>
  [...document.querySelectorAll<HTMLElement>('.btn-primary')].filter((el) => !el.closest('[hidden], details:not([open]) > :not(summary)'));
const words = (els: HTMLElement[]) => els.map((e) => e.textContent?.trim()).join(', ');

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

async function eachTab(view: string) {
  const tabs = within(screen.getByRole('tablist')).getAllByRole('tab');
  expect(tabs.length).toBeGreaterThan(1);
  for (const tab of tabs) {
    fireEvent.click(tab);
    await settle();
    expect(shown().length, `${view} / ${tab.textContent}: ${words(shown())}`).toBeLessThanOrEqual(1);
  }
}

describe('UX-11 one primary per view', () => {
  it('Home', async () => {
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS })} />);
    await settle();
    expect(shown().length, words(shown())).toBeLessThanOrEqual(1);
  });

  it('every Settings tab', async () => {
    render(
      <I18nProvider locale="en">
        <SettingsScreen bridge={createMockBridge()} onClose={() => {}} theme="dark" onToggleTheme={() => {}} />
      </I18nProvider>,
    );
    await settle();
    await eachTab('Settings');
  });

  it('every Connected apps tab', async () => {
    render(
      <I18nProvider locale="en">
        <ConnectionsScreen bridge={createMockBridge()} onClose={() => {}} />
      </I18nProvider>,
    );
    await settle();
    await eachTab('Connected apps');
  });
});
