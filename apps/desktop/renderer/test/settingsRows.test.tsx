import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

import { rulesOf, sheet } from './styleSheet';

// UX-12: on/off settings are rows with switches. The switch is the shared one in ui.css.
const ui = sheet('ui.css');
const SWITCH = "input[role='switch']";

describe('settings buttons', () => {
  it('are named with the words they show, so speaking the words presses them', async () => {
    const bridge = createMockBridge({ botSessions: [{ site: 'mail.example.com', cookies: 12 }, { site: 'shop.example.com', cookies: 4 }] });
    render(<SettingsScreen bridge={bridge} onClose={() => {}} />);
    await screen.findByText('mail.example.com');
    const wrong = [...document.querySelectorAll('.settings-screen button[aria-label]')]
      .filter((b) => (b.textContent ?? '').trim() !== '' && !(b.getAttribute('aria-label') ?? '').toLowerCase().includes((b.textContent ?? '').trim().toLowerCase()))
      .map((b) => `${b.textContent}: ${b.getAttribute('aria-label')}`);
    expect(wrong).toEqual([]);
    expect(document.querySelector('.bot-sessions-row button')).toHaveAccessibleName(en.botSessSignOutOf.replace('{site}', 'mail.example.com'));
  });

  it('under a field keep their own width', () => {
    expect(rulesOf(sheet('settings.css'), '.phone .connections-field > .btn')).toMatch(/align-self:\s*flex-start/);
  });
});

describe('UX-12 settings rows', () => {
  it('draws the switch at the end of its row, filled when on', () => {
    expect(rulesOf(ui, `.settings-screen :is(.phone-check, .memory-check) > ${SWITCH}`)).toMatch(/order:\s*2/);
    expect(rulesOf(ui, SWITCH)).toMatch(/appearance:\s*none/);
    expect(rulesOf(ui, `${SWITCH}:checked`)).toMatch(/background:\s*var\(--ink\)/);
    expect(rulesOf(ui, `${SWITCH}:checked::before`)).toMatch(/transform:\s*translateX\(14px\)/);
    // Focus is the app's own ring: the switch never takes it away.
    expect(rulesOf(ui, SWITCH)).not.toMatch(/outline/);
  });

  it('names every on/off setting as a switch, in the groups where people turn things on and off', async () => {
    render(<SettingsScreen bridge={createMockBridge()} onClose={() => {}} />);
    for (const [group, names] of [
      [en.settingsGroupGeneral, [en.usageHijri, en.settingsReduceMotion, en.backgroundKeepWorking]],
      [en.settingsGroupNotify, [en.notifyJobs, en.briefOn]],
      [en.settingsGroupAsk, [en.askBarEnabled, en.voiceLabel]],
    ] as const) {
      fireEvent.click(screen.getByRole('tab', { name: group }));
      const panel = screen.getByRole('tabpanel', { name: group });
      for (const name of names) expect(await within(panel).findByRole('switch', { name })).toBeInTheDocument();
      expect(within(panel).queryAllByRole('checkbox')).toEqual([]);
    }
  });
});
