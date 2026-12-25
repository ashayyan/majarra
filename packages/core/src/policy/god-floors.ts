import { closedApp } from '../pc/pc-control.js';
import { actionClassFor, floorFor, godScan, type ApprovalCall } from './approval-policy.js';
import { connectorTool, toolWords } from './connector-policy.js';
import { ownDataTool, writtenCells } from './own-tools.js';

/**
 * What God mode refuses whatever the time left or the cap: turning off antivirus, the firewall,
 * Windows security or updates; password managers, banking apps and security settings; passwords,
 * keys and the engines' own token files; a card number typed anywhere; trades and crypto; wiping a
 * disk or a home; and Majarra's own data. The last two are found by the command judge.
 */
export type GodFloor = 'security_off' | 'locked_app' | 'credential' | 'card_number' | 'trade' | 'wipe' | 'own_app';

const SECURITY_OFF: readonly RegExp[] = [
  /\b(set|add|remove)-mppreference\b/,
  /\b(disableantispyware|disablerealtimemonitoring|disableantivirus|tamperprotection)\b/,
  /\bnetsh\b[^\n]*\b(advfirewall|firewall)\b/,
  /\b(set|disable|remove|new)-netfirewall\w*/,
  /policies\/microsoft\/(windows defender|windowsfirewall)|windowsupdate\/au\b|\bnoautoupdate\b/,
  /\bufw\s+disable\b|\bsetenforce\s+0\b|\bspctl\s+--master-disable\b|\bcsrutil\s+disable\b/,
  /\bsystemctl\s+(stop|disable|mask)\s+(ufw|firewalld|apparmor|unattended-upgrades|clamav\w*)\b/,
  /\b(uninstall|remove-\w+|msiexec\s+\/x)\b[^\n]*\b(defender|antivirus|anti-virus|malwarebytes|norton|mcafee|kaspersky|bitdefender|eset|avast|avg|sophos|webroot|trend ?micro|windows security)\b/,
];
const SECURITY_SERVICES = /\b(windefend|wuauserv|usosvc|waasmedicsvc|wscsvc|mpssvc|securityhealthservice|sense|wdnissvc|wdfilter|wdboot)\b/;
const SERVICE_OFF = /\b(stop|disable|disabled|config|delete|mask|kill|taskkill|remove|uninstall|startuptype)\b/;

const TRADE_WORDS = new Set([
  'trade',
  'trades',
  'trading',
  'broker',
  'brokerage',
  'stock',
  'stocks',
  'crypto',
  'cryptocurrency',
  'bitcoin',
  'ethereum',
  'btc',
  'eth',
  'usdt',
  'usdc',
  'solana',
  'swap',
  'bet',
  'betting',
  'wager',
  'forex',
]);
const TRADE_HOSTS =
  /(^|\.)(binance|coinbase|kraken|bybit|okx|kucoin|bitget|gate|crypto|robinhood|etoro|webull|interactivebrokers|schwab|fidelity|tdameritrade|polymarket|kalshi|derayah|alrajhi-capital|alrajhicapital|sab-invest|tadawul|uniswap|metamask|plus500|ig|oanda|xm)\.[a-z.]+$/;

const LAUNCH = /\b(start-process|saps|start|open|invoke-item|ii|explorer(?:\.exe)?)\s+["']?([^\s"';&|]+)/g;

function hostOf(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** A run of 13 to 19 digits, spaces or dashes between them allowed, that passes the Luhn check. */
export function holdsCardNumber(value: string): boolean {
  for (const m of value.matchAll(/\d(?:[ -]?\d){12,18}/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** The apps a command or an open names that stay closed (password managers, banking, security settings). */
function namesLockedApp(call: ApprovalCall, strings: readonly { key: string; value: string }[]): boolean {
  for (const { key, value } of strings) {
    const names: string[] = [];
    if (/^(app|exe|program)$/i.test(key)) names.push(value);
    for (const m of value.matchAll(/[A-Za-z0-9._-]+\.exe\b/gi)) names.push(m[0]);
    if (godScan.isShell(call.tool) || godScan.isCommandKey(key)) {
      for (const m of value.toLowerCase().matchAll(LAUNCH)) if (m[2] !== undefined) names.push(m[2]);
    }
    if (names.some((exe) => closedApp({ exe, title: '' }) !== null)) return true;
  }
  return false;
}

/** The floor this call hits in God mode, or null. Pure. */
export function godFloorFor(call: ApprovalCall): GodFloor | null {
  if (ownDataTool(call.tool)) return null;
  if (call.input !== undefined && floorFor(call, []) === 'credential') return 'credential';
  const cls = actionClassFor(call, null)?.cls;
  if (cls === 'password') return 'credential';
  const connector = connectorTool(call.tool);
  if (connector && toolWords(connector.name).some((w) => TRADE_WORDS.has(w))) return 'trade';
  const everything = godScan.strings(call.input);
  // What our own writers put in a cell is not a page to open or a command.
  const strings = writtenCells(call.tool) === null ? everything : godScan.strings(call.input, writtenCells(call.tool));
  for (const { value } of strings) {
    const host = hostOf(value);
    if (host !== null && TRADE_HOSTS.test(host)) return 'trade';
  }
  for (const { value } of strings) {
    const f = godScan.flat(value);
    if (SECURITY_OFF.some((re) => re.test(f))) return 'security_off';
    if (SECURITY_SERVICES.test(f) && SERVICE_OFF.test(f)) return 'security_off';
  }
  if (namesLockedApp(call, strings)) return 'locked_app';
  if (everything.some(({ value }) => holdsCardNumber(value))) return 'card_number';
  return null;
}
