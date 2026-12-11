/**
 * Control of the paired PC (P11-B10): the gate every screen, mouse and keyboard action of a bot
 * passes. It is off by default and holds per bot: a bot acts only in the apps the person allowed
 * for that bot, and only while the person has started it. Some apps stay closed whatever was
 * allowed: password managers, banking apps and the system's security settings. The kill switch
 * stops it at once, and every action, done or refused, goes to the log without any typed text.
 *
 * The driver that clicks and types (packages/uia, P4-B1) sits behind PcDriver, so this gate is
 * the same for the real one and the tests.
 */

/** An app as the PC reports it: its program file and its window's title. */
export interface PcApp {
  /** The program's file name, such as `notepad.exe`. */
  readonly exe: string;
  readonly title: string;
  /**
   * The window the driver found in front, as only the driver reads it. Each action names it, so
   * the driver can refuse when another window came to the front after the gate checked this one.
   */
  readonly id?: string;
}

export type PcAction =
  | { readonly kind: 'look' }
  | { readonly kind: 'click'; readonly x: number; readonly y: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly key: string };

/**
 * Clicks and types on the PC (P4-B1's driver). Each action names the app the gate checked, and
 * goes only to that app's window while it is still in front.
 */
export interface PcDriver {
  /** The app in front, which every action goes to; null when none can be read. */
  foreground(): Promise<PcApp | null>;
  /** Whether the keyboard focus in that app is a password field. Throws when it cannot tell. */
  passwordFocused(app: PcApp, signal: AbortSignal): Promise<boolean>;
  /** What the app shows, as text: its controls, their words and where they are in the window. */
  look(app: PcApp, signal: AbortSignal): Promise<string>;
  /** A click at a point in pixels from the app window's top left corner. */
  click(app: PcApp, x: number, y: number, signal: AbortSignal): Promise<void>;
  type(app: PcApp, text: string, signal: AbortSignal): Promise<void>;
  key(app: PcApp, key: string, signal: AbortSignal): Promise<void>;
}

/**
 * The driver could not do a step. Its message is written for the bot, and says nothing that
 * came from the screen.
 */
export class PcDriverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PcDriverError';
  }
}

export type PcClosedReason = 'password-manager' | 'banking' | 'security-settings';

export type PcRefusal =
  | { readonly reason: 'off' }
  | { readonly reason: 'stopped' }
  | { readonly reason: 'no-app' }
  | { readonly reason: 'not-allowed'; readonly exe: string }
  | { readonly reason: 'closed'; readonly exe: string; readonly why: PcClosedReason }
  | { readonly reason: 'password-field'; readonly exe: string }
  | { readonly reason: 'bad-action' };

export type PcLogEntry =
  | { readonly kind: 'start'; readonly botId: string }
  | { readonly kind: 'act'; readonly botId: string; readonly exe: string; readonly action: PcAction['kind']; readonly chars?: number }
  | { readonly kind: 'refused'; readonly botId: string; readonly action: PcAction['kind']; readonly reason: PcRefusal['reason']; readonly exe?: string }
  | { readonly kind: 'stop'; readonly by: 'person' | 'kill-switch' };

export class PcRefusedError extends Error {
  readonly refusal: PcRefusal;
  constructor(refusal: PcRefusal) {
    super(refusalWords(refusal));
    this.name = 'PcRefusedError';
    this.refusal = refusal;
  }
}

function refusalWords(r: PcRefusal): string {
  switch (r.reason) {
    case 'off':
      return 'Control of the PC is off. The person turns it on for this bot.';
    case 'stopped':
      return 'The person stopped control of the PC.';
    case 'no-app':
      return 'No app is in front, so nothing was done.';
    case 'not-allowed':
      return `${r.exe} is not one of the apps the person allowed for this bot. Ask them to allow it.`;
    case 'closed':
      return `${r.exe} stays closed to bots (${r.why.replace(/-/g, ' ')}). The person does this step.`;
    case 'password-field':
      return 'The cursor is in a password field, or Majarra could not check that it is not. The person types passwords, so nothing was typed.';
    case 'bad-action':
      return 'That action is not one the PC control takes.';
  }
}

/** Longest text a bot may type in one action. */
export const PC_TYPE_MAX = 5_000;
/** Longest key name, such as `Ctrl+S`. */
export const PC_KEY_MAX = 32;
/** Furthest a click may land, in pixels, on either axis. */
export const PC_COORD_MAX = 100_000;

/**
 * Keys that only move the cursor or leave a field. These are the only keys pressed while the
 * focus is in a password field, so a bot cannot spell or paste a password one key at a time.
 */
const NAV_KEYS = new Set(['tab', 'shift+tab', 'escape', 'esc', 'up', 'down', 'left', 'right', 'home', 'end']);

/** Whether a key only moves the cursor or leaves a field, such as Tab or Escape. */
export function isNavKey(key: string): boolean {
  return NAV_KEYS.has(key.toLowerCase());
}

const PASSWORD_MANAGERS = new Set([
  '1password',
  'agilebits',
  'bitwarden',
  'keepass',
  'keepassxc',
  'lastpass',
  'dashlane',
  'nordpass',
  'enpass',
  'roboform',
  'keeper',
  'protonpass',
  'credentialuibroker',
]);

const SECURITY_EXES = new Set(['securityhealthhost', 'securityhealthsystray', 'sechealthui', 'regedit', 'regedt32', 'gpedit', 'secpol', 'mmc', 'useraccountcontrolsettings', 'consent', 'bitlockerwizard', 'bitlockerwizardelev', 'netplwiz', 'lusrmgr']);

/** Window titles of the system's own security pages, in English and Arabic. */
const SECURITY_TITLE = /\b(windows security|virus (?:&|and) threat protection|firewall|bitlocker|credential manager|user account control|sign-in options|windows hello|security settings)\b|أمان windows|أمن windows|جدار الحماية|إدارة بيانات الاعتماد|خيارات تسجيل الدخول|التحكم في حساب المستخدم|إعدادات الأمان/i;

/** Banks and money apps by their window's words, in English and Arabic. */
const BANKING_TITLE = /\b(bank|banking|online banking|wallet|paypal|stc pay|urpay|alinma|al rajhi|alrajhi|riyad bank|snb|sabb)\b|بنك|مصرف|مصرفي|الراجحي|الإنماء|محفظة/i;
const BANKING_EXE = /bank|wallet|paypal|stcpay|urpay|alinma|alrajhi|rajhi/i;

const base = (exe: string): string =>
  exe
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '')
    .replace(/\.(exe|msc|cpl)$/, '');

/** Why an app stays closed to bots whatever was allowed, or null when it does not. */
export function closedApp(app: PcApp): PcClosedReason | null {
  const name = base(app.exe);
  const title = app.title.normalize('NFKC');
  if (PASSWORD_MANAGERS.has(name) || /password manager|مدير كلمات المرور/i.test(title)) return 'password-manager';
  for (const pm of PASSWORD_MANAGERS) if (name.startsWith(pm)) return 'password-manager';
  if (SECURITY_EXES.has(name) || SECURITY_TITLE.test(title)) return 'security-settings';
  if (BANKING_EXE.test(name) || BANKING_TITLE.test(title)) return 'banking';
  return null;
}

/** An action's own shape, checked before the app is even asked. */
function actionOk(action: PcAction): boolean {
  switch (action.kind) {
    case 'look':
      return true;
    case 'click':
      return [action.x, action.y].every((n) => Number.isInteger(n) && n >= 0 && n <= PC_COORD_MAX);
    case 'type':
      return typeof action.text === 'string' && action.text.length <= PC_TYPE_MAX;
    case 'key':
      return typeof action.key === 'string' && action.key.length > 0 && action.key.length <= PC_KEY_MAX && /^[A-Za-z0-9+]+$/.test(action.key);
    default:
      return false;
  }
}

export interface PcControlOptions {
  readonly driver: PcDriver;
  /** The program files the person allowed for this bot (off by default: none). */
  readonly allowedFor: (botId: string) => readonly string[];
  readonly log?: (entry: PcLogEntry) => void;
}

export class PcControl {
  readonly #driver: PcDriver;
  readonly #allowedFor: (botId: string) => readonly string[];
  readonly #log: (entry: PcLogEntry) => void;
  /** The bots the person started, each with the signal its actions run under. */
  readonly #running = new Map<string, AbortController>();

  constructor(options: PcControlOptions) {
    this.#driver = options.driver;
    this.#allowedFor = options.allowedFor;
    this.#log = options.log ?? (() => undefined);
  }

  /** The bots that hold control now, for the visible bar. */
  get active(): readonly string[] {
    return [...this.#running.keys()];
  }

  /** The person starts control for a bot. Refused when no app is allowed for it. */
  start(botId: string): void {
    if (this.#running.has(botId)) return;
    if (this.#allowed(botId).size === 0) throw new PcRefusedError({ reason: 'off' });
    this.#running.set(botId, new AbortController());
    this.#log({ kind: 'start', botId });
  }

  /**
   * One action by a bot, to the app in front. Checked in order: the action's shape, control on
   * for this bot, an app in front, that app not closed, that app allowed for this bot, and, before
   * typing or a key that is not only a move, that the focus is not a password field.
   */
  async act(botId: string, action: PcAction): Promise<string | undefined> {
    if (!actionOk(action)) this.#refuse(botId, action, { reason: 'bad-action' });
    const run = this.#running.get(botId);
    if (!run) this.#refuse(botId, action, { reason: 'off' });
    const app = await this.#driver.foreground();
    if (run.signal.aborted || this.#running.get(botId) !== run) this.#refuse(botId, action, { reason: 'stopped' });
    if (app === null) this.#refuse(botId, action, { reason: 'no-app' });
    const exe = base(app.exe);
    const why = closedApp(app);
    if (why !== null) this.#refuse(botId, action, { reason: 'closed', exe, why });
    if (!this.#allowed(botId).has(exe)) this.#refuse(botId, action, { reason: 'not-allowed', exe });
    if (action.kind === 'type' || (action.kind === 'key' && !isNavKey(action.key))) {
      // Fail closed: when the driver cannot tell, nothing is typed.
      const password = await this.#driver.passwordFocused(app, run.signal).catch(() => true);
      if (run.signal.aborted || this.#running.get(botId) !== run) this.#refuse(botId, action, { reason: 'stopped' });
      if (password) this.#refuse(botId, action, { reason: 'password-field', exe });
    }
    this.#log({ kind: 'act', botId, exe, action: action.kind, ...(action.kind === 'type' && { chars: action.text.length }) });
    switch (action.kind) {
      case 'look':
        return this.#driver.look(app, run.signal);
      case 'click':
        await this.#driver.click(app, action.x, action.y, run.signal);
        return undefined;
      case 'type':
        await this.#driver.type(app, action.text, run.signal);
        return undefined;
      case 'key':
        await this.#driver.key(app, action.key, run.signal);
        return undefined;
    }
  }

  /** The person ends control for one bot, or for every bot when none is named. */
  stop(botId?: string): void {
    this.#end(botId, 'person');
  }

  /** The kill switch: every bot's control ends now, and actions in flight are aborted. */
  killSwitch(): void {
    this.#end(undefined, 'kill-switch');
  }

  #end(botId: string | undefined, by: 'person' | 'kill-switch'): void {
    const ids = botId === undefined ? [...this.#running.keys()] : this.#running.has(botId) ? [botId] : [];
    if (ids.length === 0) return;
    for (const id of ids) {
      this.#running.get(id)?.abort();
      this.#running.delete(id);
    }
    this.#log({ kind: 'stop', by });
  }

  #allowed(botId: string): Set<string> {
    return new Set(this.#allowedFor(botId).map(base).filter((e) => e.length > 0));
  }

  #refuse(botId: string, action: PcAction, refusal: PcRefusal): never {
    this.#log({
      kind: 'refused',
      botId,
      action: action.kind,
      reason: refusal.reason,
      ...((refusal.reason === 'closed' || refusal.reason === 'not-allowed' || refusal.reason === 'password-field') && { exe: refusal.exe }),
    });
    throw new PcRefusedError(refusal);
  }
}
