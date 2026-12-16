/** P8-B7: import skills and CLAUDE.md from a Claude Code folder, kept only on the person's Keep. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';
import { SkillsSection } from '../src/skills/SkillsSection';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

function bridgeFor(options: MockBridgeOptions) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}
const called = (invoke: ReturnType<typeof vi.fn>, channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel);
const fill = (s: string, v: Record<string, string>) => Object.entries(v).reduce((out, [k, x]) => out.replace(`{${k}}`, x), s);

const FOLDER: NonNullable<MockBridgeOptions['claudeFolder']> = {
  skills: [
    { name: 'weekly-report', description: 'Write the weekly report', body: 'Collect the numbers.', dropped: 1, files: 2 },
    { name: 'greet', description: 'Greet', body: 'Say hello.' },
    { name: 'pay', description: 'Pay', body: 'Card 4242 4242 4242 4242', problem: 'secret' },
  ],
  facts: ['I live in Riyadh.', 'My company sells dates.'],
  instructions: 1,
};

function show(bridge: MajarraBridge, locale: Locale = 'en') {
  return render(
    <I18nProvider locale={locale}>
      <SkillsSection bridge={bridge} botId={null} />
    </I18nProvider>,
  );
}

describe('Import from Claude Code (P8-B7)', () => {
  it('previews skills and facts, keeps only what is ticked, never a refused or taken skill', async () => {
    const { bridge, invoke } = bridgeFor({ claudeFolder: FOLDER, skills: [{ name: 'greet', description: 'Mine', body: 'My steps.' }] });
    const user = userEvent.setup();
    show(bridge);
    await user.click(await screen.findByRole('button', { name: en.skillImportButton }));
    const region = await screen.findByRole('region', { name: fill(en.skillImportFound, { skills: '3', facts: '2' }) });
    expect(region).toHaveTextContent(en.skillImportDropped);
    expect(region).toHaveTextContent(fill(en.memoryImportInstructions, { count: '1' }));
    expect(region).toHaveTextContent(fill(en.skillImportFiles, { count: '2' }));

    const list = within(region).getByRole('list', { name: en.skillsTitle });
    const box = (name: string) => within(within(list).getByText(name).closest('label') as HTMLElement).getByRole('checkbox');
    expect(box('weekly-report')).toBeChecked();
    expect(box('greet')).toBeDisabled();
    expect(box('greet')).not.toBeChecked();
    expect(box('pay')).toBeDisabled();
    expect(within(list).getByText(en.skillImportTaken, { exact: false })).toBeInTheDocument();
    expect(within(list).getByText(en.skillProblemSecret, { exact: false })).toBeInTheDocument();
    expect(called(invoke, 'skills.importApply')).toHaveLength(0);

    const facts = within(region).getByRole('list', { name: en.skillImportFactsTitle });
    await user.click(within(facts).getByRole('checkbox', { name: 'My company sells dates.' }));
    await user.click(within(region).getByRole('button', { name: fill(en.memoryImportKeep, { count: '2' }) }));

    expect(called(invoke, 'skills.importApply')[0]?.[1]).toEqual({
      previewId: expect.any(String),
      skills: ['weekly-report'],
      facts: [0],
      botId: null,
    });
    expect(await screen.findByText(fill(en.skillImportDone, { skills: '1', facts: '1' }))).toBeInTheDocument();
    expect(await screen.findByText('weekly-report')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /In that folder/ })).toBeNull();
  });

  it('says so in Arabic when the folder holds nothing to bring in', async () => {
    const { bridge, invoke } = bridgeFor({ claudeFolder: { skills: [], facts: [] } });
    const user = userEvent.setup();
    show(bridge, 'ar');
    await user.click(await screen.findByRole('button', { name: ar.skillImportButton }));
    expect(await screen.findByText(ar.skillImportNothing)).toBeInTheDocument();
    expect(called(invoke, 'skills.importApply')).toHaveLength(0);
  });

  it('a closed dialog changes nothing; Cancel keeps nothing', async () => {
    const closed = bridgeFor({ claudeFolder: null });
    const user = userEvent.setup();
    const { unmount } = show(closed.bridge);
    await user.click(await screen.findByRole('button', { name: en.skillImportButton }));
    expect(called(closed.invoke, 'skills.importPick')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /In that folder/ })).toBeNull();
    unmount();

    const open = bridgeFor({ claudeFolder: FOLDER });
    show(open.bridge);
    await user.click(await screen.findByRole('button', { name: en.skillImportButton }));
    await user.click(await screen.findByRole('button', { name: en.memoryCancel }));
    expect(called(open.invoke, 'skills.importApply')).toHaveLength(0);
    expect(screen.getByRole('button', { name: en.skillImportButton })).toBeInTheDocument();
  });
});
