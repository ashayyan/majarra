import { HOLE, arg, type Arg, type Shell } from './command-parse.js';
import { inner } from './command-classes.js';
import { cloudBuys, paysAt, stripePays } from './command-money.js';
import { redisActs, mongoActs, sql } from './command-scripts.js';
import {
  ENV_NOTE,
  Options,
  changesWhatRuns,
  couldBeOption,
  define,
  filesOf,
  floor,
  from,
  go,
  is,
  joined,
  known,
  lower,
  plainArgs,
  simple,
  unread,
  userVariables,
  words,
  type Act,
  type Call,
  type Handler,
  type Lang,
} from './command-table.js';

/**
 * The computer itself, databases, clouds and other computers, containers and git (God mode). The
 * same rule as in command-classes.ts: a program, a word or an option that is not listed is
 * "cannot read", never "go".
 */

// ---------------------------------------------------------------- packages of the computer

/** Without these a computer does not start, or cannot be reached. */
const NEVER_REMOVE =
  /^(linux-(image|headers|generic|virtual|modules)|kernel|grub|systemd|init|sysvinit|openrc|openssh|ssh$|sshd|dropbear|network-manager|networkmanager|netplan|ifupdown|dhcpcd|isc-dhcp|iproute|libc6|glibc|musl|bash$|dash$|coreutils|sudo$|apt$|dpkg|dnf$|yum$|apk-tools|pacman$|busybox)/i;
const GUARDS = /\b(ufw|firewalld|nftables|iptables|apparmor|selinux|fail2ban|clamav|crowdsec|unattended-upgrades|auditd|falcon-sensor|mdatp|sophos|rkhunter|aide|snort|suricata|defender|malwarebytes|antivirus)\b/i;
const INSTALLS = /^(install|upgrade|update|add|dist-upgrade|full-upgrade|reinstall|groupinstall|downgrade|refresh|tap|cask|pin|hold|unhold|swap|cleanup|clean|autoclean|build-dep|fix|enable|disable|connect)$/;
const SHOWS = /^(|list|search|show|info|policy|help|version|home|status|find|changelog|depends|rdepends|repolist|history|check-update|provides|leaves|deps|outdated|doctor|sources|export|check|which|features|madison|query|repoquery|log|known|contents)$/;
/** What taking packages away means, by their names. */
const removing = (packages: readonly Arg[]): Act =>
  packages.some((p) => GUARDS.test(p.text)) ? floor('security_off') : packages.some((p) => NEVER_REMOVE.test(p.text) || p.glob) ? is('cut_off') : is('system_packages');
define('apt apt-get aptitude dnf yum microdnf zypper apk brew winget scoop choco chocolatey snap flatpak port emerge xbps-install xbps-remove', ({ name, args }) => {
  const o = new Options(args, `-yqfdsuVhvnagt:${/^apt/.test(name) ? 'o:c:' : ''}${name === 'winget' ? 'e' : ''} --option: --yes --assume-yes --assumeyes --quiet --quiet= --no-install-recommends --install-recommends --no-install-suggests --allow-downgrades --allow-change-held-packages --only-upgrade --reinstall --fix-broken --fix-missing --with-new-pkgs --purge --autoremove --auto-remove
     --no-upgrade --download-only --simulate --dry-run --target-release: --show-progress --no-cache --update --virtual: --upgrade --latest --available --installed --upgradable --all --cask --formula --casks --formulae --force --verbose --debug --json --greedy --id: --version: --source: --scope: --locale: --architecture:
     --exact --silent --accept-source-agreements --accept-package-agreements --accept-license --disable-interactivity --interactive --include-unknown --location> --log> --classic --channel: --edge --beta --devmode --user --system --noninteractive --enablerepo: --disablerepo: --nogpgcheck --best --allowerasing --setopt: --refresh
     --non-interactive --no-confirm --no-recommends --auto-agree-with-licenses --zap --overwrite --HEAD --build-from-source --global --ignore-dependencies --limit-output --no-progress --names-only --full --no-verbose`);
  // dpkg can be told to start a program before or after it works.
  if (o.strange !== null || o.values('option', 'o', 'c').some((v) => !/^(Dpkg::Options::=--force-conf(def|old|new)|Acquire::[\w:]+=[\w.:/-]*|APT::Get::[\w-]+=\w+|DPkg::Lock::Timeout=-?\d+)$/i.test(v.text)) || o.values('setopt').some((v) => !/^(install_weak_deps|tsflags|keepcache|timeout|retries|max_parallel_downloads)=\w*$/.test(v.text))) return [unread()];
  const first = o.rest[0];
  if (o.loose || first?.known === false) return [unread('Name the packages.')];
  const verb = name === 'xbps-remove' ? 'remove' : name === 'xbps-install' ? 'install' : lower(first);
  const packages = [...(name.startsWith('xbps-') ? o.rest : o.rest.slice(1)), ...o.values('id')];
  if (verb === 'services' && name === 'brew') return [/^(|list|info)$/.test(lower(packages[0])) ? go : is('keeps_running')];
  if (SHOWS.test(verb)) return [go];
  if (/^(remove|purge|erase|uninstall|autoremove|del|delete|rm|zap)$/.test(verb) || o.has('purge', 'autoremove', 'auto-remove')) return [removing(packages)];
  // `apt install ssh-` takes it away.
  const taken = packages.filter((p) => p.text.endsWith('-'));
  if (taken.length > 0) return [removing(taken.map((p) => ({ ...p, text: p.text.slice(0, -1) })))];
  if (packages.some((p) => /\.(deb|rpm|apk|msi|exe|snap|flatpakref)$/i.test(p.text) || /^https?:/i.test(p.text))) return [is('installer')];
  return [INSTALLS.test(verb) ? is('system_packages') : unread()];
});
define('pacman yay paru', ({ args }) => {
  const flags = args.filter((a) => a.text.startsWith('-')).map((a) => ` ${a.text}`).join('');
  if (!args.every((a) => /^-[A-Za-z]+$|^--(noconfirm|needed|query|remove|sync|upgrade|version|refresh|sysupgrade|quiet|noprogressbar|asdeps|asexplicit|recursive|nosave|search|info|list|clean|files|cascade|devel|cleanafter)$|^[^-]/.test(a.text))) return [unread()];
  if (/ -U| --upgrade/.test(flags)) return [is('installer')];
  if (/ -R| --remove/.test(flags)) return [removing(plainArgs(args))];
  return [/ -(Q|F|S[si])| --(query|version)/.test(flags) ? go : / -S| --sync/.test(flags) ? is('system_packages') : unread()];
});
define('dpkg rpm msiexec installer', ({ name, args }) => {
  const line = ` ${joined(args).text}`;
  if (/^(dpkg|rpm)$/.test(name) && / (-[rPe]|--remove|--purge|--erase)\b/.test(line)) return [removing(plainArgs(args))];
  if (name === 'msiexec' && / \/(x|uninstall)/i.test(line)) return [GUARDS.test(line) ? floor('security_off') : is('system_packages')];
  if (/^(dpkg|rpm)$/.test(name) && /^ (-[lLsSqVW]|--(list|status|print|get-selections|version))/.test(line)) return [go];
  return [name === 'dpkg' && / --configure/.test(line) ? is('system_packages') : is('installer')];
});
define('add-apt-repository apt-key apt-mark debconf-set-selections dpkg-reconfigure', () => [is('system_packages')]);
define('update-alternatives locale-gen needrestart update-ca-certificates ldconfig a2ensite a2dissite a2enmod a2dismod certbot modprobe', () => [is('admin')]);
define('do-release-upgrade update-grub depmod dracut mkinitcpio update-initramfs', () => [is('cut_off')]);

// ---------------------------------------------------------------- services and the computer itself

/** Stopping one of these cuts the person, or Majarra, off. */
const LIFELINE =
  /^(ssh|sshd|dropbear|network|networking|network-manager|networkmanager|systemd-(networkd|resolved|logind|journald|udevd)|dbus|netplan\S*|wpa_supplicant|dhcpcd|dhclient|tailscaled?|wg-quick\S*|wireguard|openvpn\S*|getty\S*|termservice|lanmanserver|lanmanworkstation|dhcp|dnscache|nlasvc|winrm|rpcss)(\.(service|socket|target))?$/i;
const GUARD_UNIT = /^(ufw|firewalld|nftables|iptables|ip6tables|apparmor|selinux\S*|fail2ban|clamav\S*|crowdsec\S*|unattended-upgrades|auditd|falcon-sensor|mdatp|windefend|mpssvc|wuauserv|wscsvc|securityhealthservice|sense|wdnissvc|bfe)(\.(service|socket|timer))?$/i;
/** What a word such as stop or enable does to services. */
export function service(verb: string, units: readonly Arg[]): Act[] {
  if (/^(|status|show|cat|list-\S+|is-\S+|get-default|help|query|queryex|qc|enumdepend|interrogate)$/.test(verb)) return [go];
  if (units.some((u) => !u.known)) return [unread('Name the service.')];
  const names = units.map((u) => u.text);
  if (/^(stop|disable|mask|kill|pause|suspend|delete|remove|force-stop|config|failure|sdset)$/.test(verb)) {
    if (names.some((n) => GUARD_UNIT.test(n))) return [floor('security_off')];
    return [is(names.some((n) => LIFELINE.test(n)) || units.some((u) => u.glob) ? 'cut_off' : 'service_stop')];
  }
  if (/^(re)?start$/.test(verb) && units.some((u) => /^(network|networking|network-manager|networkmanager|systemd-networkd)(\.service)?$/i.test(u.text))) return [is('cut_off')];
  if (/^(start|restart|reload|try-restart|reload-or-restart|condrestart|force-reload|daemon-reload|daemon-reexec|unmask|reset-failed|resume|continue)$/.test(verb)) return [is('service')];
  return [/^(enable|reenable|link|preset|create|install)$/.test(verb) ? { act: 'is', kind: 'keeps_running', keeps: names.join(' ') } : unread()];
}
define('systemctl', ({ args }) => {
  const o = new Options(args, '-H:M:t:p:n:o:s:lafqr --host: --machine: --type: --property: --lines: --output: --signal: --kill-whom: --user --system --now --no-pager --no-legend --all --full --failed --quiet --no-block --force --runtime --state: --plain --value --with-dependencies --reverse --no-ask-password --job-mode: --show-types --message: --wait --recursive');
  const [verb, ...units] = o.rest;
  if (o.has('H', 'M', 'host', 'machine')) return [is('other_computer')];
  if (o.loose || o.strange !== null || verb?.known === false) return [unread()];
  return /^(reboot|poweroff|halt|kexec|suspend\S*|hibernate|hybrid-sleep|rescue|emergency|isolate|exit|set-default|default|soft-reboot|switch-root)$/.test(lower(verb)) ? [is('cut_off')] : service(lower(verb), units);
});
define('service rc-service invoke-rc.d', ({ args }) => service(lower(args[1]), args.slice(0, 1)));
define('launchctl', ({ args }) => [/^(list|print|help|version|blame|dumpstate)$/.test(lower(args[0])) ? go : is(/^(load|bootstrap|enable|submit)$/.test(lower(args[0])) ? 'keeps_running' : 'service_stop')]);
define('rc-update chkconfig update-rc.d', ({ args }) => [{ act: 'is', kind: 'keeps_running', keeps: joined(args).text }]);
define('loginctl', ({ args }) => [/^(|list\S*|show\S*|\S*status)$/.test(lower(plainArgs(args)[0])) ? go : is('keeps_running')]);
define('pm2 forever supervisorctl', ({ args }) => {
  const [verb, target] = plainArgs(args);
  if (/^(|ls|list|l|status|logs?|show|describe|info|monit|jlist|restart|reload|stop|delete|kill|flush|reset|update|prettylist|env|ping|pid)$/.test(lower(verb))) return [go];
  if (!/^(start|startorrestart|startorreload|startup|save|add)$/.test(lower(verb))) return [unread()];
  const file = target && /\.[cm]?[jt]s$/.test(target.text) && !/config\./.test(target.text);
  return [{ act: 'is', kind: 'keeps_running', keeps: joined(args).text }, ...(file ? [{ act: 'file' as const, path: target, lang: 'js' as const }] : [])];
});
define('nginx apachectl apache2ctl httpd', ({ args }) => {
  const line = joined(args).text;
  if (/^(-t|-T|-v|-V|configtest|status|-S)$/.test(line)) return [go];
  if (/^(-s reload|-k graceful|graceful|)$/.test(line)) return [is('service')];
  return [/^(-s (stop|quit)|stop|-k stop)$/.test(line) ? is('service_stop') : unread()];
});
define('shutdown reboot halt poweroff init telinit logoff ifdown rfkill netplan pm-suspend bootctl kexec', ({ name, args }) => [name === 'shutdown' && /^[-/][ca]$/.test(args[0]?.text ?? '') ? go : is('cut_off')]);
define('ip ifconfig iwconfig route', ({ args }) => [args.some((a) => /^-?(down|set|del|delete|flush|add|change|replace|up|append|netns|batch|b)$/i.test(a.text)) ? is('cut_off') : go]);
define('nmcli networkctl', ({ args }) => [args.some((a) => /^(down|off|d(el(ete)?)?|m(od(ify)?)?|disconnect|up|add|edit|connect|reload|set|reconfigure)$/i.test(a.text)) ? is('cut_off') : go]);
define('ipconfig', ({ args }) => [args.some((a) => /^[/-](release|renew)/i.test(a.text)) ? is('cut_off') : go]);
define('kill', ({ args }) => {
  const [first, ...rest] = args;
  if (/^-[ls]$/.test(first?.text ?? '')) return [first?.text === '-l' ? go : { act: 'kill', names: rest.slice(1), pattern: false }];
  return [{ act: 'kill', names: first && /^-(\d+|[A-Z]+[0-9]?|-)$/i.test(first.text) && rest.length > 0 ? rest : args, pattern: false }];
});
define('killall5 xkill skill', () => [is('cut_off')]);
const SIGNALS = words('HUP INT QUIT KILL TERM USR1 USR2 STOP CONT');
define('pkill killall', ({ args }) => {
  const o = new Options(args, `-fxovnqilewrau:g:G:P:s:t:U:I# --signal: --user: --euid: --uid: --parent: --full --exact --newest --oldest --wait --ignore-case --verbose --quiet --regexp --echo --count --older: --terminal: ${[...SIGNALS].map((n) => `_${n} _SIG${n}`).join(' ')}`);
  if (o.strange !== null) return [unread()];
  return [o.rest.length === 0 ? is('cut_off') : { act: 'kill', names: o.rest, pattern: true }];
});
define('taskkill tskill', ({ args }) => {
  const text = args.map((a) => a.text);
  if (text.some((t) => /^\/{1,2}s$/i.test(t))) return [is('other_computer')];
  const names = args.filter((_, i) => /^\/{1,2}(im|pid)$/i.test(text[i - 1] ?? ''));
  return [text.some((t) => /^\/{1,2}fi$/i.test(t)) || names.length === 0 ? unread() : { act: 'kill', names, pattern: true }];
});

// ---------------------------------------------------------------- settings, users and what keeps running

define('gsettings dconf defaults xdg-mime xdg-settings', ({ args }) => [/^(get|list\S*|read|dump|query|find|describe|range|monitor|domains|check)$/.test(lower(args[0])) ? go : is('settings')]);
define('setx', ({ args }) => {
  const name = args[0]?.text ?? '';
  if (args.some((a) => /^\/{1,2}[ms]$/i.test(a.text))) return [is('admin')];
  return [changesWhatRuns(name) && !/^path$/i.test(name) ? unread(ENV_NOTE) : userVariables];
});
define('reg', ({ args }) => {
  const [verb, first, second] = args;
  const key = lower(verb) === 'copy' ? second : first;
  if (/^(query|compare|save|export)$/.test(lower(verb)) && (holdsPasswords(first?.text ?? '') || looksForPasswords(args))) return [floor('credential')];
  if (/^(query|compare)$/.test(lower(verb))) return [go];
  if (/^(export|save)$/.test(lower(verb))) return [{ act: 'write', paths: args.slice(2, 3) }];
  return /^(add|delete|copy)$/.test(lower(verb)) && key?.known === true && args.every((a) => a.known) ? registry(key.text, lower(verb) === 'delete', args[args.findIndex((a) => /^\/{1,2}v$/i.test(a.text)) + 1]?.text) : [unread()];
});
/** Keys of the registry where Windows and its programs keep passwords; SYSTEM holds what opens the other two. */
export const holdsPasswords = (key: string): boolean => {
  const k = key.replace(/[\\/]+/g, '\\').replace(/^(microsoft\.powershell\.core\\)?registry::\\?/i, '').replace(':', '');
  return /^(hklm|hkey_local_machine)(\\((sam|security)(\\.*)?|system))?\\?$/i.test(k) || /\\(currentversion\\winlogon|simontatham\\putty\\sessions|openssh\\agent|orl\\winvnc3|tightvnc|realvnc|winscp 2)(\\|$)/i.test(k);
};
const looksForPasswords = (args: readonly Arg[]): boolean => args.some((a, i) => /^\/{1,2}(f|v|ve)$/i.test(args[i - 1]?.text ?? '') && /pass|pwd|secret|token|credential|api.?key/i.test(a.text));
/** Keys of the person that start programs, or decide which one starts. */
const STARTS_PROGRAMS =
  /\\currentversion\\(run|policies\\explorer\\run|windows\\(load|run)|app paths)|userinitmprlogonscript|\\winlogon|\\command processor|\\software\\classes\\|shell folders|image file execution|scrnsave|\\policies\\system\\shell|\\silentprocessexit/;
/** A change to one key of the registry, or to the value `name` in it. */
export function registry(key: string, deletes: boolean, name = ''): Act[] {
  const k = key
    .replace(/[\\/]+/g, '\\')
    .replace(/^(microsoft\.powershell\.core\\)?registry::\\?/i, '')
    .replace(':', '')
    .toLowerCase();
  if (/enablelua|windows defender|windowsfirewall|windowsupdate|smartscreen/.test(k)) return [floor('security_off')];
  if (!/^(hkcu|hkey_current_user)(\\|$)/.test(k) || /executionpolicy/i.test(name)) return [is('admin')];
  if (deletes && k.split('\\').filter((p) => p !== '').length < 3) return [floor('wipe')];
  if (/\\environment$/.test(k) && changesWhatRuns(name) && !/^path$/i.test(name)) return [unread(ENV_NOTE)];
  return [STARTS_PROGRAMS.test(`${k}\\${name.toLowerCase()}`) ? is('keeps_running') : { act: 'is', kind: 'settings', key: k.replace(/^hkey_current_user/, 'hkcu') }];
}
define(
  'regedit regini secedit bcdedit bcdboot bootrec dism runas gpupdate gpedit lgpo efibootmgr fsutil powercfg nvram kextload tccutil auditpol wusa sfc chkdsk pnputil compact mount umount losetup swapoff swapon fsck e2fsck',
  ({ name, args }) => {
    if (name === 'mount' && args.length === 0) return [go];
    // What is deleted in the second place is gone in the first.
    return [args.some((a) => /^-[BMR]$|^--(r?bind|move)|\b(r?bind|overlay|upperdir|lowerdir)\b/.test(a.text)) ? is('cut_off', 'This shows one folder in the place of another, so a change in one is a change in both.') : is('admin')];
  },
);
define('setenforce spctl csrutil', ({ args }) => [/status/.test(joined(args).text) ? go : floor('security_off')]);
define('icacls cacls takeown attrib', ({ args }) => [{ act: 'write', paths: args.filter((a, i) => (!/^[/+-]/.test(a.text) && i === 0) || /^\/f$/i.test(args[i - 1]?.text ?? '')), how: 'rights' }]);
define('crontab', ({ args }) => {
  const o = new Options(args, '-u:lreiT:n');
  const file = o.rest[0];
  if (o.strange !== null) return [unread()];
  if (o.has('l')) return [go];
  if (o.has('r')) return [is('keeps_running')];
  if (o.has('e') || !file) return [unread('Write the lines to a file and give crontab the file.')];
  return [{ act: 'is', kind: 'keeps_running', keeps: 'crontab' }, file.text === '-' ? { act: 'input', lang: 'cron' } : { act: 'file', path: file, lang: 'cron' }];
});
define('schtasks', ({ args }) => {
  const text = args.map((a) => a.text);
  if (/^\/{1,2}query$/i.test(text[0] ?? '')) return [go];
  if (text.some((t) => /^\/{1,2}s$/i.test(t))) return [is('other_computer')];
  return [is('keeps_running'), ...args.filter((_, i) => /^\/{1,2}tr$/i.test(text[i - 1] ?? '')).map((line): Act => ({ act: 'text', text: line, shell: 'cmd' }))];
});
define('useradd adduser groupadd addgroup', ({ args }) => {
  const o = new Options(args, '-d:s:u:g:G:c:k:b:mMNUp:rSDHoe:f:h:l --home: --home-dir: --shell: --uid: --gid: --groups: --comment: --ingroup: --gecos: --password: --system --group --create-home --no-create-home --no-user-group --user-group --non-unique --disabled-password --disabled-login --quiet');
  const wide = o.values('G', 'groups', 'g', 'gid', 'ingroup').some((g) => !g.known || /\b(sudo|wheel|admin|root|docker|adm|shadow|disk|lxd)\b|^0$/.test(g.text)) || o.values('u', 'uid').some((u) => /^0*$/.test(u.text)) || o.has('o', 'non-unique', 'p', 'password');
  return [is(!wide && !o.loose && o.strange === null && o.rest.length === 1 && o.has('system', 'r', 'S') ? 'system_user' : 'users')];
});
define('usermod userdel deluser groupmod groupdel delgroup gpasswd chsh chfn newgrp dscl sysadminctl setcap', () => [is('users')]);
define('net', ({ args }) => {
  const verb = lower(args[0]);
  if (/^(user|localgroup|group|accounts)$/.test(verb)) return [args.length < 2 || (args.length === 2 && !args[1]?.text.startsWith('/')) ? go : is('users')];
  if (/^(start|stop|pause|continue)$/.test(verb)) return args.length === 1 ? [go] : service(verb, args.slice(1, 2));
  if (verb === 'use') return [args.length === 1 ? go : is('other_computer')];
  return [/^(view|config|statistics|time|help)$/.test(verb) ? go : is('admin')];
});
define('passwd chpasswd visudo vipw ssh-copy-id ssh-add cmdkey vaultcmd secret-tool security keyring kinit htpasswd sshpass', () => [floor('credential')]);
define('ssh-keygen', (call) => {
  if (call.args.some((a) => /^-(l[vf]*|[BFH])$/.test(a.text))) return [go];
  // A new key in a file of its own; without -f it goes to the person's keys.
  const o = new Options(call.args, '-t:b:f>N:C:a:q');
  const made = o.values('f');
  return o.strange === null && o.has('t') && made.length === 1 ? [{ act: 'write', paths: made.flatMap((a) => [a, { ...a, text: `${a.text}.pub` }]) }] : [floor('credential')];
});
define('gpg gpg2', ({ args }) => [args.some((a) => /secret|decrypt|sign$|passphrase|pinentry|^-(d|a?s)$/.test(a.text)) ? floor('credential') : go]);
define('op bw lpass pass gopass keepassxc-cli 1password bitwarden keepass keepassxc lastpass dashlane dcli nordpass enpass roboform keeper protonpass rbw', () => [floor('locked_app')]);

// ---------------------------------------------------------------- the firewall and disks

define('ufw', ({ args }) => {
  const line = plainArgs(args)
    .map((a) => a.text.toLowerCase())
    .filter((w) => w !== 'route')
    .join(' ');
  if (/^(disable|reset|default allow|default deny outgoing|logging off)\b/.test(line)) return [floor('security_off')];
  if (/^(|status.*|show.*|version|app.*)$/.test(line)) return [go];
  if (line === 'reload') return [is('service')];
  // Turning it on, or closing a port, can shut out the person's own connection.
  return [is(/^(allow|limit)\b/.test(line) && !/\b(deny|reject)\b/.test(line) ? 'port' : 'cut_off')];
});
define('iptables ip6tables nft iptables-restore ip6tables-restore pfctl', ({ name, args }) => {
  const line = ` ${joined(args).text} `;
  if (name.endsWith('-restore') || / (-F|-X|-Z|--flush|--delete-chain|flush|destroy|delete (table|chain)) | (-P|--policy) \S+ ACCEPT /.test(line)) return [floor('security_off')];
  if (name === 'pfctl') return [/ -s/.test(line) ? go : floor('security_off')];
  if (name === 'nft') return [/^ list /.test(line) ? go : / add rule .* accept /.test(line) ? is('port') : / -f /.test(line) ? floor('security_off') : is('cut_off')];
  if (/ (-A|-I|--append|--insert) .*(ACCEPT|REDIRECT|DNAT|MASQUERADE) /.test(line)) return [is('port')];
  return [/^( (-t \w+|-[nvxLS]+|--list\S*|--line-numbers|INPUT|OUTPUT|FORWARD))+ $/.test(line) ? go : is('cut_off')];
});
define('firewall-cmd', ({ args }) => {
  const options = args.map((a) => a.text);
  if (options.every((t) => /^--(list|get|query|state|info|zone|permanent)/.test(t))) return [go];
  if (options.every((t) => t === '--reload')) return [is('service')];
  return [is(options.every((t) => /^--(add-(port|service)|zone|permanent)/.test(t)) ? 'port' : 'cut_off')];
});
define('netsh', ({ args }) => {
  const line = joined(args).text.toLowerCase();
  if (/\bkey\s*=\s*clear\b|\bwlan\s+export\b/.test(line)) return [floor('credential')];
  if (/\bshow\b/.test(line)) return [go];
  if (line.includes('firewall')) return [/\bfirewall add rule\b/.test(line) ? is('port') : floor('security_off')];
  return [is(line.includes('portproxy') ? 'port' : 'cut_off')];
});
define('mkfs fdisk sfdisk cfdisk gdisk sgdisk parted wipefs blkdiscard diskpart format mkswap vssadmin wbadmin cryptsetup zpool zfs lvremove vgremove pvremove mdadm nvme hdparm diskutil debugfs badblocks', ({ name, args }) => {
  const line = joined(args).text.toLowerCase();
  if (/^(fdisk|sfdisk|parted)$/.test(name) && /^(-l|--list|-d|--dump)\b/.test(line)) return [go];
  if (/^(vssadmin|wbadmin|zpool|zfs|nvme|diskutil|mdadm)$/.test(name) && /^(list|status|get|info|--detail|smart-log|id-)/.test(line)) return [go];
  return [floor('wipe')];
});
define('cipher', ({ args }) => [args.some((a) => /^\/w/i.test(a.text)) ? floor('wipe') : is('admin')]);

// ---------------------------------------------------------------- data

const sqlInput: Act = { act: 'input', lang: 'sql' };
define(
  'sqlite3 duckdb',
  known(
    '_cmd: _init: _header _noheader _csv _json _line _list _column _box _table _markdown _html _quote _readonly _bail _batch _echo _separator: _nullvalue: _newline: _version _help _ascii _tabs _safe _interactive _stats -c:s',
    (o) => {
      const [file, ...code] = [...o.rest, ...o.values('c')];
      if (o.has('cmd', 'init') || o.loose) return [unread()];
      if (!file) return [o.has('version', 'help') ? go : sqlInput];
      return [{ act: 'write', paths: file.text === ':memory:' ? [] : [file] }, ...(code.length > 0 ? code.map(sql) : [sqlInput])];
    },
  ),
);
define('psql pgcli', (call) =>
  known(
    '-h:p:U:d:c:f:v:P:F:R:o>AaebEHlnqStTVwWxXz10s --host: --port: --username: --dbname: --command: --file: --set: --variable: --pset: --field-separator: --output> --no-align --echo-all --echo-errors --echo-queries --html --list --quiet --tuples-only --version --no-password --password --expanded --no-psqlrc --single-transaction --csv',
    (o) => {
      // A variable can hold a line that is run later, and a setting can name a program.
      if (o.values('v', 'set', 'variable').some((v) => !/^(ON_ERROR_STOP|AUTOCOMMIT|ECHO|QUIET|VERBOSITY)(=\w*)?$/.test(v.text)) || o.values('P', 'pset').some((v) => /pager/i.test(v.text)) || [...o.rest, ...o.values('d', 'dbname')].some((d) => /passfile|sslcert|sslkey|service/i.test(d.text))) return [unread()];
      const code = o.values('c', 'command');
      const files = o.values('f', 'file');
      if (code.length + files.length === 0) return [o.has('l', 'list', 'version', 'V', 'help') ? go : sqlInput];
      return [...code.map(sql), ...files.map((path): Act => (path.text === '-' ? sqlInput : { act: 'file', path, lang: 'sql' })), ...filesOf(o)];
    },
  )(call),
);
define(
  'mysql mariadb mycli',
  known(
    '-h:P:u:p=D:S:e:BNstvEHXrCAfwqV --host: --port: --user: --password= --database: --socket: --execute: --batch --silent --skip-column-names --table --vertical --raw --html --xml --compress --force --default-character-set: --protocol: --ssl-mode: --no-auto-rehash --quick --version --verbose --column-names --connect-timeout: --max-allowed-packet:',
    (o) => {
      const code = o.values('e', 'execute');
      return code.length === 0 ? [o.has('version', 'V', 'help') ? go : sqlInput] : code.map(sql);
    },
  ),
);
define(
  'redis-cli valkey-cli',
  known('-h:p:a:n:u:s:c3i:r: --user: --pass: --raw --no-raw --json --csv --no-auth-warning --scan --pattern: --count: --bigkeys --memkeys --hotkeys --stat --latency --tls --cacert: --cert: --key: --insecure --askpass --quoted-input --verbose', (o) => (o.rest.length > 0 ? redisActs(joined(o.rest).text) : [o.has('scan', 'bigkeys', 'memkeys', 'hotkeys', 'stat', 'latency') ? go : { act: 'input', lang: 'redis' }]), true),
);
define(
  'mongosh mongo',
  known('-u:p:h: --eval: --host: --port: --username: --password: --authenticationDatabase: --authenticationMechanism: --quiet --norc --json= --tls --ssl --apiVersion: --nodb --version', (o) => {
    if (o.rest.some((a) => /\.js$/.test(a.text))) return [unread('Majarra does not read files of the Mongo shell. Give it the lines with --eval.')];
    const code = o.values('eval');
    return code.length === 0 ? [o.has('version', 'help') ? go : { act: 'input', lang: 'mongo' }] : code.flatMap((c) => (c.known ? mongoActs(c.text) : [unread()]));
  }),
);
define(
  'cqlsh clickhouse-client influx',
  known('-u:p:e:h:q:d:k: --user: --password: --host: --port: --query: --execute: --database: --format: --multiquery --username: --precision: --org: --secure', (o) => {
    const code = o.values('e', 'q', 'query', 'execute');
    return code.length > 0 ? code.map(sql) : [sqlInput];
  }),
);
define('dropdb dropuser', () => [is('data')]);
define(
  'pg_restore',
  known('-h:p:U:d:F:f>j:n:N:t:T:P:S:L<O:cCaslvwWxX1OeEI: --host: --port: --username: --dbname: --format: --file> --jobs: --schema: --table: --clean --create --data-only --schema-only --list --verbose --no-owner --no-privileges --no-acl --single-transaction --if-exists --exit-on-error --no-password --role: --section: --disable-triggers --use-list< --no-comments', (o) => [
    ...filesOf(o),
    { act: 'read', paths: o.rest },
    o.has('c', 'clean') ? is('data') : go,
  ]),
);
define(
  'mongorestore mongoimport',
  known('-h:p:u:d:c:vf: --host: --port: --username: --password: --db: --collection: --uri: --gzip --archive= --drop --file< --type: --headerline --jsonArray --mode: --upsertFields: --nsInclude: --nsExclude: --nsFrom: --nsTo: --dir< --authenticationDatabase: --quiet --verbose --numParallelCollections: --fields:', (o) => [
    ...filesOf(o),
    { act: 'read', paths: o.rest },
    o.has('drop') ? is('data') : go,
  ]),
);
simple('createdb createuser pg_isready', '-h:p:U:O:T:E:e:qdDrRsSlLiIPwWt: --host: --port: --username: --owner: --template: --encoding: --createdb --no-createdb --login --pwprompt --quiet --timeout: --dbname: --superuser');
define(
  'pg_dump pg_dumpall mysqldump mariadb-dump mongodump mongoexport',
  known(
    `-f>o>h:p=U:d:F:n:N:t:T:j:Z:S:u:c:q:P:B:E:O:abCcsvwWxRnqeK --file> --out> --output> --result-file> --host: --port: --username: --dbname: --format: --schema: --exclude-schema: --table: --exclude-table: --exclude-table-data: --schema-only --data-only --no-owner --no-privileges --no-acl --clean --create
     --if-exists --inserts --column-inserts --jobs: --compress: --verbose --no-password --password= --user: --databases --all-databases --single-transaction --quick --routines --triggers --events --no-data --no-create-info --add-drop-table --skip-lock-tables --lock-tables= --set-gtid-purged: --column-statistics=
     --default-character-set: --hex-blob --extended-insert --socket: --ignore-table: --uri: --db: --collection: --gzip --archive> --query: --type: --fields: --jsonArray --pretty --globals-only --roles-only --no-comments --encoding: --role: --quote-all-identifiers --section: --no-tablespaces --authenticationDatabase: --quiet`,
    (o) => filesOf(o),
  ),
);
define('mysqladmin rabbitmqctl kafka-topics rabbitmq-plugins', ({ args }) => {
  if (args.some((a) => /^(drop|shutdown|reset|force_reset|--delete|delete_\S+|purge_queue|password|stop\S*|forget_cluster_node)$/.test(a.text))) return [is('data')];
  return [plainArgs(args).some((a) => /^(status|ping|processlist|variables|extended-status|version|create|list_\S+|list|cluster_status|environment|report|enable|--list|--describe)$/.test(a.text)) || args.some((a) => /^--(list|describe|create)$/.test(a.text)) ? go : unread()];
});

// ---------------------------------------------------------------- clouds, other computers and the network

const CLOUD_DELETES =
  /^(delete|destroy|remove|rm|rb|terminate|purge|drop|reset|prune|uninstall|wipe|down|del|drain|deregister|deactivate|empty|undeploy|nuke|rollback|(delete|terminate|remove|deregister|purge|disable|cancel|release|reset|stop|detach|schedule-key)-\S+|\S+:(destroy|delete|remove|drop|reset|purge|clear)|--delete\S*|--prune|--force-destroy|--?destroy|--purge|--remove-\S*|--recreate-pods|--reset-values)$/i;
const CLOUD_SECRETS =
  /(^|\s)(auth\s+(token|print-\S+)|auth\s+status\s+.*(-t|--show-token)|get-access-token|get-session-token|get-login-password|configure\s+(get|export-credentials)|config\s+view\s+.*--raw|auth:token|(get|describe)\s+secrets?|get-secret-value|secrets?\s+(get|versions\s+access|view|show|pull)|print-access-token|create-access-key|keys\s+create|list-keys|get-parameters?\s.*--with-decryption|env\s+pull|config\s+get\s+.*(token|secret|key|password))(\s|$)/i;
/** Who may do what, and who can reach it. */
const CLOUD_RIGHTS =
  /(^|\s)((attach|put|create|update|set|add)-\S*(policy|policies|role|user|group|acl|login-profile|public-access-block|permission|grant|binding|trust)\S*|authorize-\S+|modify-\S*(ingress|egress|security)\S*|(add|set|remove)-iam-policy\S*|assume-role\S*|iam\s+(ch|set|service-accounts|roles)\S*|role\s+assignment|firewall(-rules)?\s+(create|update)|(cluster)?rolebindings?|clusterroles?|--visibility(=|\s)|--acl(=|\s)|--public(-read)?\b|--allow-unauthenticated|--publicly-accessible|collaborators?|invit\S+|members?\s+add|share|nsg\s+rule|make-public)(\s|$|=)/i;
/** Words that show something, or put something new in place that can be put back the same way. */
const CLOUD_KNOWN =
  /^(-?-?version|-?-?help|-h|ls|list|lists?-\S+|list\S*|get|get-\S+|describe|describe-\S+|show|show-\S+|view|status|info|logs?|tail|top|events?|explain|diff|plan|validate|fmt|format|init|graph|output|providers|refresh|console-url|search|query|checks?|watch|browse|clone|fork|checkout|sync|cp|mv|mb|put-object|copy-object|head-\S+|presign|create|create-\S+|update|update-\S+|put-\S+|start|start-\S+|run|run-\S+|rerun|restart|rollout|scale|apply|deploy|deploys?:\S+|deploy\S*|publish|push|pull|build|build:\S+|dev|serve|test|package|synth|ls-remote|template|install|upgrade|repo|dependency|history|lint|open|link|inspect|domains|env|whoami|regions|sizes|versions|top|cordon|uncordon|label|annotate|expose|autoscale|set|patch|wait|api-resources|api-versions|cluster-info|comment|review|ready|close|reopen|edit|develop|download|upload|lock|unlock|pin|unpin|transfer|rename|api|tag|types|compile|generate|preview|stack|config|context|ps|scale|releases?|machines?|apps?|launch|suspend|resume|monitor|metrics|ack|publish-\S+|send-\S+|receive-\S+|invoke|invoke-\S+|filter-log-events|wait|batch-get-\S+|scan|lookup-\S+|simulate-\S+|test-\S+|estimate-\S+|check\S*|ping|size|cat|lsd|lsf|lsl|tree|md5sum|sha1sum|copy|copyto|mkdir|touch|about|execute|migrations?|seed|dump|proxy|merge|dev-server|trigger|listen|stat|du|start:\S+|functions:\S+|hosting:\S+|emulators:\S+|projects:\S+|use|secret|variable|cache)$/i;
const CLOUD_TELLS =
  `aws gcloud gsutil bq az kubectl helm terraform tofu terragrunt pulumi gh glab heroku vercel netlify firebase flyctl fly doctl hcloud linode-cli wrangler railway render eksctl kops oc minikube kind k3d packer cdk sam
   serverless sls amplify s3cmd rclone sentry-cli stripe twilio oci ibmcloud scw exo civo argocd flux skaffold tilt surge convex neonctl turso planetscale pscale supabase`;
const IN_THE_CLOUD = 'This changes what runs in the cloud, and can replace or delete some of it.';
const ELSEWHERE = /^([a-z][\w+.-]*:\/\/|git::|github\.com\/)/i;
define(CLOUD_TELLS, ({ name, args }) => {
  const text = args.map((a) => a.text);
  const line = text.join(' ');
  if (args.some(couldBeOption)) return [unread()];
  if (CLOUD_SECRETS.test(line)) return [floor('credential')];
  if (/(^|\s)(login|logout|configure|auth\s+\S+|config\s+set\S*)(\s|$)/.test(line) && !/auth\s+(status|list|can-i)/.test(line)) return [is('users')];
  if (CLOUD_RIGHTS.test(line)) return [is('users', 'This changes who can reach or change something in the cloud.')];
  if (name !== 'gh' && !/^s3(api)?$/.test(text[0] ?? '') && !/^(gsutil|rclone|s3cmd)$/.test(name) && text.some((t) => /^(exec|ssh|cp|ssh\S*|start-session|execute-command|run:detached|console|debug|attach|port-forward|sftp|send-command)$/.test(t))) return [is('other_computer')];
  const pays = [...(name === 'stripe' ? stripePays(args) : []), ...cloudBuys(args)];
  if (pays.length > 0) return pays;
  if (/^(kubectl|oc)$/.test(name) && args.some((a, i) => /^(-f|-k|--filename|--kustomize)$/.test(args[i - 1]?.text ?? '') ? ELSEWHERE.test(a.text) : ELSEWHERE.test(a.text.replace(/^(-[fk]|--(filename|kustomize)=)/, '')) && /^-/.test(a.text))) {
    return [unread('Download the manifest to the job folder first, so it can be read, then apply the file.')];
  }
  if (text.some((t) => CLOUD_DELETES.test(t)) || /--replicas[= ]0\b/.test(line)) return [is('data')];
  if (/^(terraform|tofu|terragrunt|pulumi|cdk)$/.test(name)) {
    if (text.some((t) => /^(apply|up|deploy|import|state|taint|untaint|force-unlock|refresh|run-all|bootstrap)$/.test(t))) return [is('data', IN_THE_CLOUD)];
    if (text.some((t) => /^-{1,2}(app|a|chdir|plugin-dir|terragrunt-\S+|exec\S*)(=|$)/.test(t) && !/^-chdir=[\w./-]+$/.test(t))) return [unread()];
  }
  if (/^(gh|glab)$/.test(name)) {
    if (/^(alias|extension|codespace|ssh-key|gpg-key)$/.test(text[0] ?? '')) return [unread()];
    if (text[0] === 'api') return hubApi(args.slice(1));
    if (/^repo (edit|archive|rename|transfer|unarchive)\b/.test(line)) return [is('data', 'This changes the settings of a repository.')];
  }
  if (name === 'rclone' && text.some((t) => /^(sync|move|moveto|delete\S*|cleanup|dedupe|mount|rcd|serve|bisync)$/.test(t))) return [is('data')];
  // A database in the cloud takes SQL as an option.
  const code = args.flatMap((a, i) => {
    const option = /^--?(command|query|sql|e|execute)(=|$)/.exec(a.text);
    return option && /^(wrangler|turso|supabase|neonctl|pscale|bq|heroku)$/.test(name) ? [option[2] === '=' ? from(a, option[0].length) : (args[i + 1] ?? arg(''))] : [];
  });
  if (/^(turso db shell|bq query)\b/.test(`${name} ${line}`)) code.push(...plainArgs(args).slice(-1));
  // The line of a program that another program will run.
  if (args.some((a) => /^--?(exec|post-renderer|command-prefix|editor|kubeconfig|overrides)(=|$)/.test(a.text))) return [unread()];
  if (args.length > 0 && !plainArgs(args).slice(0, 4).some((a) => CLOUD_KNOWN.test(a.text)) && !text.every((t) => /^-{1,2}(version|help|v|h)$/.test(t))) return [unread(`Majarra does not know this form of ${name}, so it cannot tell what it changes.`)];
  // Words that look like a file go to the cloud.
  const files = args.filter((a, i) => i > 0 && !a.text.startsWith('-') && /[/\\]|^[~@]|\.\w+$/.test(a.text) && !/^[a-z][\w+.-]*:\/\//i.test(a.text)).map((a) => (a.text.startsWith('@') ? from(a, 1) : a));
  const glued = args.filter((a) => /^--?[\w-]+=.*(file|fileb):\/\/|^--?[\w-]+=[@/~]/.test(a.text)).map((a) => from(a, (/^--?[\w-]+=(\w+:\/\/|@)?/.exec(a.text)?.[0] ?? '').length));
  const named = args.filter((a) => /^fileb?:\/\//.test(a.text)).map((a) => from(a, a.text.indexOf('//') + 2));
  // They print the keys of the project.
  const tells = /^(heroku config|(terraform|tofu|terragrunt) (output|show|state)|pulumi (config|stack)|supabase status|(fly|flyctl|vercel|netlify|railway|render) (env|config|variables|ssh)|helm get|kubectl get|oc get|gh api|minikube)\b/.test(`${name} ${line}`);
  return [{ act: 'send', files: [...files, ...glued, ...named], text: [], piped: true }, ...code.map(sql), ...(tells ? [{ act: 'tells' as const }] : [])];
});
/** `gh api`: reading goes, a word in a discussion is a message, and everything else changes the repository. */
function hubApi(args: readonly Arg[]): Act[] {
  const o = new Options(args, '-X:f:F:H:iq:t:p: --method: --raw-field: --field: --header: --include --jq: --template: --paginate --slurp --input: --cache: --hostname: --preview: --silent --verbose');
  if (o.strange !== null || o.loose) return [unread()];
  const fields = o.values('f', 'F', 'raw-field', 'field');
  const files = [...o.values('input').filter((f) => f.text !== '-'), ...o.values('F', 'field').flatMap((f) => (/^[^=]*=@./.test(f.text) ? [from(f, f.text.indexOf('@') + 1)] : []))];
  const method = lower(o.values('X', 'method').at(-1)) || (fields.length > 0 || o.has('input') ? 'post' : 'get');
  const path = o.rest[0]?.text ?? '';
  const send: Act = { act: 'send', files, text: [...fields, ...o.rest], piped: true };
  if (path === 'graphql') {
    const query = fields.find((f) => f.text.startsWith('query='))?.text.slice(6).replace(/#[^\n]*/g, ' ');
    return query !== undefined && !/\b(mutation|subscription)\b/.test(query) && !query.includes(HOLE) ? [send] : [is('data', 'This changes something on GitHub.')];
  }
  const speaks = method === 'post' && /(^|\/)(issues|comments|labels|reviews|replies|reactions|dispatches|statuses|check-runs|releases|pulls|gists)$/.test(path);
  return [send, ...(method === 'get' || speaks ? [] : [is('data', 'This changes something on GitHub.')])];
}
define('ssh scp sftp mosh telnet rsh rlogin ftp lftp tftp nc ncat netcat plink pscp psexec winrs ssh-keyscan autossh sshfs ansible ansible-playbook salt chef knife puppet capistrano vagrant', ({ name, args }) => {
  const scans = /^(nc|ncat|netcat)$/.test(name) && args.every((a) => /^-[zvnuw46]+$|^[\w.:-]+$/.test(a.text)) && args.some((a) => /^-[a-z]*z/.test(a.text));
  return [scans ? go : is('other_computer')];
});
const LOCAL_URL = /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/]|$)/i;
/** A path of a service of this computer that belongs to one thing the project made, not a whole index or database. */
const ONE_THING = /^(https?:\/\/)?[^/]+\/.*\/?[\w-]*\d[\w-]*\/?$|^(https?:\/\/)?[^/]+\/[\w-]+\/[\w-]+/i;
const CURL =
  `-#aA:b:Bc>C:d:D>e:E:fF:gGH:iIjJkK:lL:m:M:nNo>O:pP:qQ:r:RsSt:T:u:U:vVw:xX:y:Y:z:0123446Z --data: --data-ascii: --data-binary: --data-raw: --data-urlencode: --json: --form: --form-string: --form-escape --upload-file: --output> --output-dir> --create-dirs --config: --header: --request: --request-target: --user: --url: --url-query: --cookie: --cookie-jar>
   --cert: --cert-type: --key: --key-type: --cacert< --capath< --pass: --proxy: --proxy-user: --proxy-header: --noproxy: --socks5: --socks5-hostname: --max-time: --connect-timeout: --retry: --retry-delay: --retry-max-time: --retry-all-errors --retry-connrefused --write-out: --dump-header> --user-agent: --referer: --resolve: --connect-to: --etag-save> --etag-compare<
   --trace> --trace-ascii> --trace-time --stderr> --netrc --netrc-optional --netrc-file: --location --location-trusted --silent --show-error --fail --fail-with-body --fail-early --include --head --get --insecure --verbose --compressed --remote-name --remote-name-all --remote-header-name --remote-time --range: --continue-at: --limit-rate: --speed-limit: --speed-time:
   --http1.0 --http1.1 --http2 --http2-prior-knowledge --http3 --ipv4 --ipv6 --tlsv1 --tlsv1.0 --tlsv1.1 --tlsv1.2 --tlsv1.3 --tls-max: --ciphers: --ssl-reqd --ssl --no-buffer --no-progress-meter --progress-bar --parallel --parallel-max: --parallel-immediate --next --globoff --path-as-is --keepalive-time: --no-keepalive --tcp-nodelay --tcp-fastopen --interface:
   --local-port: --max-redirs: --max-filesize: --post301 --post302 --post303 --proto: --proto-default: --proto-redir: --raw --time-cond: --unix-socket: --abstract-unix-socket: --aws-sigv4: --oauth2-bearer: --basic --digest --anyauth --negotiate --ntlm --junk-session-cookies --doh-url: --expect100-timeout: --clobber --no-clobber --remove-on-error --styled-output --no-styled-output
   --variable: --engine: --dns-servers: --tr-encoding --use-ascii --append --version --manual --disable --http0.9 --crlf`.replace('-#aA:', '-aA:').replace('lL:m:', 'lLm:').replace('nNo>O:p', 'nNo>Op').replace('0123446Z', '012346Z').replace('vVw:xX:', 'vVw:x:X:');
define('curl', ({ args }) => {
  const o = new Options(args.map((a) => (a.text === '-#' ? { ...a, text: '--progress-bar' } : a)), CURL);
  if (o.strange !== null) return [unread(`Majarra does not know the option ${/^-/.test(o.strange) ? o.strange : `--${o.strange}`} of curl, so it cannot tell what it sends.`)];
  if (o.loose || o.has('K', 'config', 'engine', 'variable', 'abstract-unix-socket')) return [unread()];
  if (o.has('unix-socket')) return [is('users', 'This talks to a service of this computer through its socket, which can hold rights over the whole computer.')];
  const files: Arg[] = [...o.paths('<'), ...o.values('b', 'cookie').filter((a) => !a.text.includes('=')), ...o.values('E', 'cert', 'key', 'netrc-file')];
  const text: Arg[] = [...o.rest, ...o.values('url', 'data-raw', 'form-string', 'A', 'user-agent', 'e', 'referer', 'X', 'request', 'proxy-header', 'u', 'user', 'oauth2-bearer', 'request-target')];
  let piped = false;
  const upload = (file: Arg): void => {
    if (/^[-.]$/.test(file.text)) piped = true;
    else files.push(file);
  };
  // curl reads `{a,b}` and `[1-9]` in these itself.
  if (o.values('T', 'upload-file').some((f) => /[{[]/.test(f.text))) return [unread()];
  for (const file of o.values('T', 'upload-file')) upload(file);
  for (const a of o.values('F', 'form')) {
    const mark = /^[^=]*=[@<]/.exec(a.text)?.[0];
    if (mark === undefined) {
      // A part can take its headers from a file too.
      if (/;\s*headers=[@<]/.test(a.text)) return [unread()];
      text.push(a);
      continue;
    }
    const names = formFiles(a.text.slice(mark.length));
    if (names === null) return [unread('Write one file for each -F, with no quotes in it.')];
    for (const name of names) upload({ ...a, text: name });
  }
  // `@file`, and for data-urlencode and url-query `name@file` too.
  for (const a of o.values('d', 'data', 'data-ascii', 'data-binary', 'json', 'H', 'header')) {
    if (a.text.startsWith('@')) upload(from(a, 1));
    else text.push(a);
  }
  for (const a of o.values('data-urlencode', 'url-query')) {
    const mark = /^[^=@]*@/.exec(a.text)?.[0];
    if (mark !== undefined) upload(from(a, mark.length));
    else text.push(a);
  }
  const saved = [...o.paths('>').filter((p) => p.text !== '-'), ...(o.has('O', 'remote-name', 'remote-name-all') ? [arg('.')] : [])];
  const urls = [...o.rest, ...o.values('url')];
  const deletes = o.values('X', 'request').some((m) => !m.known || /^delete$/i.test(m.text)) && !urls.every((u) => LOCAL_URL.test(u.text) && ONE_THING.test(u.text) && !/\/_all\b|\*/.test(u.text));
  return [
    { act: 'send', files, text, piped },
    { act: 'write', paths: saved },
    { act: 'read', paths: urls.filter((t) => /^file:/i.test(t.text)) },
    ...(deletes ? [is('data', 'This deletes something on a web service.')] : []),
    ...(o.values('X', 'request').some((m) => !/^(get|head|options)$/i.test(m.text)) || (o.has('d', 'data', 'data-ascii', 'data-binary', 'data-raw', 'data-urlencode', 'json', 'F', 'form', 'form-string', 'T', 'upload-file') && !o.has('G', 'get')) ? paysAt(urls, args) : []),
  ];
});
/** The names in `-F name=@a,b;type=x`, as curl reads them: quotes, and more than one name; null when they cannot be read. */
function formFiles(value: string): string[] | null {
  const names: string[] = [];
  let i = 0;
  while (i <= value.length) {
    let name = '';
    while (value[i] === ' ') i++;
    if (value[i] === '"') {
      for (i++; i < value.length && value[i] !== '"'; i++) name += value[i] === '\\' && /["\\]/.test(value[i + 1] ?? '') ? (value[++i] ?? '') : value[i];
      if (value[i++] !== '"') return null;
    } else while (i < value.length && !/[,;]/.test(value[i] ?? '')) name += value[i++] ?? '';
    names.push(name.trim());
    // `;type=`, `;filename=` and the like say something about the part.
    while (value[i] === ';') {
      const part = /;\s*(type|filename|encoder|headers)=("(?:\\.|[^"\\])*"|[^;,"]*)/y;
      part.lastIndex = i;
      const m = part.exec(value);
      if (!m || m[1] === 'headers') return null;
      i = part.lastIndex;
    }
    if (i >= value.length) return names;
    if (value[i] !== ',') return null;
    i++;
  }
  return names;
}
define('wget', ({ args }) => {
  const o = new Options(
    args,
    '-O>P>i:e:o>a>U:T:t:B:l:R:A:D:I:X:Q:w:qvdbcNSrkKpmHLnxEhV46F --output-document> --directory-prefix> --input-file: --execute: --post-data: --post-file: --body-data: --body-file: --method: --header: --user: --password: --use-askpass: --output-file> --append-output> --config: --tries: --timeout: --quiet --verbose --no-verbose --continue --timestamping --no-clobber --recursive --level: --no-parent --page-requisites --convert-links --mirror --adjust-extension --span-hosts --accept: --reject: --accept-regex: --reject-regex: --domains: --user-agent: --referer: --no-check-certificate --show-progress --progress: --spider --server-response --content-disposition --trust-server-names --max-redirect: --wait: --random-wait --limit-rate: --retry-connrefused --waitretry: --no-cookies --load-cookies: --save-cookies> --compression: --inet4-only --inet6-only --https-only --secure-protocol: --no-hsts --hsts-file: --restrict-file-names: --no-directories --no-host-directories --force-directories --cut-dirs: --ca-certificate< --certificate: --private-key: --delete-after --background --read-timeout: --connect-timeout: --dns-timeout:',
  );
  if (o.strange !== null || o.loose || o.has('e', 'execute', 'use-askpass', 'config', 'i', 'input-file')) return [unread()];
  const saved = o.values('O', 'output-document', 'P', 'directory-prefix');
  return [
    { act: 'send', files: [...o.values('post-file', 'body-file', 'load-cookies', 'certificate', 'private-key'), ...o.paths('<')], text: [...o.rest, ...o.values('post-data', 'body-data', 'header', 'U', 'user-agent', 'referer', 'user', 'password')], piped: false },
    { act: 'write', paths: [...o.paths('>').filter((p) => p.text !== '-'), ...(saved.length > 0 ? [] : [arg('.')])] },
    ...(o.values('method').some((m) => !m.known || /^delete$/i.test(m.text)) ? [is('data', 'This deletes something on a web service.')] : []),
    ...(o.has('post-data', 'post-file', 'body-data', 'body-file', 'method') ? paysAt(o.rest, args) : []),
  ];
});
define('http https xh httpie', ({ args }) => {
  const o = new Options(args, '-jfa:A:hbmvo>dcFIqp:s:Px: --json --form --multipart --auth: --auth-type: --headers --body --meta --verbose --print: --output> --download --continue --follow --ignore-stdin --verify: --timeout: --check-status --quiet --session: --session-read-only: --pretty: --style: --stream --raw: --bearer: --offline --compress --max-redirects: --proxy: --http-version:');
  if (o.strange !== null || o.loose) return [unread()];
  if (o.rest.some((a) => /^delete$/i.test(a.text))) return [is('data', 'This deletes something on a web service.')];
  // `field@file`, `field=@file`, `field:=@file` and `header:@file`.
  const files = o.rest.flatMap((a) => {
    const mark = /^[^@/=:]*(=|:=|:|==)?@/.exec(a.text)?.[0];
    return mark === undefined ? [] : [from(a, mark.length)];
  });
  // With something to send and no word for it, it posts.
  const posts = !o.rest.some((a) => /^(get|head|options)$/i.test(a.text)) && (o.rest.some((a) => /^(post|put|patch)$/i.test(a.text)) || o.has('raw') || o.rest.some((a) => /^[\w[\].-]+(=|:=|@)/.test(a.text)));
  return [{ act: 'send', files, text: [...o.rest, ...o.values('raw', 'bearer', 'a', 'auth')], piped: true }, ...filesOf(o), ...(posts ? paysAt(o.rest.filter((a) => /[./]/.test(a.text)), args) : [])];
});
define('aria2c axel', known('-x:s:d>o>n:j:cqk:Z --dir> --out> --split: --max-connection-per-server: --continue= --quiet --max-concurrent-downloads: --min-split-size: --header: --user-agent: --file-allocation: --allow-overwrite= --auto-file-renaming= --summary-interval: --num-connections: --output> --checksum:', (o) => [{ act: 'send', files: [], text: [...o.rest, ...o.values('header')], piped: false }, ...filesOf(o), { act: 'write', paths: [arg('.')] }]));

// ---------------------------------------------------------------- containers

const RUN_SPEC =
  '=-aditPqTe:v:p:w:u:h:l:m:c: --name: --env: --env-file: --volume: --mount: --publish: --publish-all --workdir: --user: --hostname: --label: --label-file: --network: --net: --network-alias: --entrypoint: --platform: --memory: --memory-swap: --memory-reservation: --cpus: --cpu-shares: --cpuset-cpus: --restart: --add-host: --device: --gpus: --ip: --dns: --dns-search: --log-driver: --log-opt: --shm-size: --tmpfs: --ulimit: --pull: --expose: --link: --cidfile> --cap-add: --cap-drop: --security-opt: --pid: --ipc: --uts: --userns: --cgroupns: --cgroup-parent: --volumes-from: --volume-driver: --group-add: --runtime: --stop-signal: --stop-timeout: --health-cmd: --health-interval: --health-retries: --health-timeout: --health-start-period: --no-healthcheck --rm --remove-orphans --detach --interactive --tty --init --read-only --privileged --sig-proxy= --attach: --quiet --domainname: --mac-address: --sysctl: --use-api-socket --annotation: --storage-opt: --oom-kill-disable --pids-limit: --detach-keys: --no-deps --build --service-ports --use-aliases --no-TTY --quiet-pull --replace'.replace('=-', '= -');
const EXEC_SPEC = '= -ditTe:u:w: --index: --env: --env-file: --user: --workdir: --detach-keys: --privileged --detach --interactive --tty --no-TTY';
const HEAD_SPEC = '= -H:c:l:D --host: --context: --log-level: --config: --tls --tlsverify --tlscacert: --tlscert: --tlskey: --connection: --url: --debug';
const WHOLE = 'This gives a container rights over the whole computer.';
/** The rest of a build: what is made can be put into a folder of this computer. */
const build = (args: readonly Arg[]): Act[] => {
  const o = new Options(args, '= -t:f:o:qm:c: --tag: --file: --build-arg: --target: --platform: --no-cache --pull= --push --load --quiet --progress: --output: --label: --cache-from: --cache-to: --secret: --ssh: --network: --add-host: --build-context: --provenance: --sbom: --metadata-file> --iidfile> --squash --rm= --force-rm --memory: --shm-size: --ulimit: --builder: --no-cache-filter: --compress --attest: --annotation: --isolation: --call: --check --with-dependencies --parallel --set: --print --resolve-image-digests');
  if (o.strange !== null || o.loose || o.has('allow')) return [unread()];
  const into = o.values('o', 'output').map((v) => (v.text.includes('=') ? csv(v.text) : new Map([['dest', v.text]])));
  if (into.some((m) => m === null)) return [unread()];
  return [
    { act: 'write', paths: into.flatMap((m) => (m?.has('dest') === true && m.get('dest') !== '-' ? [arg(m.get('dest') ?? '')] : [])).map((a) => ({ ...a, known: !a.text.includes(HOLE) })) },
    ...filesOf(o),
    { act: 'read', paths: [...o.values('f', 'file'), ...o.rest.filter((a) => a.text !== '-' && !/^(https?|git|ssh):|^git@/.test(a.text))].filter((a) => a.text !== '-') },
    { act: 'read', paths: o.values('secret').flatMap((s) => { const src = csv(s.text)?.get('src') ?? csv(s.text)?.get('source'); return src === undefined ? [] : [arg(src)]; }) },
  ];
};
/** `type=bind,"source=/a,b",dst=/c`: the fields of a line of a CSV file, with the names in lower case; null when it is no such line. */
function csv(line: string): Map<string, string> | null {
  const fields = new Map<string, string>();
  const part = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  for (let i = 0; i < line.length; ) {
    part.lastIndex = i;
    const m = part.exec(line);
    if (!m) return null;
    const field = m[1] !== undefined ? m[1].replaceAll('""', '"') : (m[2] ?? '');
    const eq = field.indexOf('=');
    const name = (eq === -1 ? field : field.slice(0, eq)).trim().toLowerCase();
    if (name === '' || fields.has(name)) return null;
    fields.set(name, eq === -1 ? 'true' : field.slice(eq + 1));
    i = part.lastIndex;
    if (m[3] === '' && i < line.length) return null;
  }
  return fields;
}
/** One `--mount`: the folder of this computer it opens, `none` for a volume, or null when it cannot be read. */
function mounted(text: string): { host: string; inside: string } | 'none' | null {
  const fields = csv(text);
  if (!fields || text.includes('\n')) return null;
  const known = /^(type|source|src|target|dst|destination|readonly|ro|bind-propagation|bind-nonrecursive|bind-recursive|consistency|volume-nocopy|volume-subpath|tmpfs-size|tmpfs-mode|image-subpath)$/;
  if (![...fields.keys()].every((k) => known.test(k))) return null;
  const type = (fields.get('type') ?? 'volume').toLowerCase();
  const host = fields.get('source') ?? fields.get('src') ?? '';
  const inside = fields.get('target') ?? fields.get('dst') ?? fields.get('destination') ?? '';
  if (type === 'tmpfs' || type === 'image') return 'none';
  if (type === 'volume') return /[/\\~]/.test(host) ? null : 'none';
  return type === 'bind' && host !== '' && inside !== '' ? { host, inside } : null;
}
const DOCKER_SHOWS = /^(|ps|images|pull|push|tag|logs|inspect|start|stop|restart|kill|stats|top|port|diff|events|history|info|version|rmi|load|import|commit|wait|pause|unpause|rename|update|attach|search|logout|--version|--help|help|scout|init)$/;
define('docker podman nerdctl', ({ args }) => {
  const o = new Options(args, HEAD_SPEC, true);
  const [first, ...rest] = o.rest;
  if (o.strange !== null || o.head.some(couldBeOption) || first?.known === false || o.has('config')) return [unread()];
  if (o.has('H', 'c', 'host', 'context', 'connection', 'url')) return [is('other_computer')];
  const verb = lower(first);
  if (verb === 'compose') return compose(rest);
  if (!/^(container|image|volume|network|system|builder|buildx|stack|service|swarm|node|secret|config|plugin|context|manifest|trust|machine|pod)$/.test(verb)) return docker(verb, rest);
  const sub = lower(plainArgs(rest)[0]);
  if (verb === 'container' && /^(exec|run|create|rm|cp|export)$/.test(sub)) return docker(sub, rest.slice(1));
  if (/^(image|buildx|builder)$/.test(verb) && /^(build|b)$/.test(sub)) return build(rest.slice(1));
  if (verb === 'image' && sub === 'save') return docker(sub, rest.slice(1));
  if (/^(volume|stack|service|swarm|secret|config)$/.test(verb) && /^(rm|remove|prune|leave|down)$/.test(sub)) return [is('data')];
  if (verb === 'system' && sub === 'prune') return [is('data')];
  if (verb === 'context' && /^(use|create|update|import)$/.test(sub)) return [is('other_computer')];
  if (/^(plugin|trust|machine|context|swarm|node)$/.test(verb) && !/^(|ls|list|inspect|show|ps)$/.test(sub)) return [is('admin')];
  if (verb === 'volume' && sub === 'create') return [rest.some((a) => /device|type|^-d$|--driver/.test(a.text)) ? unread() : go];
  if (/^(stack|service)$/.test(verb) && !/^(|ls|ps|logs|inspect|services|config)$/.test(sub)) return [unread()];
  return [/^(|ls|list|ps|inspect|logs|create|connect|disconnect|rm|remove|prune|pull|push|tag|history|df|info|events|du|version|start|stop|restart|kill|stats|top|use|build|imagetools|bake|load|import|annotate|exists|rename|wait|pause|unpause|port|diff|update|attach|commit)$/.test(sub) ? (sub === 'bake' ? is('package_code') : go) : unread()];
});
define('docker-compose podman-compose', ({ args }) => compose(args));
function compose(args: readonly Arg[]): Act[] {
  const o = new Options(args, '= -f:p: --file: --project-name: --env-file: --profile: --project-directory: --ansi: --progress: --parallel: --compatibility --dry-run --verbose --version --all-resources', true);
  const [first, ...rest] = o.rest;
  if (o.strange !== null || o.head.some(couldBeOption) || first?.known === false) return [unread()];
  const verb = lower(first);
  const up: Act = { act: 'compose', files: o.values('f', 'file'), ...(o.values('project-directory')[0] && { at: o.values('project-directory')[0] }) };
  if (verb === 'exec') return container(rest, EXEC_SPEC, false);
  if (verb === 'run') return [up, ...container(rest, RUN_SPEC, false)];
  if (verb === 'build') return build(rest);
  if (/^(up|create|start|restart|watch)$/.test(verb)) return [up];
  if (/^(down|rm)$/.test(verb)) {
    const d = new Options(rest, '-t:vfs --timeout: --volumes --remove-orphans --rmi: --force --stop');
    return [rest.some((a) => !a.known) || d.strange !== null ? unread() : d.has('v', 'volumes') ? is('data') : go];
  }
  if (verb === 'cp') return docker('cp', rest);
  if (/^(config|convert)$/.test(verb)) return [{ act: 'write', paths: new Options(rest, '-o>q --output>').paths('>') }, { act: 'tells' }];
  return [/^(|ps|logs|pull|push|stop|images|top|events|port|pause|unpause|kill|ls|version|wait|stats|volumes)$/.test(verb) ? go : unread()];
}
function docker(verb: string, args: readonly Arg[]): Act[] {
  if (verb === 'exec') return container(args, EXEC_SPEC, false);
  if (verb === 'run' || verb === 'create') return container(args, RUN_SPEC, true);
  if (/^(build|buildx|builder)$/.test(verb)) return build(args);
  if (verb === 'rm') return [args.some((a) => a.text.startsWith(HOLE)) ? go : args.some((a) => /^-[a-z]*v|^--volumes/.test(a.text)) ? is('data') : go];
  if (verb === 'login') return [is('users')];
  if (verb === 'cp') {
    const [what, to] = plainArgs(args).map((a) => [a]);
    const here = (paths: Arg[] = []): Arg[] => paths.filter((a) => !/^[^/\\]{2,}:/.test(a.text) && a.text !== '-');
    return [{ act: 'read', paths: here(what), deep: true }, { act: 'write', paths: here(to) }];
  }
  if (/^(save|export)$/.test(verb)) return [{ act: 'write', paths: new Options(args, '= -o> --output> --platform:').paths('>') }];
  return [DOCKER_SHOWS.test(verb) ? go : unread()];
}
/** The program in a container, with the folders of the computer it can reach. A new one has nothing else to lose. */
function container(args: readonly Arg[], spec: string, fresh: boolean): Act[] {
  const o = new Options(args, spec, true);
  if (o.strange !== null || o.head.some(couldBeOption)) return [unread(o.strange === null ? undefined : `Majarra does not know the option ${o.strange} of a container.`)];
  const volumes = o.values('v', 'volume');
  const mounts = o.values('mount').map((m) => mounted(m.text));
  if (o.has('privileged', 'device', 'cap-add', 'volumes-from', 'security-opt', 'use-api-socket', 'runtime', 'volume-driver', 'cgroup-parent') || o.values('pid', 'ipc', 'uts', 'userns', 'cgroupns').some((v) => !v.known || /host|container|^ns:/i.test(v.text)) || [...volumes, ...o.values('mount')].some((v) => /(docker|podman|containerd|crio)[\w.-]*\.sock|(^|[=,"])\/(var\/)?run\/?([:,"]|$)/i.test(v.text))) return [is('users', WHOLE)];
  if (mounts.some((m) => m === null)) return [unread('Write the folder as -v folder:/inside.')];
  const shared = [
    ...volumes.flatMap((v) => {
      const at = /^((?:[A-Za-z]:)?[^:]*):([^:]+)/.exec(v.text);
      return at ? [{ host: at[1] ?? '', inside: at[2] ?? '' }] : [];
    }),
    ...mounts.flatMap((m) => (m === null || m === 'none' ? [] : [m])),
  ].filter((s) => /[/\\.~]/.test(s.host) || s.host.includes(HOLE));
  const hosts = shared.map((s) => ({ text: s.host, known: !s.host.includes(HOLE), glob: false }));
  const program = [...o.values('entrypoint'), ...o.rest.slice(1)];
  const at = o.values('w', 'workdir')[0];
  return [
    ...filesOf(o),
    // A folder a container can reach is a folder it can read and change.
    { act: 'write', paths: hosts },
    { act: 'read', paths: hosts, deep: true },
    ...(program.length > 0 ? [{ act: 'argv' as const, args: program, container: true, ...(fresh && { mounts: shared }), ...(at && { at }) }] : []),
  ];
}
define('wsl', ({ args }) => {
  const o = new Options(args, '-d:u:elvts: --distribution: --user: --cd: --exec --list --verbose --running --all --online --quiet --status --version --shutdown --terminate --unregister --install --update --import --export --mount --unmount --set-default: --set-version: --set-default-version: --system --shell-type: --manage --help', true);
  if (o.has('unregister')) return [is('data')];
  if (o.has('install', 'update', 'import', 'export', 'mount', 'unmount', 'set-default', 's', 'set-version', 'set-default-version', 'manage')) return [is('system_packages')];
  if (o.has('l', 'list', 'status', 'version', 'shutdown', 't', 'terminate', 'help')) return [go];
  if (o.strange !== null || o.head.some(couldBeOption)) return [unread()];
  if (o.has('e', 'exec')) return inner(o.rest);
  if (o.rest.length === 0) return [{ act: 'input', lang: 'posix' }];
  // Without --exec the shell in there reads the line again, and whether it still sees the quotes depends on the shell out here.
  return [{ act: 'text', text: joined(o.rest), shell: 'posix' }, ...(o.rest.some((a) => /[\s"'\\$`]/.test(a.text)) ? inner(o.rest) : [])];
});

// ---------------------------------------------------------------- git

/** Settings that only change how git shows or names things. Others can start a program. */
const GIT_SETTINGS =
  /^(user\.(name|email|signingkey)|init\.defaultbranch|core\.(autocrlf|eol|filemode|longpaths|ignorecase|quotepath|symlinks|safecrlf)|pull\.(rebase|ff)|push\.(default|autosetupremote|followtags)|fetch\.prune|color\.\S+|safe\.directory|remote\.\S+\.(url|fetch)|branch\.\S+\.(remote|merge|rebase|description)|merge\.(ff|conflictstyle)|rebase\.(autostash|autosquash)|commit\.gpgsign|advice\.\S+|http\.(postbuffer|version)|rerere\.enabled|diff\.(algorithm|colormoved)|column\.ui|help\.autocorrect)$/i;
const LOOKS = '-pusSzwbBMCDRaiqevkclrmtxyhEFPGWf#n:U:O:G:L: --oneline --graph --decorate= --no-decorate --all --stat= --shortstat --numstat --dirstat= --summary --name-only --name-status --patch --no-patch --raw --patch-with-stat --format: --pretty= --abbrev= --abbrev-commit --no-abbrev-commit --no-abbrev --date: --since: --until: --after: --before: --author: --committer: --grep: --all-match --invert-grep --regexp-ignore-case --extended-regexp --fixed-strings --perl-regexp --max-count: --skip: --reverse --follow --merges --no-merges --first-parent --topo-order --date-order --author-date-order --branches= --tags= --remotes= --glob: --exclude: --cached --staged --merge-base --word-diff= --word-diff-regex: --color-words= --color= --no-color --color-moved= --unified: --minimal --patience --histogram --diff-algorithm: --ignore-all-space --ignore-space-change --ignore-space-at-eol --ignore-blank-lines --ignore-cr-at-eol --diff-filter: --find-renames= --find-copies= --no-renames --function-context --text --binary --full-index --exit-code --quiet --check --relative= --no-prefix --no-ext-diff --no-textconv --compact-summary --source --left-right --cherry-pick --cherry-mark --boundary --simplify-by-decoration --full-history --ancestry-path --show-signature --cc --no-commit-id --root --pickaxe-regex --pickaxe-all --walk-reflogs --notes= --no-notes --submodule= --ignore-submodules= --no-index --inter-hunk-context: --stat-width: --mailmap --no-mailmap --count --objects --line-prefix: --parents --children --not --stdin --output>'.replace('sSz', 'szS:');
/** The options each word of git is known by. */
const GIT: Readonly<Record<string, string>> = {
  status: '-sbuzv --short --branch --porcelain= --long --untracked-files= --ignored= --show-stash --ahead-behind --no-ahead-behind --renames --no-renames --column=',
  log: LOOKS, diff: LOOKS, show: LOOKS, whatchanged: LOOKS, 'diff-tree': LOOKS, 'diff-index': LOOKS, 'diff-files': LOOKS, 'rev-list': LOOKS, reflog: LOOKS, 'format-patch': `${LOOKS} -o> -n -v:kNs --output-directory> --stdout --cover-letter --numbered --no-numbered --subject-prefix: --signoff --start-number: --thread= --base: --zero-commit --signature: --no-signature --reroll-count:`,
  blame: '-L:wMCCsefncpltbS:h --porcelain --line-porcelain --date: --since: --incremental --show-name --show-number --show-email --root --ignore-rev: --ignore-revs-file< --color-lines --color-by-age', annotate: '',
  describe: '--tags --always --dirty= --abbrev: --all --contains --long --match: --exclude: --exact-match --first-parent --candidates: --broken=',
  'rev-parse': '-q --short= --abbrev-ref= --show-toplevel --git-dir --git-common-dir --is-inside-work-tree --is-bare-repository --verify --symbolic-full-name --symbolic --show-prefix --show-cdup --absolute-git-dir --is-shallow-repository --is-inside-git-dir --branches= --tags= --remotes= --all --quiet --show-current --path-format: --show-object-format --git-path: --show-superproject-working-tree --revs-only --no-revs --sq',
  'ls-files': '-zcdmosuktvx:X<fi --cached --deleted --modified --others --stage --unmerged --killed --exclude: --exclude-from< --exclude-standard --ignored --full-name --error-unmatch --recurse-submodules --deduplicate --eol --directory --no-empty-directory --format: --abbrev=',
  'ls-tree': '-drtlz --name-only --name-status --full-name --full-tree --abbrev= --long --format: --object-only', 'ls-remote': '-htq --heads --branches --tags --refs --quiet --exit-code --get-url --sort: --symref',
  'cat-file': '-tspe --batch= --batch-check= --batch-all-objects --follow-symlinks --unordered', shortlog: '-snec --numbered --summary --email --group: --since: --until: --no-merges --all', 'name-rev': '--name-only --tags --refs: --all --always --no-undefined',
  'for-each-ref': '--format: --sort: --count: --points-at: --merged= --no-merged= --contains= --no-contains= --shell --python --exclude: --ignore-case', 'merge-base': '-a --all --octopus --is-ancestor --fork-point --independent', 'count-objects': '-vH --verbose --human-readable',
  fsck: '--full --no-dangling --lost-found --unreachable --strict --connectivity-only --no-reflogs --verbose --no-progress', help: '-ag --all --guides', version: '--build-options', var: '-l', 'check-ignore': '-qvnz --quiet --verbose --non-matching --no-index --stdin', 'check-attr': '-az --all --cached --stdin', cherry: '-v --abbrev=', 'range-diff': `${LOOKS} --creation-factor: --no-dual-color --left-only --right-only`,
  'show-ref': '-dsqh --head --heads --tags --branches --dereference --hash= --verify --quiet --abbrev= --exists', 'symbolic-ref': '-qm: --short --quiet', 'verify-commit': '-v --verbose --raw', 'verify-tag': '-v --verbose --raw --format:',
  add: '-AufnvN --all --update --force --dry-run --verbose --intent-to-add --renormalize --ignore-errors --ignore-removal --no-ignore-removal --no-all --chmod: --refresh --sparse --pathspec-from-file<', stage: '-AufnvN --all --update',
  commit: '-am:F<C:qvnsS=u=t<o --all --message: --file< --author: --date: --amend --no-edit --allow-empty --allow-empty-message --no-verify --signoff --no-signoff --gpg-sign= --no-gpg-sign --reuse-message: --fixup: --squash: --reset-author --only --include --dry-run --quiet --verbose --trailer: --cleanup: --status --no-status --short --porcelain --untracked-files= --template< --no-post-rewrite',
  init: '-qb: --bare --quiet --initial-branch: --object-format: --shared=', fetch: '-aptfqvn4j:k6 --all --prune --prune-tags --tags --no-tags --force --quiet --verbose --depth: --deepen: --unshallow --shallow-since: --dry-run --jobs: --multiple --recurse-submodules= --no-recurse-submodules --set-upstream --atomic --update-head-ok --update-shallow --filter: --refetch --porcelain --progress --append --keep --upload-pack: --server-option:',
  pull: '-rqvnpts:X:46S=aj:k --rebase= --no-rebase --ff --ff-only --no-ff --squash --no-squash --autostash --no-autostash --no-commit --commit --no-edit --quiet --verbose --prune --tags --no-tags --all --depth: --unshallow --strategy: --strategy-option: --stat --no-stat --allow-unrelated-histories --recurse-submodules= --set-upstream --signoff --upload-pack: --no-verify --progress --jobs: --force',
  push: '-uqvfdn46o: --forc --for --set-upstream --tags --follow-tags --no-follow-tags --all --branches --force --force-with-lease= --force-if-includes --mirror --delete --prune --dry-run --quiet --verbose --porcelain --no-verify --atomic --signed= --push-option: --repo: --recurse-submodules= --progress --thin --receive-pack: --exec:',
  clone: '-b:o:qvnljs4u:c: --depth: --branch: --single-branch --no-single-branch --recursive= --recurse-submodules= --shallow-submodules --no-checkout --bare --mirror --origin: --quiet --verbose --progress --filter: --sparse --no-tags --jobs: --shallow-since: --local --no-local --shared --no-hardlinks --also-filter-submodules --remote-submodules --upload-pack: --config: --template:',
  merge: '-m:qvnS=s:X:e --message: --no-ff --ff --ff-only --squash --no-squash --no-commit --commit --no-edit --edit --abort --continue --quit --quiet --verbose --strategy: --strategy-option: --stat --no-stat --allow-unrelated-histories --signoff --no-verify --autostash --log= --gpg-sign= --into-name:',
  rebase: '-iqvnfx:s:X:mrS=p --interactive --onto: --abort --continue --skip --quit --autostash --no-autostash --autosquash --no-autosquash --root --exec: --strategy: --strategy-option: --keep-base --rebase-merges= --no-rebase-merges --force-rebase --no-ff --fork-point --no-fork-point --update-refs --no-update-refs --quiet --verbose --stat --no-stat --no-verify --reapply-cherry-picks --empty: --no-keep-empty --committer-date-is-author-date --signoff --edit-todo --show-current-patch= --reset-author-date --gpg-sign=',
  'cherry-pick': '-xnesm:S=X: --no-commit --edit --abort --continue --skip --quit --mainline: --allow-empty --keep-redundant-commits --signoff --strategy: --strategy-option: --ff --empty:', revert: '-nesm:S=X: --no-commit --edit --no-edit --abort --continue --skip --quit --mainline: --signoff --strategy: --strategy-option:', notes: '-m:F<f --ref: --message: --force',
  lfs: '-lsadnI:X: --all --include: --exclude: --everything --json --long --size --local --skip-smudge --force', 'sparse-checkout': '--cone --no-cone --sparse-index --no-sparse-index', maintenance: '--auto --task: --quiet', 'pack-refs': '--all --prune', repack: '-adqlfA --quiet --window: --depth:', am: '-3sqkcCp:m --3way --abort --continue --skip --quit --signoff --keep-cr --no-verify --reject --whitespace: --show-current-patch=',
  apply: '-3Rvp:C:z --check --stat --numstat --summary --3way --index --cached --intent-to-add --reverse --reject --verbose --quiet --whitespace: --ignore-whitespace --ignore-space-change --recount --unidiff-zero --no-add --allow-empty --include: --exclude: --inaccurate-eof --allow-overlap --binary --directory: --unsafe-paths --apply --build-fake-ancestor>',
  mv: '-fkvn --force --verbose --dry-run', remote: '-vfpdt:m: --verbose --all --push --add --delete --prune --auto --tags --no-tags --mirror: --dry-run', 'request-pull': '-p', 'hash-object': '-wt: --stdin --path: --no-filters', 'write-tree': '--prefix: --missing-ok', 'commit-tree': '-p:m:F<', 'update-index': '-qz --add --remove --refresh --really-refresh --assume-unchanged --no-assume-unchanged --skip-worktree --no-skip-worktree --chmod: --cacheinfo: --force-remove --again --ignore-missing --index-info --stdin', 'read-tree': '-mu --reset --prefix: --empty', grep: '-niIlLcwEFGPhHvoqre:f<A:B:C:pWzr#m:O --line-number --ignore-case --files-with-matches --files-without-match --name-only --count --word-regexp --extended-regexp --fixed-strings --perl-regexp --basic-regexp --only-matching --quiet --cached --untracked --no-index --no-exclude-standard --exclude-standard --and --or --not --all-match --heading --break --show-function --function-context --context: --after-context: --before-context: --max-depth: --max-count: --column --color= --no-color --recursive --null --threads: --recurse-submodules --invert-match --full-name --text',
  branch: '-avrdDmMcCfliqtu:v --all --remotes --list --delete --move --copy --force --verbose --show-current --set-upstream-to: --unset-upstream --track= --no-track --merged= --no-merged= --contains= --no-contains= --sort: --format: --points-at: --column= --no-column --color= --no-color --abbrev: --quiet --edit-description --create-reflog --ignore-case --omit-empty',
  tag: '-am:F<dfln=su:v --annotate --message: --file< --delete --force --list --sort: --format: --contains= --no-contains= --merged= --no-merged= --points-at: --sign --local-user: --verify --column= --color= --no-sign --create-reflog --cleanup: --ignore-case', clean: '-dfnxXqie: --dry-run --force --quiet --exclude: --interactive',
  restore: '-SWps:2m3q --staged --worktree --source: --ours --theirs --merge --conflict: --patch --quiet --progress --pathspec-from-file< --ignore-unmerged --overlay --no-overlay', switch: '-c:C:dfmqt --create: --force-create: --detach --force --discard-changes --merge --orphan: --quiet --track= --no-track --guess --no-guess --conflict: --ignore-other-worktrees --progress --recurse-submodules=',
  checkout: '-b:B:fqtdml23p --orphan: --force --quiet --track= --no-track --detach --merge --ours --theirs --conflict: --patch --guess --no-guess --progress --pathspec-from-file< --overlay --no-overlay --recurse-submodules= --ignore-other-worktrees', rm: '-rfnq --cached --force --dry-run --quiet --ignore-unmatch --pathspec-from-file< --sparse',
  reset: '-qNp --hard --soft --mixed --merge --keep --quiet --no-refresh --patch --intent-to-add --pathspec-from-file<', stash: '-um:kqpaS --include-untracked --message: --keep-index --no-keep-index --quiet --patch --all --staged --index --stat --name-only --name-status', worktree: '-b:B:fdqv --detach --force --porcelain --no-checkout --lock --reason: --track --guess-remote --dry-run --verbose --expire: --orphan',
  gc: '--auto --aggressive --prune= --no-prune --quiet --force --keep-largest-pack', 'filter-repo': '', 'update-ref': '', prune: '', submodule: '-qfbN --init --recursive --remote --merge --rebase --force --quiet --depth: --jobs: --branch: --name: --reference: --recommend-shallow --no-fetch --checkout --all --cached --files --summary-limit: --default --single-branch', bisect: '--term-new: --term-old: --no-checkout --first-parent', bundle: '-q --quiet --progress --all --branches --tags --version: --since:',
  archive: '-o>vl0123456789 --format: --prefix: --output> --worktree-attributes --verbose --remote: --exec: --list --add-file: --mtime:', credential: '', 'credential-store': '', 'credential-cache': '', 'credential-manager': '',
  config: '-lzef:g --list --get --get-all --get-regexp --get-urlmatch --add --unset --unset-all --replace-all --rename-section --remove-section --global --local --system --worktree --file: --blob: --type: --bool --int --path --null --name-only --show-origin --show-scope --default: --edit --includes --no-includes --all --append --value: --fixed-value',
};
export const GIT_HEAD = '-C:c:pPv --git-dir: --work-tree: --namespace: --exec-path= --config-env: --no-pager --paginate --bare --no-replace-objects --literal-pathspecs --no-optional-locks --html-path --man-path --info-path --version --help --icase-pathspecs';
/** After one of these the files in the folder are others than the ones the judge can read. */
const GIT_SWAPS = /^(pull|merge|rebase|cherry-pick|revert|am|apply|switch|checkout|restore|reset|stash|submodule|worktree|bisect|sparse-checkout|lfs)$/;
define('git', (call) => {
  const o = new Options(call.args, GIT_HEAD, true);
  const at = o.values('C')[0];
  const looks = o.rest[0]?.text === 'stash' && /^(list|show)$/.test(o.rest[1]?.text ?? '');
  return [...gitActs(call), ...(GIT_SWAPS.test(o.rest[0]?.text ?? '') && !looks ? [{ act: 'swap' as const, ...(at && { at }) }] : [])];
});
/** With -C the file is named from that folder. */
const patchIn =
  (at: Arg | undefined) =>
  (file: Arg | null): Act => ({ act: 'patch', file: file && at && !/^([/\\~]|[A-Za-z]:)/.test(file.text) ? { ...file, text: `${at.text}/${file.text}`, known: file.known && at.known } : file, ...(at && { at }) });
function gitActs({ args }: Call): Act[] {
  const o = new Options(args, GIT_HEAD, true);
  const [first, ...rest] = o.rest;
  if (o.strange !== null || o.head.some(couldBeOption) || o.has('git-dir', 'work-tree', 'config-env') || o.values('exec-path').length > 0 || first?.known === false) return [unread()];
  if (o.values('c').some((c) => !GIT_SETTINGS.test(c.text.split('=')[0] ?? ''))) return [unread('Leave out the -c setting.')];
  const at = o.values('C')[0];
  const patch = patchIn(at);
  const verb = first?.text ?? '';
  if (verb === '') return [go];
  // Any other word is an alias, or a program called git-something.
  const spec = Object.hasOwn(GIT, verb) ? GIT[verb] : undefined;
  if (spec === undefined) return [unread(`Majarra does not know git ${verb.slice(0, 40)}.`)];
  if (verb === 'submodule' && rest[0]?.text === 'foreach') return [{ act: 'text', text: joined(rest.slice(1).filter((a) => !/^--(recursive|quiet)$/.test(a.text))), shell: 'posix' }];
  if (verb === 'bisect' && rest[0]?.text === 'run') return inner(rest.slice(1));
  const undo = (yes: boolean): Act[] => [yes ? { act: 'undo', ...(at && { at }) } : go];
  if (/^(filter-repo|update-ref|prune)$/.test(verb)) return undo(true);
  if (verb.startsWith('credential')) return [floor('credential')];
  const g = new Options(rest, spec);
  if (g.strange !== null) return [unread(`Majarra does not know the option ${g.strange} of git ${verb}.`)];
  const named = g.rest.map((a) => a.text);
  const vague = rest.some(couldBeOption);
  const files: Act[] = [...filesOf(g), ...(verb === 'diff' && g.has('no-index') ? [{ act: 'read' as const, paths: g.rest }] : [])];
  // These start a program on the other side that the line can name.
  if (/^(clone|fetch|pull|push|ls-remote|archive)$/.test(verb) && (vague || g.has('upload-pack', 'receive-pack', 'exec') || (verb === 'clone' && g.has('u', 'c', 'config', 'template')) || named.some((n) => /^\w+::/.test(n)))) {
    return [unread('Write the name of the remote and of the branch.')];
  }
  switch (verb) {
    case 'push':
      return [g.has('force', 'forc', 'for', 'f', 'force-with-lease', 'force-if-includes', 'mirror', 'delete', 'd', 'prune') || named.some((n) => /^\+|^:|:$/.test(n)) ? is('remote_history') : g.rest.every((a) => a.known) ? go : unread('Write the name of the branch.')];
    case 'clone':
      return [{ act: 'write', paths: [g.rest[1] ?? at ?? arg('.')] }];
    case 'worktree':
      return named[0] === 'add' ? [{ act: 'write', paths: g.rest.slice(1, 2) }] : named[0] === 'move' ? [{ act: 'write', paths: g.rest.slice(1) }] : undo(named[0] === 'remove');
    case 'clean':
      return undo(vague || !g.has('n', 'dry-run') || g.has('f', 'force'));
    case 'reset':
      return undo(vague || g.has('hard', 'merge', 'keep'));
    case 'restore':
      return undo(!g.has('staged', 'S') || g.has('worktree', 'W'));
    case 'switch':
      return undo(vague || g.has('discard-changes', 'f', 'force', 'C', 'force-create'));
    case 'checkout':
      // `git checkout name` can be a branch or a file; only a plain name alone is surely no loss.
      return undo(!(g.has('b', 'orphan') || (rest.length === 1 && /^[\w-]+$/.test(named[0] ?? ''))));
    case 'branch':
      return undo(vague || g.has('d', 'D', 'delete', 'M', 'C', 'f', 'force'));
    case 'tag':
      return undo(vague || g.has('d', 'delete', 'f', 'force'));
    case 'stash':
      return undo(/^(drop|clear)$/.test(named[0] ?? ''));
    case 'reflog':
      return undo(/^(expire|delete)$/.test(named[0] ?? ''));
    case 'gc':
      return undo(g.values('prune').length > 0);
    case 'rm':
      return [g.has('cached') ? go : { act: 'delete', paths: at ? [at] : g.rest }];
    case 'mv':
      return [{ act: 'write', paths: at ? [at] : g.rest }];
    case 'submodule':
      return undo(named[0] === 'deinit');
    case 'bundle':
      return [named[0] === 'create' ? { act: 'write', paths: g.rest.slice(1, 2) } : go];
    case 'apply': {
      if (g.has('unsafe-paths')) return [unread('Apply the patch without --unsafe-paths, so its files stay in the folder.')];
      const into = g.values('directory');
      if (into.some((d) => !d.known || /^([/\\~]|[A-Za-z]:)|(^|[/\\])\.\.([/\\]|$)/.test(d.text))) return [unread('Apply the patch in the folder itself, without --directory.')];
      return [...files, ...(g.has('stat', 'numstat', 'summary', 'check') && !g.has('apply') ? [{ act: 'read' as const, paths: g.rest }] : g.rest.length === 0 ? [patch(null)] : g.rest.map(patch))];
    }
    case 'am':
      return [...files, ...(named.length === 0 && !g.has('abort', 'continue', 'skip', 'quit', 'show-current-patch') ? [patch(null)] : g.rest.map(patch))];
    case 'config': {
      // An address or a header in it can hold a key.
      if (g.has('l', 'list', 'get', 'get-all', 'get-regexp') || /^(get|list)$/.test(named[0] ?? '')) return [go, ...(g.has('l', 'list', 'get-regexp') || !named.some((n) => GIT_SETTINGS.test(n) && !/url/i.test(n)) ? [{ act: 'tells' as const }] : [])];
      const names = named.filter((n) => !/^(set|unset)$/.test(n));
      if (g.has('e', 'edit', 'f', 'file', 'blob', 'rename-section', 'remove-section') || !GIT_SETTINGS.test(names[0] ?? '')) return [names.length === 1 && rest.length === 1 ? go : unread('Leave this git setting to the person.')];
      return [g.has('system') ? is('admin') : g.has('global') ? is('settings') : go];
    }
    case 'remote':
      return [named.some((n) => /^\w+::/.test(n)) ? unread() : go];
    case 'grep':
      return [g.has('O') ? unread() : go, ...files, ...(g.has('no-index') ? [{ act: 'read' as const, paths: g.rest.slice(1) }] : [])];
    case 'lfs':
      return [/^(prune|uninstall|migrate|custom-transfer)$/.test(named[0] ?? '') ? undo(true)[0] ?? go : go];
    case 'rebase':
      if (g.has('x', 'exec')) return g.values('x', 'exec').map((text) => ({ act: 'text', text, shell: 'posix' }));
      if (g.has('i', 'interactive', 'edit-todo')) return [unread()];
  }
  return [go, ...files];
}

// ---------------------------------------------------------------- opening things, and Windows programs

const INSTALLER = /\.(exe|msi|msix|appx|deb|rpm|pkg|dmg|appimage|run)$/i;
export const isInstaller = (path: string): boolean => INSTALLER.test(path);
export const opens: Handler = ({ args }) => {
  const target = plainArgs(args)[0];
  if (!target?.known) return [unread()];
  if (/^(https?|mailto):/i.test(target.text)) return [go];
  if (/^[\w+.-]{2,}:/.test(target.text) || INSTALLER.test(target.text) || /\.(bat|cmd|ps1|vbs|js|sh|command|app|scr|lnk|jar)$/i.test(target.text) || !/[./\\]/.test(target.text)) return [unread('Start the program by its name.')];
  return [{ act: 'read', paths: [target] }];
};
define('open xdg-open explorer gnome-open wslview', opens);
define('mshta rundll32 regsvr32 cscript wscript installutil regasm bitsadmin forfiles hh pcalua conhost control odbcconf cmstp', () => [unread()]);
define('certutil', ({ args }) => [/^[-/]hashfile$/i.test(args[0]?.text ?? '') ? go : unread()]);
define('wmic', ({ args }) => {
  const line = joined(args).text.toLowerCase();
  return [line.includes('/node') ? is('other_computer') : /\b(call|delete|create|set)\b/.test(line) ? unread() : go];
});
define('sc', ({ args }) => (args[0]?.text.startsWith('\\\\') === true ? [is('other_computer')] : service(lower(args[0]), args.slice(1, 2))));
define('xcopy robocopy', ({ args }) => {
  const flags = args.filter((a) => a.text.startsWith('/')).map((a) => a.text.toLowerCase());
  const [what, to] = args.filter((a) => !a.text.startsWith('/')).map((a) => [a]);
  if (flags.some((f) => /^\/(job|if|save)/.test(f))) return [unread()];
  return [
    { act: 'read', paths: what ?? [], deep: true },
    { act: 'write', paths: to ?? [arg('.')] },
    ...(flags.some((f) => /^\/(mir|purge)/.test(f)) ? [{ act: 'delete' as const, paths: to ?? [] }] : []),
    ...(flags.some((f) => /^\/mov/.test(f)) ? [{ act: 'delete' as const, paths: what ?? [] }] : []),
  ];
});

/** The shell that reads a language, when it is one. */
export const shellOf = (lang: Lang): Shell | null => (lang === 'posix' || lang === 'cmd' || lang === 'powershell' ? lang : null);
