/**
 * The environment of a command run for a model, and of the line to a machine it runs on. Majarra's
 * own environment can hold keys and sign-ins, under names nobody can list in full, and what a
 * command prints goes to the model's vendor. So only names a command needs to work pass, each a
 * place, a setting or a language. The person's own terminal keeps theirs (terminal-manager.ts).
 */

const EVERYWHERE = [
  // Proxies and certificates of the person's network.
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'],
  ...['SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'GIT_SSL_CAINFO'],
  // Where developer tools are.
  ...['JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'GOROOT', 'GOPATH', 'CARGO_HOME', 'RUSTUP_HOME', 'DOTNET_ROOT', 'VIRTUAL_ENV', 'PYENV_ROOT', 'NVM_DIR', 'VOLTA_HOME', 'PNPM_HOME', 'BUN_INSTALL'],
  // How ssh and docker reach the person's machines.
  ...['SSH_AUTH_SOCK', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY'],
];

export const POSIX_ENV_NAMES: readonly string[] = [
  ...['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TZ'],
  ...['LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_COLLATE', 'LC_MESSAGES', 'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME'],
  ...['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_DATA_DIRS', 'XDG_CONFIG_DIRS', 'XDG_RUNTIME_DIR'],
  ...['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS'],
  ...EVERYWHERE,
];

const WINDOWS_ENV_NAMES: ReadonlySet<string> = new Set(
  [
    ...['Path', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'OS', 'PSModulePath', 'TEMP', 'TMP', 'TZ', 'LANG'],
    ...['USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'PUBLIC'],
    ...['APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ALLUSERSPROFILE', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'],
    ...['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432'],
    ...EVERYWHERE,
  ].map((name) => name.toUpperCase()),
);

const POSIX_NAMES: ReadonlySet<string> = new Set(POSIX_ENV_NAMES);

/** A proxy's address can hold a name and a password. */
const proxyWithPassword = (name: string, value: string): boolean => /_proxy$/i.test(name) && value.includes('@');

/** Whether a name is one a program needs to work at all, as this system writes it. */
export const isWorkingName = (name: string, platform: NodeJS.Platform): boolean =>
  platform === 'win32' ? WINDOWS_ENV_NAMES.has(name.toUpperCase()) : POSIX_NAMES.has(name);

export function commandEnv(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined && isWorkingName(name, platform) && !proxyWithPassword(name, value)) out[name] = value;
  out['TERM'] = 'xterm-256color';
  out['COLORTERM'] = 'truecolor';
  return out;
}
