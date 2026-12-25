import { describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '../src/log.js';
import { KILL_SWITCH_ACCELERATOR, createStopAll, registerKillSwitch, stopParts, type GlobalShortcutLike } from '../src/kill-switch.js';

/** Stand-in for Electron's globalShortcut: remembers what is registered and can fire it. */
class FakeShortcuts implements GlobalShortcutLike {
  readonly registered = new Map<string, () => void>();
  accept = true;
  register(accelerator: string, callback: () => void): boolean {
    if (!this.accept) return false;
    this.registered.set(accelerator, callback);
    return true;
  }
  unregister(accelerator: string): void {
    this.registered.delete(accelerator);
  }
  press(accelerator: string): void {
    this.registered.get(accelerator)?.();
  }
}

describe('kill switch global hotkey (P1-B7)', () => {
  it('uses the same chord as the in-app keymap (Ctrl+Shift+., Cmd on macOS)', () => {
    expect(KILL_SWITCH_ACCELERATOR).toBe('CommandOrControl+Shift+.');
  });

  it('registers the hotkey and runs stop-all when it is pressed, window focused or not', () => {
    const shortcuts = new FakeShortcuts();
    const stopAll = vi.fn(async () => ({ stopped: 1 }));
    registerKillSwitch({ globalShortcut: shortcuts, stopAll, log: () => undefined });
    expect([...shortcuts.registered.keys()]).toEqual([KILL_SWITCH_ACCELERATOR]);
    shortcuts.press(KILL_SWITCH_ACCELERATOR);
    expect(stopAll).toHaveBeenCalledTimes(1);
  });

  it('the returned function unregisters it (quit)', () => {
    const shortcuts = new FakeShortcuts();
    const unregister = registerKillSwitch({ globalShortcut: shortcuts, stopAll: async () => ({ stopped: 0 }), log: () => undefined });
    unregister();
    expect(shortcuts.registered.size).toBe(0);
  });

  it('logs, and does not throw, when another app holds the chord', () => {
    const shortcuts = new FakeShortcuts();
    shortcuts.accept = false;
    const logs: LogEntry[] = [];
    const unregister = registerKillSwitch({ globalShortcut: shortcuts, stopAll: async () => ({ stopped: 0 }), log: (e) => logs.push(e) });
    expect(logs).toEqual([{ event: 'kill-switch-hotkey-unavailable', accelerator: KILL_SWITCH_ACCELERATOR }]);
    expect(() => unregister()).not.toThrow();
  });

  it('logs, and does not throw, when registering throws (bad accelerator, app not ready)', () => {
    const logs: LogEntry[] = [];
    const throwing: GlobalShortcutLike = {
      register: () => {
        throw new Error('nope');
      },
      unregister: () => {
        throw new Error('nope');
      },
    };
    const unregister = registerKillSwitch({ globalShortcut: throwing, stopAll: async () => ({ stopped: 0 }), log: (e) => logs.push(e) });
    expect(logs).toEqual([{ event: 'kill-switch-hotkey-unavailable', accelerator: KILL_SWITCH_ACCELERATOR }]);
    expect(() => unregister()).not.toThrow();
  });
});

describe('createStopAll', () => {
  it('stops through the orchestrator and logs only the count', async () => {
    const logs: LogEntry[] = [];
    const stopAll = createStopAll({ stopAll: async () => ({ stopped: 3 }) }, (e) => logs.push(e));
    await expect(stopAll()).resolves.toEqual({ stopped: 3 });
    expect(logs).toEqual([{ event: 'kill-switch', stopped: 3 }]);
  });

  it('never rejects', async () => {
    const logs: LogEntry[] = [];
    const stopAll = createStopAll({ stopAll: () => Promise.reject(new Error('secret path /home/x')) }, (e) => logs.push(e));
    await expect(stopAll()).resolves.toEqual({ stopped: 0 });
    expect(logs).toEqual([{ event: 'kill-switch-failed' }]);
  });
});

describe('stopParts', () => {
  it('goals stop before the replies, every part is told, and the count is of goals and replies', async () => {
    const order: string[] = [];
    const say = (name: string, stopped = 0) => () => {
      order.push(name);
      return Promise.resolve({ stopped });
    };
    const parts = stopParts({
      jobs: { cancelAll: () => (order.push('goals'), 2) },
      ends: [say('god mode'), say('side questions')],
      pc: { stop: say('pc') },
      terminals: { killAll: say('terminals') },
      browsers: say('browsers'),
      orchestrator: { stopAll: say('replies', 3) },
    });
    await expect(parts.stopAll()).resolves.toEqual({ stopped: 5 });
    expect(order).toEqual(['goals', 'god mode', 'side questions', 'pc', 'terminals', 'browsers', 'replies']);
  });

  it('a part that fails holds nothing else up', async () => {
    const boom = (): never => {
      throw new Error('boom');
    };
    const stopAll = vi.fn(async () => ({ stopped: 1 }));
    const parts = stopParts({ jobs: { cancelAll: boom }, ends: [boom], pc: { stop: boom }, terminals: { killAll: () => Promise.reject(new Error('stuck')) }, orchestrator: { stopAll } });
    await expect(parts.stopAll()).resolves.toEqual({ stopped: 1 });
  });
});
