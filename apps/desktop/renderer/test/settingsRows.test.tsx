import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '../src/i18n';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// UX-12 (DESIGN.md §5-6, F13; STYLE.md §6 Toggle): on/off settings are rows with switches.
const css = readFileSync(join(process.cwd(), 'src/styles/connections.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const SWITCH = ".settings-screen :is(.phone-check, .memory-check) > input[role='switch']";
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('UX-12 settings rows', () => {
  it('draws the switch at the end of its row, gold when on, with the gold focus ring', () => {
    expect(rule(SWITCH)).toMatch(/order:\s*2/);
    expect(rule(SWITCH)).toMatch(/appearance:\s*none/);
    expect(rule(`${SWITCH}:checked`)).toMatch(/background:\s*var\(--gold\)/);
    expect(rule(`${SWITCH}:focus-visible`)).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    expect(rule(`${SWITCH}:checked::before`)).toMatch(/transform:\s*translateX\(calc\(16px \* var\(--switch-dir, 1\)\)\)/);
    expect(css).toMatch(/\.settings-screen:dir\(rtl\)\s*{\s*--switch-dir:\s*-1/);
  });

  it('names every on/off setting in the General tab as a switch', async () => {
    render(
      <I18nProvider locale="en">
        <SettingsScreen bridge={createMockBridge()} onClose={() => {}} theme="dark" onToggleTheme={() => {}} />
      </I18nProvider>,
    );
    const panel = screen.getByRole('tabpanel');
    for (const name of [en.lightMode, en.usageHijri, en.backgroundKeepWorking, en.briefOn]) {
      expect(await within(panel).findByRole('switch', { name })).toBeInTheDocument();
    }
    expect(within(panel).queryAllByRole('checkbox')).toEqual([]);
  });
});
