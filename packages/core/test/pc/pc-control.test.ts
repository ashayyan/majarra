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
    await pc.act('writer', { kind: 'type', text: 'hello' });
    await pc.act('writer', { kind: 'key', key: 'Ctrl+S' });
    expect(calls).toEqual(['look', 'click 10,20', 'password?', 'type hello', 'password?', 'key Ctrl+S']);
    expect(log).toEqual([
      { kind: 'start', botId: 'writer' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'look' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'click' },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'type', chars: 5 },
      { kind: 'act', botId: 'writer', exe: 'notepad', action: 'key' },
    ]);
    expect(JSON.stringify(log)).not.toContain('hello');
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

/** P4-B4: a picture of the window, only when UI Automation cannot read it. */
describe('PcControl.see (screenshot fallback)', () => {
  const THIN = 'Window "Game", 800x600.\n- title bar "Game" [0,0 800x30]\n  - button "Close" [760,0 40x30]\n- pane [0,30 800x570]\n';
  const RICH = Array.from({ length: 20 }, (_, i) => `- button "Item ${String(i)}" [0,${String(i)} 10x10]`).join('\n');

  function seeSetup(opts: { tree?: string; words?: string | null; shown?: boolean | 'unknown'; title?: string; capture?: boolean } = {}) {
    const calls: string[] = [];
    let front: PcApp = { exe: 'game.exe', title: opts.title ?? 'Game', id: '10:20' };
    let tree = opts.tree ?? THIN;
    let words: string | null = opts.words === undefined ? 'Score 1200 Play' : opts.words;
    let shown = opts.shown ?? false;
    let hold: ((signal: AbortSignal) => Promise<void>) | null = null;
    const pictures: Uint8Array[] = [];
    const driver: PcDriver = {
      foreground: async () => front,
      passwordFocused: async () => false,
      look: async () => (calls.push('look'), tree),
      click: async () => void calls.push('click'),
      type: async () => void calls.push('type'),
      key: async () => void calls.push('key'),
      ...(opts.capture !== false && {
        passwordShown: async () => {
          calls.push('shown?');
          if (shown === 'unknown') throw new Error('cannot tell');
          return shown;
        },
        capture: async (_app: PcApp, signal: AbortSignal) => {
          calls.push('capture');
          if (hold) await hold(signal);
          const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
          pictures.push(png);
          return { png, width: 640, height: 480, windowWidth: 800, windowHeight: 600, words };
        },
      }),
    };
    const log: PcLogEntry[] = [];
    const pc = new PcControl({ driver, allowedFor: () => ['game.exe'], log: (e) => log.push(e) });
    return {
      pc,
      calls,
      log,
      pictures,
      setFront: (a: PcApp) => (front = a),
      setTree: (t: string) => (tree = t),
      setWords: (w: string | null) => (words = w),
      setShown: (s: typeof shown) => (shown = s),
      setHold: (h: typeof hold) => (hold = h),
    };
  }

  it('takes a picture after a look found little, and gives the bot no screen words', async () => {
    const s = seeSetup();
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    const picture = await s.pc.see('player');
    expect(picture).toEqual({ png: new Uint8Array([137, 80, 78, 71, 1, 2, 3]), width: 640, height: 480, windowWidth: 800, windowHeight: 600 });
    expect(picture).not.toHaveProperty('words');
    expect(s.calls).toEqual(['look', 'shown?', 'capture']);
    expect(s.log.at(-1)).toEqual({ kind: 'act', botId: 'player', exe: 'game', action: 'see' });
    expect(JSON.stringify(s.log)).not.toContain('Score');
  });

  it('reads the accessibility tree first: no picture before a look, after a full one, or of another window', async () => {
    const s = seeSetup();
    s.pc.start('player');
    expect(await refusal(s.pc.see('player'))).toBe('look-first');
    s.setTree(RICH);
    await s.pc.act('player', { kind: 'look' });
    expect(await refusal(s.pc.see('player'))).toBe('look-first');
    s.setTree(THIN);
    await s.pc.act('player', { kind: 'look' });
    s.setFront({ exe: 'game.exe', title: 'Game', id: '11:20' });
    expect(await refusal(s.pc.see('player'))).toBe('look-first');
    expect(s.calls.filter((c) => c === 'capture')).toEqual([]);
  });

  it('keeps every rule of the gate: off, not allowed, closed apps', async () => {
    const s = seeSetup();
    expect(await refusal(s.pc.see('player'))).toBe('off');
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    s.setFront({ exe: 'other.exe', title: 'Other', id: '10:20' });
    expect(await refusal(s.pc.see('player'))).toBe('not-allowed');
    s.setFront({ exe: 'game.exe', title: 'Al Rajhi Bank', id: '10:20' });
    expect(await refusal(s.pc.see('player'))).toBe('closed');
    expect(s.calls).not.toContain('capture');
  });

  it('stops for the person when the title shows a sign-in, before any picture', async () => {
    const s = seeSetup({ title: 'Sign in - Game' });
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    const e = await s.pc.see('player').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PcRefusedError);
    expect((e as PcRefusedError).refusal).toEqual({ reason: 'sensitive-screen', exe: 'game', why: 'password' });
    expect((e as PcRefusedError).message).toMatch(/person/);
    expect(s.calls).not.toContain('capture');
  });

  it('stops for the person when a password field shows, or when that cannot be checked', async () => {
    for (const shown of [true, 'unknown'] as const) {
      const s = seeSetup({ shown });
      s.pc.start('player');
      await s.pc.act('player', { kind: 'look' });
      expect(await refusal(s.pc.see('player'))).toBe('sensitive-screen');
      expect(s.calls).not.toContain('capture');
    }
  });

  it('drops the picture when it shows a password or bank page, or its words could not be read', async () => {
    for (const [words, why] of [
      ['Enter your password', 'password'],
      ['Available balance 3,000 SAR', 'banking'],
      ['الرصيد المتاح', 'banking'],
      [null, 'unchecked'],
    ] as const) {
      const s = seeSetup({ words });
      s.pc.start('player');
      await s.pc.act('player', { kind: 'look' });
      const e = await s.pc.see('player').catch((x: unknown) => x);
      expect((e as PcRefusedError).refusal).toEqual({ reason: 'sensitive-screen', exe: 'game', why });
      expect([...(s.pictures[0] ?? [1])].every((b) => b === 0)).toBe(true);
      expect(s.log.at(-1)).toEqual({ kind: 'refused', botId: 'player', action: 'see', reason: 'sensitive-screen', exe: 'game' });
    }
  });

  it('says so when this computer cannot take pictures', async () => {
    const s = seeSetup({ capture: false });
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    expect(await refusal(s.pc.see('player'))).toBe('no-picture');
  });

  it('the kill switch during a picture drops it', async () => {
    const s = seeSetup();
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    s.setHold(async () => {
      s.pc.killSwitch();
    });
    expect(await refusal(s.pc.see('player'))).toBe('stopped');
    expect([...(s.pictures[0] ?? [1])].every((b) => b === 0)).toBe(true);
  });

  it('forgets the thin look when control ends', async () => {
    const s = seeSetup();
    s.pc.start('player');
    await s.pc.act('player', { kind: 'look' });
    s.pc.stop('player');
    s.pc.start('player');
    expect(await refusal(s.pc.see('player'))).toBe('look-first');
  });
});

describe('PcControl.open (P4-Q1)', () => {
  function withOpen(opens: (exe: string, signal: AbortSignal) => Promise<PcApp | null>, allowed: Record<string, string[]> = { writer: ['notepad.exe', 'keepass.exe'] }) {
    const opened: string[] = [];
    const driver: PcDriver = {
      foreground: async () => null,
      passwordFocused: async () => false,
      look: async () => '',
      click: async () => undefined,
      type: async () => undefined,
      key: async () => undefined,
      open: async (exe, signal) => {
        opened.push(exe);
        return opens(exe, signal);
      },
    };
    const log: PcLogEntry[] = [];
    const pc = new PcControl({ driver, allowedFor: (id) => allowed[id] ?? [], log: (e) => log.push(e) });
    return { pc, opened, log };
  }
  const notepad: PcApp = { id: '1:2', exe: 'Notepad.exe', title: 'Untitled - Notepad' };

  it('opens an allowed app and answers the app in front', async () => {
    const { pc, opened, log } = withOpen(async () => notepad);
    pc.start('writer');
    await expect(pc.open('writer', 'Notepad.exe')).resolves.toEqual(notepad);
    expect(opened).toEqual(['notepad.exe']);
    expect(log).toContainEqual({ kind: 'act', botId: 'writer', exe: 'notepad', action: 'open' });
  });

  it('opens nothing while off, for an app not allowed, a closed app, or a name with a folder', async () => {
    const { pc, opened } = withOpen(async () => notepad);
    expect(await refusal(pc.open('writer', 'notepad.exe'))).toBe('off');
    pc.start('writer');
    expect(await refusal(pc.open('writer', 'calc.exe'))).toBe('not-allowed');
    expect(await refusal(pc.open('writer', 'keepass.exe'))).toBe('closed');
    expect(await refusal(pc.open('writer', 'C:\\Windows\\notepad.exe'))).toBe('bad-action');
    expect(await refusal(pc.open('writer', 'notepad'))).toBe('bad-action');
    expect(opened).toEqual([]);
  });

  it('refuses when another app, or none, is in front after opening', async () => {
    let front: PcApp | null = { id: '3:4', exe: 'explorer.exe', title: 'Files' };
    const { pc } = withOpen(async () => front);
    pc.start('writer');
    expect(await refusal(pc.open('writer', 'notepad.exe'))).toBe('not-opened');
    front = null;
    expect(await refusal(pc.open('writer', 'notepad.exe'))).toBe('not-opened');
  });

  it('says so when this computer cannot open apps', async () => {
    const driver: PcDriver = {
      foreground: async () => null,
      passwordFocused: async () => false,
      look: async () => '',
      click: async () => undefined,
      type: async () => undefined,
      key: async () => undefined,
    };
    const pc = new PcControl({ driver, allowedFor: () => ['notepad.exe'] });
    pc.start('writer');
    expect(await refusal(pc.open('writer', 'notepad.exe'))).toBe('no-open');
  });

  it('the kill switch while an app opens refuses it', async () => {
    const { pc } = withOpen(
      (_exe, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(notepad), { once: true });
        }),
    );
    pc.start('writer');
    const opening = pc.open('writer', 'notepad.exe');
    pc.killSwitch();
    expect(await refusal(opening)).toBe('stopped');
  });
});

describe('PcControl in God mode (2026-12-17)', () => {
  function godSetup() {
    let god = true;
    const front: PcApp = { exe: 'C:\\Apps\\spotify.exe', title: 'Spotify' };
    let inFront: PcApp = front;
    const driver: PcDriver = {
      foreground: async () => inFront,
      passwordFocused: async () => false,
      look: async () => 'tree',
      click: async () => undefined,
      type: async () => undefined,
      key: async () => undefined,
      open: async (exe) => ({ exe, title: exe === 'bitwarden.exe' ? 'Bitwarden' : 'App' }),
    };
    const pc = new PcControl({ driver, allowedFor: () => [], everyApp: () => god });
    return { pc, setGod: (on: boolean) => (god = on), setFront: (a: PcApp) => (inFront = a) };
  }

  it('starts with no app allowed, and reaches an app that is not on the allow list', async () => {
    const { pc } = godSetup();
    pc.start('bot');
    await expect(pc.act('bot', { kind: 'look' })).resolves.toBe('tree');
    await expect(pc.open('bot', 'spotify.exe')).resolves.toMatchObject({ exe: 'spotify.exe' });
  });

  it('keeps its own window closed, where the person answers what a bot asks', async () => {
    const { pc, setFront } = godSetup();
    pc.start('bot');
    setFront({ exe: 'Majarra.exe', title: 'Majarra' });
    await expect(pc.act('bot', { kind: 'click', x: 1, y: 1 })).rejects.toMatchObject({ refusal: { reason: 'own-window' } });
    await expect(pc.open('bot', 'majarra.exe')).rejects.toMatchObject({ refusal: { reason: 'own-window' } });
    expect(await pc.spot('bot', { x: 1, y: 1 })).toBeNull();
  });

  it('still keeps password managers, banking apps and security settings closed', async () => {
    const { pc, setFront } = godSetup();
    pc.start('bot');
    expect(await refusal(pc.open('bot', 'bitwarden.exe'))).toBe('closed');
    setFront({ exe: 'alrajhi.exe', title: 'Al Rajhi' });
    expect(await refusal(pc.act('bot', { kind: 'look' }))).toBe('closed');
    setFront({ exe: 'SecHealthUI.exe', title: 'Windows Security' });
    expect(await refusal(pc.act('bot', { kind: 'click', x: 1, y: 1 })))
      .toBe('closed');
  });

  it('once God mode ends, an app not on the list is refused again, and the kill switch ends control', async () => {
    const { pc, setGod } = godSetup();
    pc.start('bot');
    setGod(false);
    expect(await refusal(pc.act('bot', { kind: 'look' }))).toBe('not-allowed');
    setGod(true);
    pc.killSwitch();
    expect(await refusal(pc.act('bot', { kind: 'look' }))).toBe('off');
  });
});
