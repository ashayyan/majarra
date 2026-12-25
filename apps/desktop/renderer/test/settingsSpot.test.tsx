import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMockBridge } from '../src/mockBridge';
import type { MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { SETTINGS_PARTS } from '../src/palette/settingsParts';
import { SettingsScreen, type SettingsGroup } from '../src/settings/SettingsScreen';
import { useShownPart } from '../src/settings/shownPart';

// The search names the parts of Settings; choosing one has to land on it, not only on its group.

const parts = Object.entries(SETTINGS_PARTS).flatMap(([group, list]) => list.map(({ title }) => ({ group: group as SettingsGroup, title })));

describe('a part of Settings asked for by name', () => {
  it.each(parts)('$group: $title has the focus', async ({ group, title }) => {
    render(<SettingsScreen bridge={createMockBridge()} startOn={group} showAt={{ part: title }} onClose={() => {}} />);
    await waitFor(() => expect(document.activeElement?.textContent).toBe(en[title]));
    expect(document.activeElement).toHaveRole('heading');
  });

  it('a part that comes late leaves the focus where the person put it since', async () => {
    const mock = createMockBridge({ allowRules: [{ id: 'a0000000-0000-4000-8000-000000000001', botId: '*', scope: { kind: 'command', tool: '*', value: 'dir' }, effect: 'never', createdAt: '2026-12-20T00:00:00.000Z' }] });
    let let_ = () => {};
    const held = new Promise<void>((done) => (let_ = done));
    const invoke = async (channel: never, payload: never) => {
      const answer = await mock.invoke(channel, payload);
      if (channel === 'settings.listAllowRules') await held;
      return answer;
    };
    render(<SettingsScreen bridge={{ ...mock, invoke } as unknown as MajarraBridge} startOn="bots" showAt={{ ruleId: 'a0000000-0000-4000-8000-000000000001' }} onClose={() => {}} />);
    const back = screen.getByRole('button', { name: en.connBack });
    fireEvent.keyDown(back, { key: 'Tab' });
    act(() => back.focus());
    let_();
    await waitFor(() => expect(document.querySelector('[data-rule]')).not.toBeNull());
    expect(back).toHaveFocus();
  });

  describe('while the parts above it still load', () => {
    const scroll = vi.fn();
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      scroll.mockReset();
    });
    function Parts() {
      const root = useRef<HTMLDivElement>(null);
      const [above, setAbove] = useState(0);
      useShownPart(root, { ruleId: 'one' });
      return (
        <div ref={root}>
          {Array.from({ length: above }, (_, i) => (
            <p key={i}>A part above</p>
          ))}
          <p data-rule="one">The rule</p>
          <button type="button" onClick={() => setAbove(above + 1)}>
            More
          </button>
        </div>
      );
    }
    const grow = () => act(() => screen.getByRole('button', { name: 'More' }).click());

    it('stays in view, and the focus is moved once', async () => {
      Element.prototype.scrollIntoView = scroll;
      render(<Parts />);
      expect(scroll).toHaveBeenCalledTimes(1);
      const more = screen.getByRole('button', { name: 'More' });
      act(() => more.focus());
      grow();
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2));
      expect(more).toHaveFocus();
    });

    it.each(['wheel', 'pointerDown', 'keyDown'] as const)('is let go once the person does something (%s)', async (what) => {
      Element.prototype.scrollIntoView = scroll;
      render(<Parts />);
      fireEvent[what](screen.getByText('The rule'));
      grow();
      await screen.findByText('A part above');
      expect(scroll).toHaveBeenCalledTimes(1);
    });
  });
});
