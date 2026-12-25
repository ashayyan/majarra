import { floorFor } from './approval-policy.js';
import { Unreadable, type Arg, type Shell, type Sought } from './command-parse.js';
import type { Kind } from './command-table.js';

/**
 * Where a path of a command leads (God mode): in the job folder, in a temp folder, or on something
 * that is never touched. Every path is looked at twice, as it is written and as it is after its
 * links were followed, and the worse answer counts.
 */

export interface JudgePlace {
  readonly kind: 'pc' | 'server';
  readonly shell: Shell;
  readonly home: string;
  /** The job folder, a whole path. */
  readonly folder: string;
  readonly temp: readonly string[];
  /** What is Majarra's own there: its folders, and the names and numbers of its processes. */
  readonly ownApp: readonly string[];
}

export interface ScriptReader {
  /** A text file up to 256 KB. */
  read(path: string): Promise<{ text: string; hash: string } | { problem: 'missing' | 'too_big' | 'binary' }>;
  /**
   * The same path after every link in it is followed, step by step as the system does it (`..`
   * after a link leaves the link's target). For something that is not there yet: its nearest
   * folder that is, and the rest as given. Null when it cannot be told.
   */
  real(path: string): Promise<string | null>;
}

export interface Spot {
  /** The path as written and with its links followed: whole, `/` between the parts, lower case on Windows. */
  readonly keys: readonly string[];
  /** For the reader: whole, as written. */
  readonly path: string;
  /** For a copy: the file itself, behind every link. */
  readonly real: string;
  /** A pattern under `keys`; `wide` when it can stand for everything in there. */
  readonly pattern: 'none' | 'some' | 'wide';
  /** The parts of that pattern, from the first one with a wildcard on. */
  readonly parts?: readonly string[];
  /** Every file under the folder that has all of these names. */
  readonly found?: readonly Sought[];
}

const GLOB = /[*?[]/;
/** Files and folders with keys or passwords, to hold a pattern against. */
const SECRET_NAMES =
  '.env .env.local .env.production .ssh .aws .azure .kube .gnupg .netrc .npmrc .pypirc .pgpass .docker .claude .claude.json .codex .grok .gemini .vault-token .my.cnf .git-credentials id_rsa id_ed25519 id_ecdsa authorized_keys shadow sudoers credentials server.key server.pem login.keyring rclone.conf oauth_creds.json .credentials'.split(
    ' ',
  );
/**
 * The engines' own folders are closed as a whole, whatever their files are called: Majarra never
 * looks in there, so it does not name what lies in them. These stand for any sign-in in there,
 * with any ending: `standsFor` leaves the ending off.
 */
const ENGINE_SECRETS = '.grok .gemini .claude .codex'.split(' ').flatMap((folder) => ['auth', 'credentials', '.credentials'].map((name) => `${folder}/${name}`));
const SIGN_IN = /(^|\/)(auth|\.?credentials)$/;
/** The ending of a data file, or a pattern that can be one. */
const DATA_ENDING = /\.(json|(j(so?)?)?[*?[][^./]*)$/i;
/** The same with their folders, under the home and under the root. */
const HOME_SECRETS =
  '.ssh/id_rsa .aws/credentials .kube/config .docker/config.json .grok/auth.json .gemini/oauth_creds.json .cursor/auth.json .config/cursor/auth.json .config/github-copilot/apps.json .config/github-copilot/hosts.json .config/gh/hosts.yml .config/gcloud/credentials.db .config/op/config .config/rclone/rclone.conf .local/share/opencode/auth.json .local/share/keyrings/login.keyring .terraform.d/credentials.tfrc.json .netrc .npmrc .pypirc .pgpass .git-credentials .vault-token .my.cnf .claude.json .gnupg/pubring.kbx .azure/msal_token_cache.json .password-store/x.gpg .config/Bitwarden/data.json .config/1Password/settings/settings.json .config/keepassxc/keepassxc.ini .electrum/wallets/default_wallet .bitcoin/wallet.dat .ethereum/keystore/x .config/Exodus/exodus.wallet/seed.seco Library/Keychains/login.keychain-db'.split(
    ' ',
  );
/** The same on Windows. */
const PC_SECRETS = [
  'AppData/Roaming/GitHub CLI/hosts.yml',
  'AppData/Roaming/gcloud/credentials.db',
  'AppData/Roaming/Bitwarden/data.json',
  'AppData/Roaming/Electrum/wallets/default_wallet',
  'AppData/Roaming/Exodus/exodus.wallet/seed.seco',
  'AppData/Roaming/Bitcoin/wallet.dat',
  'AppData/Roaming/Ethereum/keystore/x',
  'AppData/Local/1Password/data/1password.sqlite',
  ...['Local', 'Roaming'].flatMap((part) => ['Credentials/x', 'Protect/x', 'Vault/x'].map((store) => `AppData/${part}/Microsoft/${store}`)),
];
/** Folders of browsers and mail programs, each with a profile for every person who uses it. */
const PROFILES = [
  ...'.mozilla/firefox .thunderbird .config/google-chrome .config/chromium .config/microsoft-edge .config/BraveSoftware .config/vivaldi .config/opera snap/firefox/common/.mozilla snap/chromium/common/chromium .var/app'.split(' '),
  ...['Google/Chrome', 'Microsoft/Edge', 'BraveSoftware', 'Chromium', 'Vivaldi'].map((name) => `AppData/Local/${name}/User Data`),
  ...['Mozilla/Firefox/Profiles', 'Thunderbird/Profiles', 'Opera Software'].map((name) => `AppData/Roaming/${name}`),
  ...['Google/Chrome', 'Microsoft Edge', 'BraveSoftware', 'Firefox/Profiles', 'Chromium'].map((name) => `Library/Application Support/${name}`),
];
const IN_PROFILES = /mozilla|firefox|thunderbird|chrom|edge|brave|vivaldi|opera|\.var\/app/i;
/** The files of a profile that hold passwords and sign-ins. */
const PROFILE_FILES = ['Default/Login Data', 'Default/Cookies', 'x.default/logins.json', 'x.default/key4.db', 'x.default/cookies.sqlite'];
const ROOT_SECRETS =
  '/etc/shadow /etc/sudoers /etc/kubernetes/admin.conf /etc/wireguard/wg0.conf /etc/ssl/private/x.key /etc/letsencrypt/live/x/privkey.pem /etc/letsencrypt/archive/x/privkey1.pem /etc/mysql/debian.cnf /proc/1/environ /proc/self/environ'.split(' ');
const PC_ROOT_SECRETS = ['C:/Windows/System32/config/SAM'];
/** Files with keys that lie in a project, wherever that is. */
const PROJECT_SECRETS = '.env .env.local .env.production id_rsa id_ed25519 id_ecdsa server.key server.pem'.split(' ');
/** The home of a person of this computer, or the folder of all of them. */
const HOMES = /^(\/root|\/(?:home|users)(?:\/[^/]+)?|[a-z]:\/users(?:\/[^/]+)?)(?=\/|$)/i;
const INSTALLED = /(^|\/)(node_modules|site-packages|dist-packages)(\/|$)/;
const BIN_FOLDER = /(^|\/)(s?bin|\.?v?env[^/]*\/scripts)$/;

function isSecret(path: string): boolean {
  return floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: withoutExamples(path) } }, []) === 'credential';
}
/** `.env.example` and its like hold names, not values. */
export const withoutExamples = (text: string): string => text.replace(/\.env\.(example|sample|template)(?![\w.-])/gi, 'env-example');
/** The file of a project that holds its keys, named from the project's own folder. */
const ENV_NAME = /(?<![\w/\\~.*-])(\.\/)?\.env(\.[\w-]+)*(?![\w/\\*?[{-])/g;
export const isEnvName = (text: string): boolean => text.replace(ENV_NAME, '') === '' && text !== '';
/** Without the words that only name such a file, and without a look at a certificate or a new key: what each step does with them is judged by itself. */
export const withoutNames = (text: string): string => text.replace(ENV_NAME, 'env').replace(/\b(openssl\s+x509|ssh-keygen\s+-t)\s[^|;&<>$`\n]*/g, 'x');
/** Text that names a file with keys or passwords, or a program that shows them. */
export const namesSecret = (text: string): boolean => floorFor({ tool: 'Bash', engineRisk: 'high', input: { command: withoutExamples(text) } }, []) === 'credential';

/** The text of a glob as a pattern for one name. */
function globRegExp(glob: string): RegExp {
  const source = glob.replace(/\[[!^]?[^\]]*\]|[*?]|[^*?[]+|\[/g, (part) => (part === '*' ? '.*' : part === '?' ? '.' : part.length > 1 && part.startsWith('[') ? part.replace(/^\[!/, '[^').replace(/\\/g, '\\\\') : part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  try {
    return new RegExp(`^${source}$`, 'i');
  } catch {
    throw new Unreadable('a pattern');
  }
}

/** Whether a pattern can stand for this name; for a sign-in also when only its ending differs. */
function standsFor(glob: string, name: string): boolean {
  if (globRegExp(glob).test(name)) return true;
  const stem = glob.replace(DATA_ENDING, '');
  return stem !== glob && stem !== '' && SIGN_IN.test(name) && globRegExp(stem).test(name);
}

/** No system opens a longer one. */
const PATH_MAX = 4_096;

export class Paths {
  readonly windows: boolean;
  readonly #place: JudgePlace;
  readonly #reader: ScriptReader;
  readonly #real = new Map<string, Promise<string | null>>();
  readonly #known = new Map<string, readonly string[]>();
  #folders: Promise<readonly string[]> | null = null;

  constructor(place: JudgePlace, reader: ScriptReader) {
    this.#place = place;
    this.#reader = reader;
    this.windows = /^([A-Za-z]:|\\\\)/.test(place.folder);
  }

  /** A whole path with `/` between its parts, `..` still in it; null when that cannot be told. */
  whole(text: string, cwd: string, shell: Shell): string | null {
    let t = text.replace(/^file:\/\/(localhost)?/i, '');
    if (t === '') return null;
    if (!this.windows) return t.startsWith('/') ? t : `${cwd}/${t}`;
    t = t
      .replace(/^(microsoft\.powershell\.core\\)?filesystem::/i, '')
      .replace(/\\/g, '/')
      .replace(/^\/{1,2}[?.]\/+unc\//i, '//')
      .replace(/^\/{1,2}[?.]\/+(?=[a-z]:)/i, '');
    if (/^\/{1,2}[?.]\//.test(t)) return `/dev/${t.replace(/^\/+[?.]\/+/, '')}`;
    if (shell === 'posix') {
      if (/^\/tmp(\/|$)/.test(t)) t = `${this.#place.temp[0] ?? ''}${t.slice(4)}`.replace(/\\/g, '/');
      t = t.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/i, '$1:/');
      if (/^\/(?!\/)/.test(t)) return t;
    }
    const base = cwd.replace(/\\/g, '/');
    if (/^[a-z]:(?!\/)/i.test(t)) return null;
    if (!/^([a-z]:|\/\/)/i.test(t)) t = t.startsWith('/') ? (/^[a-z]:/i.test(base) ? `${base.slice(0, 2)}${t}` : t) : `${base}/${t}`;
    // A short name (PROGRA~1) and what follows a colon name another file than they show.
    if (/~\d/.test(t)) return null;
    const drive = /^[a-z]:/i.exec(t)?.[0] ?? '';
    const parts = t.slice(drive.length).split('/');
    const clean = parts.map((part) => (/^\.{1,2}$/.test(part) ? part : part.replace(/:.*$/, '').replace(/[. ]+$/, '')));
    if (clean.some((part) => /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return '/dev/null';
    return `${drive}${clean.join('/')}`;
  }

  /** The path without `.` and `..`, in the shape two paths are compared in. */
  key(whole: string): string {
    const slashed = this.windows ? whole.replace(/\\/g, '/').toLowerCase() : whole;
    const head = this.windows ? (/^([a-z]:|\/\/[^/]+\/[^/]+)/.exec(slashed)?.[0] ?? '') : '';
    const out: string[] = [];
    for (const part of slashed.slice(head.length).split('/')) {
      if (part === '..') out.pop();
      else if (part !== '' && part !== '.') out.push(part);
    }
    return `${head}/${out.join('/')}`.replace(/(?<=.)\/$/, '');
  }

  /** Where the argument leads from this folder, or null when it cannot be told. */
  async spot(a: Arg, cwd: string, shell: Shell): Promise<Spot | null> {
    if (!a.known) return null;
    const whole = this.whole(a.text, cwd, shell);
    if (whole === null || whole.length > PATH_MAX) return null;
    let fixed = whole;
    let pattern: Spot['pattern'] = 'none';
    let globs: readonly string[] | undefined;
    if (a.glob && GLOB.test(whole)) {
      const parts = whole.split('/');
      const first = parts.findIndex((part) => GLOB.test(part));
      const rest = parts.slice(first);
      if (rest.includes('..')) return null;
      const last = rest.filter((part) => part !== '').at(-1) ?? '';
      pattern = rest.every((part) => part === '' || !/[A-Za-z0-9]/.test(part.replace(/\[[^\]]*\]/g, ''))) ? 'wide' : 'some';
      if (this.#mayBeSecret(last) || rest.some((part) => this.#mayBeSecret(part))) return { keys: ['/.ssh'], path: whole, real: whole, pattern };
      globs = rest.filter((part) => part !== '' && part !== '.');
      fixed = parts.slice(0, first).join('/') || '/';
    }
    const keys = new Set([this.key(fixed)]);
    const written = this.#text(fixed.includes('..') ? this.key(fixed) : fixed.replace(/(?<=.)\/+$/, ''));
    let behind = written;
    if (!/^\/dev(\/|$)/.test(fixed)) {
      for (const path of fixed.includes('..') ? [this.#text(this.key(fixed)), this.#text(fixed)] : [this.#text(fixed)]) {
        const real = await this.#follow(path);
        if (real === null) return null;
        if (!keys.has(this.key(real))) behind = this.#text(real);
        keys.add(this.key(real));
      }
    }
    return { keys: [...keys], path: written, real: behind, pattern, ...(globs && { parts: globs }), ...(a.found && { found: a.found }) };
  }

  #text(whole: string): string {
    return this.windows ? whole.replace(/\//g, '\\') : whole;
  }

  #follow(path: string): Promise<string | null> {
    let real = this.#real.get(path);
    if (!real) {
      real = this.#reader.real(path);
      this.#real.set(path, real);
    }
    return real;
  }

  #mayBeSecret(part: string): boolean {
    if (!GLOB.test(part) || part === '*a*' || !/[A-Za-z0-9]/.test(part)) return false;
    const re = globRegExp(part);
    return SECRET_NAMES.some((name) => (this.windows || !name.startsWith('.') || part.startsWith('.')) && (name === '.credentials' ? standsFor(part, name) : re.test(name)));
  }

  /** Where a pattern can lead: into `target`, to it, or only to a folder above it. */
  #reaches(spot: Spot, target: string): 'in' | 'is' | 'above' | null {
    const globs = spot.parts;
    if (!globs) return null;
    for (const key of spot.keys) {
      if (key === target || !this.under(target, key)) continue;
      const parts = target.slice(key.length).split('/').filter((part) => part !== '');
      if (globs.some((g) => g === '**')) return 'in';
      const both = Math.min(parts.length, globs.length);
      const fits = parts.slice(0, both).every((part, i) => {
        const glob = globs[i] ?? '';
        return (this.windows || !part.startsWith('.') || glob.startsWith('.')) && standsFor(glob, part);
      });
      if (fits) return globs.length > parts.length ? 'in' : globs.length === parts.length ? 'is' : 'above';
    }
    return null;
  }

  under(key: string, folder: string): boolean {
    return key === folder || key.startsWith(folder === '/' ? '/' : `${folder}/`);
  }

  /** The job folder, as written and with its links followed. */
  #jobFolder(): Promise<readonly string[]> {
    this.#folders ??= this.#follow(this.#place.folder).then((real) => [this.key(this.#place.folder), ...(real === null ? [] : [this.key(real)])]);
    return this.#folders;
  }

  /** In the job folder, whichever way it is looked at. */
  async inside(spot: Spot): Promise<boolean> {
    const folders = await this.#jobFolder();
    return spot.keys.every((key) => folders.some((folder) => this.under(key, folder)));
  }

  /** In a temp folder, not the temp folder itself. */
  temp(spot: Spot): boolean {
    const folders = this.#place.temp.map((t) => this.key(t));
    return spot.keys.every((key) => folders.some((folder) => this.under(key, folder) && (key !== folder || spot.pattern === 'some')));
  }

  secret(spot: Spot): boolean {
    if (spot.found && this.holdsSecret(spot, true)) return true;
    if (spot.keys.some((key) => isSecret(key) || /^\/proc\/[^/]+\/(environ|mem|cmdline)$/.test(key))) return true;
    return spot.pattern !== 'none' && this.#stores(spot).some((s) => this.#reaches(spot, s) === 'is');
  }

  /** Files with keys that are known to lie in some folder of this computer. */
  #stores(spot: Spot): readonly string[] {
    const homes = new Set([this.key(this.#place.home), ...spot.keys.flatMap((key) => HOMES.exec(key)?.[1] ?? [])]);
    return [...this.#storesIn(''), ...[...homes].flatMap((home) => this.#storesIn(home))];
  }
  /** Those of one home, or with `''` those of the system. */
  #storesIn(home: string): readonly string[] {
    let stores = this.#known.get(home);
    if (!stores) {
      stores = (home === '' ? (this.windows ? PC_ROOT_SECRETS : ROOT_SECRETS) : [...HOME_SECRETS, ...ENGINE_SECRETS, ...PC_SECRETS, ...PROFILES.flatMap((folder) => PROFILE_FILES.map((file) => `${folder}/${file}`))].map((s) => `${home}/${s}`)).map((s) => this.key(s));
      this.#known.set(home, stores);
    }
    return stores;
  }

  /** Reading everything under this path, or everything that is found there, reads a file with keys. `hidden`: hidden files too. */
  holdsSecret(spot: Spot, hidden: boolean): boolean {
    const names = spot.found ?? [];
    const has = (target: string): boolean => names.every(({ glob, whole }) => standsFor(glob, whole ? target : target.slice(target.lastIndexOf('/') + 1)));
    // The pattern that stands for the files `find` lists says nothing by itself.
    const globs = spot.found ? spot.parts?.slice(0, -1) : spot.parts;
    const folder: Spot = { ...spot, ...(globs && { parts: globs }) };
    const shown = (key: string, target: string): boolean => hidden || !/\/(\.|appdata\/)/i.test(target.slice(key.length));
    if (spot.found && names.some(({ glob }) => /[A-Za-z0-9]/.test(glob)) && PROJECT_SECRETS.some((name) => has(`/${name}`))) return true;
    const reached = (target: string): boolean => (globs?.length ? this.#reaches(folder, target) !== null : spot.keys.some((key) => this.under(target, key) && shown(key, target)));
    const stores = this.#stores(spot);
    if (stores.some((target) => reached(target) && has(target))) return true;
    // Another profile of the same browser.
    if (!spot.keys.some((key) => IN_PROFILES.test(key))) return false;
    const profiles = stores.flatMap((target) => /^(.*)\/(Default|x\.default)\/[^/]+$/i.exec(target)?.[1] ?? []);
    return PROFILE_FILES.some((file) => has(`/${file}`)) && spot.keys.some((key) => profiles.some((profile) => key !== profile && this.under(key, profile)));
  }

  /** The person's home or what holds it: reading all of it reads their keys. */
  aboveHome(spot: Spot): boolean {
    const home = this.key(this.#place.home);
    return spot.keys.some((key) => this.under(home, key) || HOMES.exec(key)?.[1] === key);
  }

  /** Majarra's own data. `whole` also when it lies somewhere under the path. */
  async own(spot: Spot, whole: boolean): Promise<boolean> {
    if (await this.inside(spot)) return false;
    const own = this.#place.ownApp.filter((o) => /[/\\]/.test(o)).map((o) => this.key(o));
    own.push(this.key(`${this.#place.home}/.majarra`));
    if (own.some((o) => /^(in|is)$/.test(this.#reaches(spot, o) ?? '') || (whole && this.#reaches(spot, o) !== null))) return true;
    return spot.keys.some((key) => /(^|\/)majarra\.(db(-wal|-shm)?|before-update\.v[^/]*|newer-[^/]*)$/i.test(key) || own.some((o) => this.under(key, o) || (whole && this.under(o, key))));
  }

  /** A disk, a root, a home or a folder the system lives in: never deleted. */
  wipes(spot: Spot): boolean {
    const home = this.key(this.#place.home);
    return spot.keys.some((key) => {
      const root = /^(\/|[a-z]:\/?|\/\/[^/]+\/[^/]+)$/.test(key);
      const above = this.under(home, key);
      // `/ho*`, `/home/m*`: one of them may be the home itself.
      if (spot.pattern === 'some') return root || (above && key !== home) || /^\/(home|users)$/i.test(key);
      return (
        root ||
        above ||
        /^\/dev(\/|$)/.test(key) ||
        /^\/(bin|boot|etc|home|lib|lib32|lib64|media|mnt|opt|proc|root|run|sbin|srv|sys|usr|var|applications|library|private|system|users|volumes)$/i.test(key) ||
        /^\/(usr\/(bin|lib|lib64|local|sbin|share)|var\/lib|private\/(etc|var)|system\/library|(home|users)\/[^/]+)$/i.test(key) ||
        /^[a-z]:\/(windows|program files( \(x86\))?|programdata|users|recovery|boot|efi|\$recycle\.bin|system volume information)$/.test(key) ||
        /^[a-z]:\/(users\/[^/]+|windows\/(system32|syswow64|winsxs))$/.test(key)
      );
    });
  }

  /** A share of another computer. */
  far(spot: Spot): boolean {
    return this.windows && spot.keys.some((key) => key.startsWith('//'));
  }

  /** The program folders the system keeps, where a name is the program it says. */
  systemProgram(spot: Spot): string | null {
    const key = spot.keys[0] ?? '';
    const at = key.lastIndexOf('/');
    const folder = key.slice(0, at);
    const known = this.windows ? /^[a-z]:\/(windows|program files( \(x86\))?)(\/|$)/.test(folder) || /^\/(usr\/)?bin$/.test(folder) : /^(\/usr(\/local)?|\/opt\/homebrew|\/snap)?\/s?bin$/.test(folder);
    return known ? key.slice(at + 1) : null;
  }

  /** What it means to change this file beyond its own text. */
  special(spot: Spot): Special | null {
    for (const key of spot.keys) {
      const found = this.#special(key, spot.pattern);
      if (found) return found;
    }
    return null;
  }

  #special(full: string, pattern: Spot['pattern']): Special | null {
    const key = full.toLowerCase();
    if (/^\/dev\/(tcp|udp)\//.test(key)) return { is: 'other_computer' };
    if (/^\/dev\/(null|zero|stdout|stderr|stdin|tty|fd\/\d+|shm\/.+)$/.test(key)) return { is: 'plain' };
    if (/^\/(proc|sys|boot|lib\/modules|usr\/lib\/modules)(\/|$)/.test(key)) return { is: 'cut_off' };
    if (/^(\/private)?\/etc\/(ssh|netplan|network|networkmanager|fstab|crypttab|default\/grub|grub\.d|resolv\.conf|hostname|hosts\.(allow|deny)|modprobe\.d|modules|initramfs-tools|pam\.d|security|selinux|ufw|iptables|nftables\.conf|apparmor|firewalld|fail2ban)([/.]|$)/.test(key)) {
      return { is: 'cut_off' };
    }
    if (/^(\/private)?\/etc\/(group|subuid|subgid)$/.test(key)) return { is: 'users' };
    if (/(^|\/)(claude\.md|agents\.md|gemini\.md|\.mcp\.json|\.cursor|\.cursorrules|\.vscode)(\/|$)/.test(key)) return { is: 'users', note: 'This changes the instructions or the setup that bots and editors follow in this folder.' };
    if (/^(\/private)?\/etc\/(cron[^/]*|systemd|init\.d|rc\.local|rc\d\.d|xdg\/autostart)(\/|$)|\/var\/spool\/cron|^\/(usr\/)?lib\/systemd|\/\.config\/(systemd|autostart)(\/|$)|\/launch(agents|daemons)(\/|$)|\/start menu\/programs\/startup|\/system32\/tasks/.test(key)) {
      return { is: 'keeps_running', runs: 'unit' };
    }
    if (/^(\/private)?\/etc\/ld\.so|(^|\/)\.(gitconfig|gitmodules|vimrc|gvimrc|exrc|psqlrc|sqliterc|tmux\.conf|screenrc|pam_environment|pythonrc|irbrc|rprofile|lldbinit|gdbinit)$|\/\.vim(\/|$)|\/\.config\/(environment\.d|nvim|tmux)(\/|$)|(^|\/)\.git(\/config)?$|\/\.config(\/git(\/|$)|$)/.test(key)) return { is: 'unread', note: 'Leave this file to the person. Use the plain command for the setting instead.' };
    if (
      /^(\/private)?\/etc\/(profile|environment|bash\.bashrc|bashrc|zsh)|(^|\/)\.(bashrc|bash_aliases|bash_profile|bash_login|bash_logout|xprofile|xinitrc|xsession|xsessionrc|zlogout|profile|zshrc|zshenv|zprofile|zlogin|kshrc|inputrc|envrc)$|(^|\/)(microsoft\.powershell_)?profile\.ps1$|\/fish\/(config\.fish$|(conf\.d|functions|completions)(\/|$))|(^|\/)\.(bashrc|bash_profile|zshrc|profile)\.d(\/|$)|(^|\/)\.oh-my-(zsh|bash)\/custom(\/|$)|\/\.config\/(bash|zsh)(\/|$)|(^|\/)\.git\/hooks(\/|$)|(^|\/)\.husky(\/|$)/.test(key)
    ) {
      return { is: 'write', runs: 'shell' };
    }
    if (INSTALLED.test(key)) return { is: 'unread', note: 'Change installed packages with the package manager, not by hand.' };
    const folder = key.slice(0, key.lastIndexOf('/'));
    if (BIN_FOLDER.test(key) && pattern === 'none') return { is: 'unread', note: 'Name the file this writes, not only the folder of programs.', programs: 'folder' };
    if (BIN_FOLDER.test(folder)) return { is: 'write', programs: 'file' };
    if (/^(\/private)?\/etc(\/|$)/.test(key)) return { is: 'settings' };
    if (/^[a-z]:\/(windows|program files( \(x86\))?|programdata)(\/|$)/.test(key)) return { is: 'admin' };
    return null;
  }
}

export interface Special {
  readonly is: Kind;
  readonly note?: string;
  /** The text of the file runs later: by a shell, or as a service or a schedule. */
  readonly runs?: 'shell' | 'unit';
  /** A folder programs are started from, or a file in one. */
  readonly programs?: 'folder' | 'file';
}
