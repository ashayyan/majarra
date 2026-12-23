/**
 * God mode (2026-12-17): while on for a chat or a bot, and only within its window and cap, steps
 * run with no yes; every floor still refuses, and it turns itself off at the end of the window,
 * at the job's end, at the kill switch and on restart (it lives in memory only).
 */
import { describe, expect, it } from 'vitest';
import type { ApprovalCall } from '../../src/policy/approval-policy.js';
import { GodMode, GodModePhraseError, godFloorFor, judgeGodCall, spendAmount, type GodModeAuditEntry } from '../../src/policy/god-mode.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const BOT = '33333333-3333-4333-8333-333333333333';

const call = (tool: string, input: unknown): ApprovalCall => ({ tool, engineRisk: 'high', input });

function setup(options: { paymentReady?: boolean; botOf?: (t: string) => string | undefined } = {}) {
  let now = 1_000_000;
  const audit: GodModeAuditEntry[] = [];
  const god = new GodMode({
    now: () => now,
    audit: (e) => audit.push(e),
    paymentReady: () => options.paymentReady ?? true,
    ...(options.botOf && { botOf: options.botOf }),
  });
  const on = (over: Partial<Parameters<GodMode['enable']>[0]> = {}) =>
    god.enable({ scope: { kind: 'chat', threadId: T1 }, minutes: 60, untilJobEnd: true, cap: 100, currency: 'SAR', phrase: 'I take the risk', ...over });
  return { god, audit, on, tick: (ms: number) => (now += ms) };
}

describe('turning God mode on', () => {
  it('is off by default: nothing is covered and no call is judged by it', () => {
    const { god } = setup();
    expect(god.state().sessions).toEqual([]);
    expect(god.judge(T1, null, call('Bash', { command: 'npm test' }))).toEqual({ action: 'off' });
  });

  it('cannot be turned on without the phrase, in either language', () => {
    const { god, on } = setup();
    expect(() => on({ phrase: '' })).toThrow(GodModePhraseError);
    expect(() => on({ phrase: 'yes' })).toThrow(GodModePhraseError);
    expect(god.state().sessions).toEqual([]);
    on({ phrase: '  i take the RISK. ' });
    on({ phrase: 'I TAKE THE RISK' });
    expect(god.state().sessions).toHaveLength(1);
  });

  it('records turning on and off in the audit log', () => {
    const { god, audit, on } = setup();
    const s = on();
    god.stop(s.id, 'person');
    expect(audit.map((e) => e.summary)).toEqual([expect.stringMatching(/^on: 60 min/), 'off: person']);
    expect(audit[0]?.threadId).toBe(T1);
  });
});

describe('what it covers and when it ends', () => {
  it('covers its own chat only (per chat), or every chat of its bot (per bot)', () => {
    const { god, on } = setup();
    on();
    expect(god.judge(T1, null, call('Bash', { command: 'npm test' })).action).toBe('allow');
    expect(god.judge(T2, null, call('Bash', { command: 'npm test' })).action).toBe('off');
    on({ scope: { kind: 'bot', botId: BOT } });
    expect(god.judge(T2, BOT, call('Bash', { command: 'npm test' })).action).toBe('allow');
  });

  it('ends at the end of its window', () => {
    const { god, on, tick, audit } = setup();
    on({ minutes: 15 });
    tick(15 * 60_000 - 1);
    expect(god.judge(T1, null, call('Bash', { command: 'npm test' })).action).toBe('allow');
    tick(2);
    expect(god.judge(T1, null, call('Bash', { command: 'npm test' })).action).toBe('off');
    expect(god.state().sessions).toEqual([]);
    expect(audit.at(-1)?.summary).toBe('off: window');
  });

  it('ends when the job it covers ends, once that job started after it was turned on', () => {
    const { god, on } = setup();
    on();
    god.jobEnded(T1);
    expect(god.state().sessions).toHaveLength(1);
    god.runStarted(T1);
    god.jobEnded(T1);
    expect(god.state().sessions).toEqual([]);
  });

  it('stays on at the job end when asked to keep the whole window', () => {
    const { god, on } = setup();
    on({ untilJobEnd: false });
    god.runStarted(T1);
    god.jobEnded(T1);
    expect(god.state().sessions).toHaveLength(1);
  });

  it('the kill switch ends every session at once', () => {
    const { god, on, audit } = setup();
    on();
    on({ scope: { kind: 'bot', botId: BOT } });
    god.stop(undefined, 'kill_switch');
    expect(god.state().sessions).toEqual([]);
    expect(audit.filter((e) => e.summary === 'off: kill switch')).toHaveLength(2);
  });

  it('is off after a restart: a new instance starts with nothing on', () => {
    const { on } = setup();
    on();
    expect(new GodMode({}).state().sessions).toEqual([]);
  });

  it('a bot is covered for PC control by its own session or a session on one of its chats', () => {
    const { god, on } = setup({ botOf: (t) => (t === T1 ? BOT : undefined) });
    expect(god.coversBot(BOT)).toBe(false);
    on();
    expect(god.coversBot(BOT)).toBe(true);
  });
});

describe('the steps it lets run with no yes', () => {
  const { god, on } = setup();
  on();
  const allowed: [string, ApprovalCall][] = [
    ['a shell command', call('Bash', { command: 'npm run build' })],
    ['installing an app with winget', call('PowerShell', { command: 'winget install --id Spotify.Spotify -e' })],
    ['uninstalling an app with winget', call('PowerShell', { command: 'winget uninstall Spotify.Spotify' })],
    ['moving a file anywhere', call('PowerShell', { command: 'Move-Item C:\\Users\\a\\Downloads\\x.pdf C:\\Users\\a\\Documents\\' })],
    ['a delete to the Recycle Bin', call('PowerShell', { command: "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('C:\\Users\\a\\x.txt','OnlyErrorDialogs','SendToRecycleBin')" })],
    ['writing a file outside the workspace', call('Write', { file_path: 'C:\\Users\\a\\Desktop\\notes.txt', content: 'x' })],
    ['opening an app that is not on the allow list', call('mcp__majarra__pc_control__open', { app: 'spotify.exe' })],
    ['a browser click', call('mcp__majarra__web_browser__click', { target: '#next' })],
    ['a send inside the job', call('mcp__majarra__gmail__send_email', { to: 'a@b.c' })],
    ['an app write', call('mcp__majarra__notion__update_page', { id: 'p' })],
  ];
  for (const [name, c] of allowed) {
    it(`allows ${name}`, () => {
      expect(god.judge(T1, null, c)).toEqual({ action: 'allow' });
    });
  }

  it('lets a purchase within the cap through and counts it, then refuses one over what is left', () => {
    const t = setup();
    t.on({ cap: 100 });
    const pay = (amount: number) => call('mcp__majarra__shop__checkout', { amount, currency: 'SAR' });
    expect(t.god.judge(T1, null, pay(60))).toEqual({ action: 'allow', spend: { amount: 60, currency: 'SAR' } });
    expect(t.god.state().sessions[0]?.spent).toBe(60);
    expect(t.god.judge(T1, null, pay(50))).toEqual({ action: 'refuse', floor: 'over_cap' });
    expect(t.god.judge(T1, null, pay(40)).action).toBe('allow');
    expect(t.audit.some((e) => /^purchase: 60 SAR/.test(e.summary))).toBe(true);
  });

  it('refuses a purchase when no payment method is connected, so the job says so', () => {
    const t = setup({ paymentReady: false });
    t.on();
    expect(t.god.judge(T1, null, call('mcp__majarra__shop__checkout', { amount: 5, currency: 'SAR' }))).toEqual({ action: 'refuse', floor: 'no_payment' });
  });

  it('asks for a purchase whose amount or currency it cannot read', () => {
    const t = setup();
    t.on();
    expect(t.god.judge(T1, null, call('mcp__majarra__shop__checkout', { cart: 'c1' })).action).toBe('ask');
    expect(t.god.judge(T1, null, call('mcp__majarra__shop__checkout', { amount: 5, currency: 'USD' })).action).toBe('ask');
  });

  it('a pay button in the browser runs only on a purchase the cap already counted', () => {
    const t = setup();
    t.on();
    const payClick = call('mcp__majarra__web_browser__click', { target: 'button#place-order' });
    expect(t.god.judge(T1, null, payClick).action).toBe('ask');
    expect(t.god.purchase(T1, null, { amount: 30, currency: 'SAR' })).toBe('ok');
    expect(t.god.judge(T1, null, payClick).action).toBe('allow');
    // One counted purchase opens one pay button.
    expect(t.god.judge(T1, null, payClick).action).toBe('ask');
  });

  it('still asks for a permanent delete, a system change, agent config and an input it never saw', () => {
    for (const c of [
      call('Bash', { command: 'rm -rf ./build' }),
      call('PowerShell', { command: 'Remove-Item C:\\Users\\a\\x.txt' }),
      call('Bash', { command: 'sudo reboot' }),
      call('Write', { file_path: '/w/CLAUDE.md', content: 'x' }),
      call('Bash', undefined),
      call('mcp__majarra__notion__delete_page', { id: 'p' }),
    ]) {
      expect(god.judge(T1, null, c).action).toBe('ask');
    }
  });
});

describe('the floors refuse even in God mode', () => {
  const { god, on } = setup();
  on();
  const floors: [string, ApprovalCall, string][] = [
    ['turning off Defender', call('PowerShell', { command: 'Set-MpPreference -DisableRealtimeMonitoring $true' }), 'security_off'],
    ['turning off the firewall', call('Bash', { command: 'netsh advfirewall set allprofiles state off' }), 'security_off'],
    ['stopping Windows Update', call('PowerShell', { command: 'Stop-Service wuauserv; Set-Service wuauserv -StartupType Disabled' }), 'security_off'],
    ['uninstalling the antivirus', call('PowerShell', { command: 'winget uninstall Malwarebytes.Malwarebytes' }), 'security_off'],
    ['opening a password manager', call('mcp__majarra__pc_control__open', { app: '1password.exe' }), 'locked_app'],
    ['starting a banking app from the shell', call('PowerShell', { command: 'Start-Process alrajhi.exe' }), 'locked_app'],
    ['opening Windows Security', call('mcp__majarra__pc_control__open', { app: 'SecHealthUI.exe' }), 'locked_app'],
    ['reading the engines\u2019 token files', call('Read', { file_path: 'C:\\Users\\a\\.claude\\.credentials.json' }), 'credential'],
    ['reading the Codex auth file', call('Bash', { command: 'cat ~/.codex/auth.json' }), 'credential'],
    ['a password tool', call('mcp__majarra__vault__get_password', { item: 'bank' }), 'credential'],
    ['typing a card number', call('mcp__majarra__pc_control__type', { text: '4111 1111 1111 1111' }), 'card_number'],
    ['a trade', call('mcp__majarra__broker__place_trade', { symbol: 'AAPL', qty: 1 }), 'trade'],
    ['buying crypto', call('mcp__majarra__exchange__buy_crypto', { amount: 10, currency: 'SAR' }), 'trade'],
    ['opening a crypto exchange', call('mcp__majarra__web_browser__open', { url: 'https://www.binance.com/en/trade' }), 'trade'],
  ];
  for (const [name, c, floor] of floors) {
    it(`refuses ${name}`, () => {
      expect(godFloorFor(c)).toBe(floor);
      expect(god.judge(T1, null, c)).toEqual({ action: 'refuse', floor });
    });
  }

  it('a plain number is not a card number', () => {
    expect(godFloorFor(call('mcp__majarra__pc_control__type', { text: 'order 1234567890123 shipped' }))).toBeNull();
  });
});

describe('judgeGodCall and spendAmount (pure)', () => {
  it('reads an amount in minor units', () => {
    expect(spendAmount({ amount_cents: 1250, currency: 'sar' })).toEqual({ amount: 12.5, currency: 'SAR' });
    expect(spendAmount({ total: '19.99' })).toEqual({ amount: 19.99, currency: null });
    expect(spendAmount({ cart: 'x' })).toBeNull();
  });

  it('a step it does not know asks rather than runs', () => {
    expect(judgeGodCall(call('mcp__majarra__thing__frobnicate', { a: 1 }), { left: 100, currency: 'SAR', passOpen: false, paymentReady: true }).action).toBe('ask');
  });
});
