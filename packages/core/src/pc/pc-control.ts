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

import { spotIn, type ScreenSpot, type SpotOf } from './screen-spot.js';
import { sensitiveScreen, treeIsThin, type PcPicture, type PcShot, type SensitiveScreen } from './screen-picture.js';

export type PcAction =
  | { readonly kind: 'look' }
  | { readonly kind: 'see' }
  | { readonly kind: 'click'; readonly x: number; readonly y: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'open'; readonly exe: string };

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
  /**
   * P4-B4: whether the window shows a password field anywhere, not only in focus. Throws when it
   * cannot tell. Absent on a driver that cannot take pictures.
   */
  passwordShown?(app: PcApp, signal: AbortSignal): Promise<boolean>;
  /**
   * P4-B4: a picture of the app's window, in memory only, with the words read from it. Absent on a
   * driver that cannot take pictures.
   */
  capture?(app: PcApp, signal: AbortSignal): Promise<PcShot>;
  /**
   * P4-Q1: start an app by its program file (`notepad.exe`), as Windows' Run box would find it,
   * and bring its window to the front. Answers the app then in front, or null when none is.
   * Absent on a driver that cannot start apps.
   */
  open?(exe: string, signal: AbortSignal): Promise<PcApp | null>;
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
  | { readonly reason: 'look-first' }
  | { readonly reason: 'no-picture' }
  | { readonly reason: 'no-open' }
  | { readonly reason: 'not-opened'; readonly exe: string }
  | { readonly reason: 'sensitive-screen'; readonly exe: string; readonly why: SensitiveScreen | 'unchecked' }
  | { readonly reason: 'own-window' }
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
    case 'look-first':
      return 'Look at the app first. A picture is only for a window whose controls Majarra cannot read, and only right after a look at that window.';
    case 'no-picture':
      return 'This computer cannot take pictures of apps.';
    case 'no-open':
      return 'This computer cannot open apps for a bot. Ask the person to open it and bring it to the front.';
    case 'not-opened':
      return `${r.exe} did not come to the front, so nothing more was done. Ask the person to bring it to the front, then look again.`;
    case 'sensitive-screen':
      return r.why === 'unchecked'
        ? 'Majarra could not check the window for a password field or a bank page, so no picture was kept. Stop here and tell the person: they do this step.'
        : `The window shows ${r.why === 'password' ? 'a password field or a sign-in' : 'a bank or card page'}, so no picture was kept. Stop here and tell the person: they do this step.`;
    case 'own-window':
      return "Majarra's own window stays closed to bots. The person does this step.";
    case 'bad-action':
      return 'That action is not one the PC control takes.';
  }
}

/** Longest text a bot may type in one action. */
export const PC_TYPE_MAX = 5_000;
/** Longest key name, such as `Ctrl+S`. */
export const PC_KEY_MAX = 32;
/** A program file a bot may open: a bare file name, no folder, ending in .exe (as shared/pc.ts keeps them). */
export const PC_EXE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,95}\.exe$/;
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

/** Majarra's own program: what the person answers there is for the person alone. */
const OWN_EXE = 'majarra';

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
    case 'see':
      return true;
    case 'click':
      return [action.x, action.y].every((n) => Number.isInteger(n) && n >= 0 && n <= PC_COORD_MAX);
    case 'type':
      return typeof action.text === 'string' && action.text.length <= PC_TYPE_MAX;
    case 'key':
      return typeof action.key === 'string' && action.key.length > 0 && action.key.length <= PC_KEY_MAX && /^[A-Za-z0-9+]+$/.test(action.key);
    case 'open':
      return typeof action.exe === 'string' && PC_EXE.test(action.exe);
    default:
      return false;
  }
}

export interface PcControlOptions {
  readonly driver: PcDriver;
  /** The program files the person allowed for this bot (off by default: none). */
  readonly allowedFor: (botId: string) => readonly string[];
  readonly log?: (entry: PcLogEntry) => void;
  /**
   * God mode (2026-12-17): while it covers the bot, every app is allowed, not only the list.
   * Password managers, banking apps and security settings stay closed whatever this says.
   */
  readonly everyApp?: (botId: string) => boolean;
}

export class PcControl {
  readonly #driver: PcDriver;
  readonly #allowedFor: (botId: string) => readonly string[];
  readonly #log: (entry: PcLogEntry) => void;
  readonly #everyApp: (botId: string) => boolean;
  /** The bots the person started, each with the signal its actions run under. */
  readonly #running = new Map<string, AbortController>();
  /** P4-B4: per bot, the window whose last look was thin, the only one it may take a picture of. */
  readonly #thin = new Map<string, string>();

  constructor(options: PcControlOptions) {
    this.#driver = options.driver;
    this.#allowedFor = options.allowedFor;
    this.#log = options.log ?? (() => undefined);
    this.#everyApp = options.everyApp ?? (() => false);
  }

  /** The bots that hold control now, for the visible bar. */
  get active(): readonly string[] {
    return [...this.#running.keys()];
  }

  /** The person starts control for a bot. Refused when no app is allowed for it (God mode allows every app). */
  start(botId: string): void {
    if (this.#running.has(botId)) return;
    if (this.#allowed(botId).size === 0 && !this.#everyApp(botId)) throw new PcRefusedError({ reason: 'off' });
    this.#running.set(botId, new AbortController());
    this.#log({ kind: 'start', botId });
  }

  /**
   * One action by a bot, to the app in front. Checked in order: the action's shape, control on
   * for this bot, an app in front, that app not closed, that app allowed for this bot, and, before
   * typing or a key that is not only a move, that the focus is not a password field.
   */
  async act(botId: string, action: Exclude<PcAction, { kind: 'see' | 'open' }>): Promise<string | undefined> {
    const { app, exe, run } = await this.#gate(botId, action);
    if (action.kind === 'type' || (action.kind === 'key' && !isNavKey(action.key))) {
      // Fail closed: when the driver cannot tell, nothing is typed.
      const password = await this.#driver.passwordFocused(app, run.signal).catch(() => true);
      this.#stillOn(botId, run, action);
      if (password) this.#refuse(botId, action, { reason: 'password-field', exe });
    }
    this.#log({ kind: 'act', botId, exe, action: action.kind, ...(action.kind === 'type' && { chars: action.text.length }) });
    switch (action.kind) {
      case 'look': {
        const text = await this.#driver.look(app, run.signal);
        if (app.id !== undefined && treeIsThin(text)) this.#thin.set(botId, app.id);
        else this.#thin.delete(botId);
        return text;
      }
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

  /**
   * What stands at a point of the app in front, or has its focus, read now (God mode, before a
   * step is judged). It does nothing in the app; null when the bot may not look there.
   */
  async spot(botId: string, at: SpotOf): Promise<ScreenSpot | null> {
    const run = this.#running.get(botId);
    if (!run) return null;
    const app = await this.#driver.foreground();
    if (app === null || base(app.exe) === OWN_EXE || closedApp(app) !== null || !this.#mayUse(botId, base(app.exe))) return null;
    const text = await this.#driver.look(app, run.signal);
    return run.signal.aborted ? null : spotIn(text, base(app.exe), at);
  }

  /**
   * P4-B4: a picture of the app in front, the fallback when UI Automation cannot read it. The
   * gate's rules hold, and more: only right after a look at that same window found little; not
   * when the window's title, any field in it, or the words read from the picture show a password
   * field, a sign-in or a bank page; and not when those words could not be read. A picture that
   * is not kept is wiped. The words read from it never leave this method.
   */
  async see(botId: string): Promise<PcPicture> {
    const action: PcAction = { kind: 'see' };
    const { app, exe, run } = await this.#gate(botId, action);
    const passwordShown = this.#driver.passwordShown?.bind(this.#driver);
    const capture = this.#driver.capture?.bind(this.#driver);
    if (!passwordShown || !capture) this.#refuse(botId, action, { reason: 'no-picture' });
    if (app.id === undefined || this.#thin.get(botId) !== app.id) this.#refuse(botId, action, { reason: 'look-first' });
    const byTitle = sensitiveScreen(app.title);
    if (byTitle !== null) this.#refuse(botId, action, { reason: 'sensitive-screen', exe, why: byTitle });
    // Fail closed: when the driver cannot tell, no picture is taken.
    const shown = await passwordShown(app, run.signal).catch(() => true);
    this.#stillOn(botId, run, action);
    if (shown) this.#refuse(botId, action, { reason: 'sensitive-screen', exe, why: 'password' });
    const shot = await capture(app, run.signal);
    const drop = (refusal: PcRefusal): never => {
      shot.png.fill(0);
      this.#refuse(botId, action, refusal);
    };
    if (run.signal.aborted || this.#running.get(botId) !== run) drop({ reason: 'stopped' });
    if (shot.words === null) drop({ reason: 'sensitive-screen', exe, why: 'unchecked' });
    const byWords = sensitiveScreen(shot.words ?? '');
    if (byWords !== null) drop({ reason: 'sensitive-screen', exe, why: byWords });
    this.#log({ kind: 'act', botId, exe, action: 'see' });
    return { png: shot.png, width: shot.width, height: shot.height, windowWidth: shot.windowWidth, windowHeight: shot.windowHeight };
  }

  /**
   * P4-Q1: open one of the apps the person allowed for this bot and bring it to the front. Checked
   * before anything starts: the name's shape, control on for this bot, the app not closed (by its
   * program file) and allowed for this bot. The app then in front must be that one, and not one
   * that stays closed by its window's title.
   */
  async open(botId: string, exe: string): Promise<PcApp> {
    const action: PcAction = { kind: 'open', exe };
    if (!actionOk(action)) this.#refuse(botId, action, { reason: 'bad-action' });
    const run = this.#running.get(botId);
    if (!run) this.#refuse(botId, action, { reason: 'off' });
    const name = base(exe);
    if (name === OWN_EXE) this.#refuse(botId, action, { reason: 'own-window' });
    const why = closedApp({ exe, title: '' });
    if (why !== null) this.#refuse(botId, action, { reason: 'closed', exe: name, why });
    if (!this.#mayUse(botId, name)) this.#refuse(botId, action, { reason: 'not-allowed', exe: name });
    const open = this.#driver.open?.bind(this.#driver);
    if (!open) this.#refuse(botId, action, { reason: 'no-open' });
    this.#log({ kind: 'act', botId, exe: name, action: 'open' });
    const app = await open(`${name}.exe`, run.signal);
    this.#stillOn(botId, run, action);
    if (app === null || base(app.exe) !== name) this.#refuse(botId, action, { reason: 'not-opened', exe: name });
    const closed = closedApp(app);
    if (closed !== null) this.#refuse(botId, action, { reason: 'closed', exe: name, why: closed });
    this.#thin.delete(botId);
    return app;
  }

  /**
   * The checks every action passes, in order: the action's shape, control on for this bot, an
   * app in front, that app not closed, and that app allowed for this bot.
   */
  async #gate(botId: string, action: PcAction): Promise<{ app: PcApp; exe: string; run: AbortController }> {
    if (!actionOk(action)) this.#refuse(botId, action, { reason: 'bad-action' });
    const run = this.#running.get(botId);
    if (!run) this.#refuse(botId, action, { reason: 'off' });
    const app = await this.#driver.foreground();
    this.#stillOn(botId, run, action);
    if (app === null) this.#refuse(botId, action, { reason: 'no-app' });
    const exe = base(app.exe);
    if (exe === OWN_EXE) this.#refuse(botId, action, { reason: 'own-window' });
    const why = closedApp(app);
    if (why !== null) this.#refuse(botId, action, { reason: 'closed', exe, why });
    if (!this.#mayUse(botId, exe)) this.#refuse(botId, action, { reason: 'not-allowed', exe });
    return { app, exe, run };
  }

  #stillOn(botId: string, run: AbortController, action: PcAction): void {
    if (run.signal.aborted || this.#running.get(botId) !== run) this.#refuse(botId, action, { reason: 'stopped' });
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
      this.#thin.delete(id);
    }
    this.#log({ kind: 'stop', by });
  }

  /** The app is on the bot's list, or God mode covers the bot. Closed apps are checked before this. */
  #mayUse(botId: string, exe: string): boolean {
    return this.#everyApp(botId) || this.#allowed(botId).has(exe);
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
      ...((refusal.reason === 'closed' || refusal.reason === 'not-allowed' || refusal.reason === 'password-field' || refusal.reason === 'sensitive-screen') && {
        exe: refusal.exe,
      }),
    });
    throw new PcRefusedError(refusal);
  }
}
