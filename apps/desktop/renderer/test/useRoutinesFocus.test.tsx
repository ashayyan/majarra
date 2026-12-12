import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';
import { useRoutines } from '../src/routines/useRoutines';

/** P5-B6: routines paused or resumed from the tray show up when the window comes back. */
describe('useRoutines', () => {
  it('reads the routines again when the window gets focus', async () => {
    const mock = createMockBridge();
    const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
    const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
    const lists = () => invoke.mock.calls.filter(([c]) => c === 'routine.list').length;
    const { result } = renderHook(() => useRoutines(bridge));
    await waitFor(() => expect(result.current.routines).not.toBeNull());
    expect(lists()).toBe(1);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(lists()).toBe(2));
  });
});
