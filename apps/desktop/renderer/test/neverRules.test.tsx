/** Never rules: offered where a bot asks, kept in Settings with Remove and Undo, and the review's own switch. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OfferedApprovalCard } from '../src/approval/OfferedApprovalCard';
import { YesRulesSection } from '../src/approval/YesRulesSection';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { NeverRulesSection } from '../src/godmode/NeverRulesSection';
import en from '../src/i18n/en.json';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';

vi.mock('../src/godmode/ready', () => ({ GOD_READY: true }));

const SCOPE = { kind: 'command', tool: 'Bash', value: 'npm publish' } as const;
function bridgeWith(options: MockBridgeOptions = {}) {
  const mock = createMockBridge(options);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  return { bridge: { ...mock, invoke } as MajarraBridge, invoke };
}
const card = (bridge: MajarraBridge, onDeny: () => void) => (
  <OfferedApprovalCard bridge={bridge} approvalId="a1" tool="Bash" command="npm publish" risk={null} onApprove={() => undefined} onDeny={onDeny} onAlwaysAllow={() => undefined} />
);

describe('Never', () => {
  it('Never is offered on a card and listed with a remove button', async () => {
    const { bridge, invoke } = bridgeWith({ alwaysOffer: SCOPE });
    const user = userEvent.setup();
    const onDeny = vi.fn();
    const { unmount } = render(card(bridge, onDeny));
    await user.click(await screen.findByRole('button', { name: en.godNever }));
    await waitFor(() => expect(onDeny).toHaveBeenCalledTimes(1));
    // For every bot, not only the one that asked.
    expect(invoke).toHaveBeenCalledWith('settings.addNeverRule', { botId: '*', scope: SCOPE });
    unmount();

    render(<NeverRulesSection bridge={bridge} />);
    const section = await screen.findByRole('region', { name: en.godNeverTitle });
    const rule = (await within(section).findAllByRole('listitem')).find((li) => li.textContent?.includes('npm publish')) as HTMLElement;
    expect(rule).toHaveTextContent(en.askRuleEveryBot);
    await user.click(within(rule).getByRole('button'));
    await waitFor(() => expect(within(section).queryByRole('listitem')).toBeNull());
    expect(within(section).getByText(en.godNeverEmpty)).toBeInTheDocument();
    // One press brings it back.
    await user.click(within(section).getByRole('button', { name: en.godUndo }));
    expect(await within(section).findByRole('listitem')).toHaveTextContent('npm publish');
  });

  it('a rule that was not saved denies nothing, and the person can choose again', async () => {
    const { bridge } = bridgeWith({ alwaysOffer: SCOPE, fail: { 'settings.addNeverRule': 'INTERNAL' } });
    const user = userEvent.setup();
    const onDeny = vi.fn();
    render(card(bridge, onDeny));
    await user.click(await screen.findByRole('button', { name: en.godNever }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godNeverNotSaved);
    expect(onDeny).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: en.approvalDeny }));
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  it('is not offered for a step main gives no scope for', async () => {
    const { bridge, invoke } = bridgeWith({});
    render(card(bridge, () => undefined));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('approval.alwaysOffer', expect.anything()));
    expect(screen.queryByRole('button', { name: en.godNever })).toBeNull();
  });

  it('the person writes one for a website', async () => {
    const { bridge, invoke } = bridgeWith();
    const user = userEvent.setup();
    render(<NeverRulesSection bridge={bridge} />);
    const form = await screen.findByRole('form', { name: en.godNeverAddTitle });
    await user.selectOptions(within(form).getByRole('combobox', { name: en.godNeverKindLabel }), 'host');
    await user.type(within(form).getByRole('textbox'), 'https://shop.example/cart{Enter}');
    expect(await screen.findByRole('listitem')).toHaveTextContent('shop.example');
    expect(invoke).toHaveBeenCalledWith('settings.addNeverRule', { botId: '*', scope: { kind: 'host', tool: '*', value: 'shop.example' } });
  });

  it('says so when they could not be loaded', async () => {
    render(<NeverRulesSection bridge={bridgeWith({ fail: { 'settings.listAllowRules': 'INTERNAL' } }).bridge} />);
    expect(await screen.findByText(en.godNeverLoadFailed)).toBeInTheDocument();
  });
});

describe('the review', () => {
  it('the switch is off until turned on', async () => {
    const { bridge, invoke } = bridgeWith();
    const user = userEvent.setup();
    render(<YesRulesSection bridge={bridge} />);
    const review = await screen.findByRole('switch', { name: en.autoReviewLabel });
    // It is about the review, so it is not there while the review is off.
    expect(screen.queryByRole('switch', { name: en.godLowLabel })).toBeNull();
    await user.click(review);
    const low = await screen.findByRole('switch', { name: en.godLowLabel });
    expect(low).not.toBeChecked();
    await user.click(low);
    await waitFor(() => expect(low).toBeChecked());
    expect(invoke).toHaveBeenLastCalledWith('settings.setAutoReview', { enabled: true, allowLow: true });
  });
});
