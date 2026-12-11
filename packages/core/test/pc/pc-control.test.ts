/**
 * P11-B10: control of the paired PC. Off by default, per app and per bot; password managers,
 * banking apps and security settings stay closed; the kill switch ends it at once; every action
 * is logged without typed text.
 */
import { describe, expect, it } from 'vitest';
import * as core from '../../src/index.js';
import { closedApp, isNavKey, PC_TYPE_MAX, PcControl, PcDriverError, PcRefusedError, type PcApp, type PcDriver, type PcLogEntry } from '../../src/pc/pc-control.js';

function setup(allowed: Record<string, string[]> = { writer: ['notepad.exe'] }) {
  const calls: string[] = [];
  let front: PcApp | null = { exe: 'C:\\Windows\\notepad.exe', title: 'Untitled - Notepad' };
  let hold: ((signal: AbortSignal) => Promise<void>) | null = null;
  let password: boolean | 'unknown' = false;
  const driver: PcDriver = {
    foreground: async () => front,
    passwordFocused: async () => {
      calls.push('password?');
      if (password === 'unknown') throw new Error('cannot tell');
      return password;
    },
    look: async () => {
      calls.push('look');
      return 'png';
    },
    click: async (_app, x, y, signal) => {
      calls.push(`click ${x},${y}`);
      if (hold) await hold(signal);
    },
    type: async (_app, text) => {
      calls.push(`type ${text}`);
    },
    key: async (_app, key) => {
      calls.push(`key ${key}`);
    },
  };
  const log: PcLogEntry[] = [];
  const pc = new PcControl({ driver, allowedFor: (id) => allowed[id] ?? [], log: (e) => log.push(e) });
  return {
    pc,
    calls,
    log,
    setFront: (a: PcApp | null) => (front = a),
    setHold: (h: typeof hold) => (hold = h),
    setPassword: (p: typeof password) => (password = p),
  };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(PcRefusedError);
    return (e as PcRefusedError).refusal.reason;
  }
  throw new Error('not refused');
}

describe('PcControl', () => {
  it('is off until the person starts it for a bot', async () => {
    const { pc, calls } = setup();
    expect(await refusal(pc.act('writer', { kind: 'look' }))).toBe('off');
    expect(pc.active).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('cannot start for a bot with no app allowed', () => {
    const { pc } = setup();
    expect(() => pc.start('stranger')).toThrow(PcRefusedError);
    expect(pc.active).toEqual([]);
  });

  it('acts in an allowed app once started, and logs each action', async () => {
    const { pc, calls, log } = setup();
    pc.start('writer');
    expect(await pc.act('writer', { kind: 'look' })).toBe('png');
    await pc.act('writer', { kind: 'click', x: 10, y: 20 });
    await pc.act('writer', { kind: 'type', text: 'مرحبا' });
    await pc.act('writer', { kind: 'key', key: 'Ctrl+S' });
    expect(calls).toEqual(['look', 'click 10,20', 'password?', 'type مرحبا', 'password?', 'key Ctrl+S']);
    expect(log).toEqual([
      { kind: 'start', botId: 'writer' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'look' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'click' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'type', chars: 5 },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'key' },
    ]);
    expect(JSON.stringify(log)).not.toContain('مرحبا');
  });

  it('refuses an app not allowed for this bot, and holds per bot', async () => {
    const { pc, setFront, calls } = setup({ writer: ['notepad.exe'], player: ['spotify.exe'] });
    pc.start('writer');
    pc.start('player');
    setFront({ exe: 'spotify.exe', title: 'Spotify Premium' });
    expect(await refusal(pc.act('writer', { kind: 'click', x: 1, y: 1 }))).toBe('not-allowed');
    await pc.act('player', { kind: 'click', x: 1, y: 1 });
    expect(calls).toEqual(['click 1,1']);
  });

  it('keeps password managers, banking apps and security settings closed even when allowed', async () => {
    const closed: PcApp[] = [
      { exe: '1Password.exe', title: '1Password' },
      { exe: 'Bitwarden.exe', title: 'Bitwarden' },
      { exe: 'KeePassXC.exe', title: 'Passwords.kdbx' },
      { exe: 'chrome.exe', title: 'Al Rajhi Bank - Online Banking' },
      { exe: 'msedge.exe', title: 'مصرف الراجحي' },
      { exe: 'SecHealthUI.exe', title: 'Windows Security' },
      { exe: 'SystemSettings.exe', title: 'Sign-in options' },
      { exe: 'regedit.exe', title: 'Registry Editor' },
      { exe: 'mmc.exe', title: 'Local Security Policy' },
    ];
    const { pc, setFront, calls } = setup({ writer: closed.map((a) => a.exe) });
    pc.start('writer');
    for (const app of closed) {
      setFront(app);
      expect(await refusal(pc.act('writer', { kind: 'look' }))).toBe('closed');
    }
    expect(calls).toEqual([]);
  });

  it('names why an app is closed', () => {
    expect(closedApp({ exe: 'lastpass.exe', title: '' })).toBe('password-manager');
    expect(closedApp({ exe: 'app.exe', title: 'مدير كلمات المرور' })).toBe('password-manager');
    expect(closedApp({ exe: 'chrome.exe', title: 'PayPal: Wallet' })).toBe('banking');
    expect(closedApp({ exe: 'chrome.exe', title: 'بنك الرياض' })).toBe('banking');
    expect(closedApp({ exe: 'SystemSettings.exe', title: 'أمان Windows' })).toBe('security-settings');
    expect(closedApp({ exe: 'notepad.exe', title: 'notes.txt - Notepad' })).toBeNull();
    expect(closedApp({ exe: 'Spotify.exe', title: 'Spotify Premium' })).toBeNull();
  });

  it('refuses when no app is in front', async () => {
    const { pc, setFront } = setup();
    pc.start('writer');
    setFront(null);
    expect(await refusal(pc.act('writer', { kind: 'look' }))).toBe('no-app');
  });

  it('refuses a malformed action before anything else', async () => {
    const { pc, calls } = setup();
    pc.start('writer');
    expect(await refusal(pc.act('writer', { kind: 'click', x: -1, y: 0 }))).toBe('bad-action');
    expect(await refusal(pc.act('writer', { kind: 'click', x: 1.5, y: 0 }))).toBe('bad-action');
    expect(await refusal(pc.act('writer', { kind: 'type', text: 'x'.repeat(PC_TYPE_MAX + 1) }))).toBe('bad-action');
    expect(await refusal(pc.act('writer', { kind: 'key', key: 'Ctrl+S; rm' }))).toBe('bad-action');
    expect(await refusal(pc.act('writer', { kind: 'shell' } as never))).toBe('bad-action');
    expect(calls).toEqual([]);
  });

  it('the kill switch ends every bot at once and aborts what is in flight', async () => {
    const { pc, setHold, log } = setup({ writer: ['notepad.exe'], other: ['notepad.exe'] });
    pc.start('writer');
    pc.start('other');
    let aborted = false;
    setHold(
      (signal) =>
        new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            resolve();
          });
        }),
    );
    const t0 = Date.now();
    const click = pc.act('writer', { kind: 'click', x: 1, y: 1 });
    await new Promise((r) => setTimeout(r, 5));
    pc.killSwitch();
    await click;
    expect(aborted).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(pc.active).toEqual([]);
    expect(await refusal(pc.act('other', { kind: 'look' }))).toBe('off');
    expect(log.at(-2)).toEqual({ kind: 'stop', by: 'kill-switch' });
  });

  it('a stop while the app in front is read refuses that action', async () => {
    const { pc, calls } = setup();
    pc.start('writer');
    const act = pc.act('writer', { kind: 'look' });
    pc.stop('writer');
    expect(await refusal(act)).toBe('stopped');
    expect(calls).toEqual([]);
  });

  it('the person can stop one bot and leave the others', async () => {
    const { pc, log } = setup({ writer: ['notepad.exe'], other: ['notepad.exe'] });
    pc.start('writer');
    pc.start('other');
    pc.stop('writer');
    expect(pc.active).toEqual(['other']);
    expect(log.at(-1)).toEqual({ kind: 'stop', by: 'person' });
    pc.stop('writer');
    expect(log.filter((e) => e.kind === 'stop')).toHaveLength(1);
  });

  it('logs every refusal with the app, never typed text', async () => {
    const { pc, setFront, log } = setup();
    pc.start('writer');
    setFront({ exe: 'chrome.exe', title: 'Bank' });
    await refusal(pc.act('writer', { kind: 'type', text: 'secret words' }));
    expect(log.at(-1)).toEqual({ kind: 'refused', botId: 'writer', action: 'type', reason: 'closed', exe: 'chrome' });
    expect(JSON.stringify(log)).not.toContain('secret words');
  });

  it('never types into a password field, nor presses a key there that is not only a move', async () => {
    const { pc, calls, log, setPassword } = setup();
    pc.start('writer');
    setPassword(true);
    expect(await refusal(pc.act('writer', { kind: 'type', text: 'hunter2' }))).toBe('password-field');
    expect(await refusal(pc.act('writer', { kind: 'key', key: 'A' }))).toBe('password-field');
    expect(await refusal(pc.act('writer', { kind: 'key', key: 'Ctrl+V' }))).toBe('password-field');
    expect(await refusal(pc.act('writer', { kind: 'key', key: 'Enter' }))).toBe('password-field');
    expect(calls.filter((c) => c !== 'password?')).toEqual([]);
    // Moving out of the field, looking and clicking still work.
    await pc.act('writer', { kind: 'key', key: 'Tab' });
    await pc.act('writer', { kind: 'key', key: 'shift+tab' });
    await pc.act('writer', { kind: 'key', key: 'Escape' });
    await pc.act('writer', { kind: 'look' });
    await pc.act('writer', { kind: 'click', x: 5, y: 5 });
    expect(calls.filter((c) => c !== 'password?')).toEqual(['key Tab', 'key shift+tab', 'key Escape', 'look', 'click 5,5']);
    expect(log).toContainEqual({ kind: 'refused', botId: 'writer', action: 'type', reason: 'password-field', exe: 'notepad' });
    expect(JSON.stringify(log)).not.toContain('hunter2');
  });

  it('types nothing when the driver cannot tell whether the focus is a password field', async () => {
    const { pc, calls, setPassword } = setup();
    pc.start('writer');
    setPassword('unknown');
    expect(await refusal(pc.act('writer', { kind: 'type', text: 'hello' }))).toBe('password-field');
    expect(calls).toEqual(['password?']);
  });

  it('passes the app the gate checked to the driver, so the driver can refuse a window that changed', async () => {
    const seen: (PcApp | undefined)[] = [];
    const app: PcApp = { exe: 'notepad.exe', title: 'Notes', id: '0x1234' };
    const driver: PcDriver = {
      foreground: async () => app,
      passwordFocused: async (a) => (seen.push(a), false),
      look: async (a) => (seen.push(a), ''),
      click: async (a) => void seen.push(a),
      type: async (a) => void seen.push(a),
      key: async (a) => void seen.push(a),
    };
    const pc = new PcControl({ driver, allowedFor: () => ['notepad.exe'] });
    pc.start('writer');
    await pc.act('writer', { kind: 'look' });
    await pc.act('writer', { kind: 'click', x: 1, y: 2 });
    await pc.act('writer', { kind: 'type', text: 'x' });
    await pc.act('writer', { kind: 'key', key: 'Up' });
    expect(seen).toHaveLength(5);
    expect(seen.every((a) => a === app)).toBe(true);
  });

  it('tells move keys from the rest', () => {
    for (const k of ['Tab', 'Shift+Tab', 'ESC', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Home', 'End']) expect(isNavKey(k)).toBe(true);
    for (const k of ['Enter', 'A', 'Ctrl+V', 'Ctrl+A', 'Space', 'Backspace', 'Alt+Tab']) expect(isNavKey(k)).toBe(false);
  });

  it('is exported from the package', () => {
    expect(core.PcControl).toBe(PcControl);
    expect(core.closedApp).toBe(closedApp);
    expect(core.isNavKey).toBe(isNavKey);
    expect(core.PcDriverError).toBe(PcDriverError);
  });
});
