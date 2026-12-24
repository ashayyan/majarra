import { arg, type Arg } from './command-parse.js';
import { isProgram, moved, opens, programActs, registry, service } from './command-classes.js';
import { Params, changesWhatRuns, floor, go, is, joined, lower, plainArgs, unread, words, type Act, type Call, type Handler } from './command-table.js';

/** The commands cmd and PowerShell have of their own (God mode). Everything else is a program: command-classes.ts. */

/** What a program start does in its shell, or null when Majarra does not know it. */
export function actsOf(call: Call): Act[] | null {
  if (call.shell === 'cmd') return CMD.get(call.name)?.(call) ?? programActs(call);
  if (call.shell !== 'powershell') return programActs(call);
  const name = PS_ALIASES.get(call.name) ?? call.name;
  const own = CMDLETS.get(name);
  if (own) return own({ ...call, name });
  if (/^(get|test|select|measure|sort|group|compare|convertto|convertfrom|join|split|show|find|search|wait|receive)-[a-z]+$/.test(name)) return [{ act: 'read', paths: plainArgs(call.args) }];
  return /^write-[a-z]+$/.test(name) ? [go] : programActs(call);
}

/** A name that a file on the way of a program could take over. */
export const knownProgram = (name: string): boolean => isProgram(name) || CMDLETS.has(name);

// ---------------------------------------------------------------- cmd

const CMD = new Map<string, Handler>();
const cmd = (names: string, handler: Handler): void => {
  for (const name of words(names)) CMD.set(name, handler);
};
const notFlags = (args: readonly Arg[]): Arg[] => args.filter((a) => !/^\/[A-Za-z?-]/.test(a.text));
cmd('del erase rd rmdir', ({ args }) => [{ act: 'delete', paths: notFlags(args) }]);
cmd('copy', ({ args }) => {
  const paths = notFlags(args);
  return [
    { act: 'read', paths: paths.slice(0, 1) },
    { act: 'write', paths: paths.length > 1 ? paths.slice(-1) : [arg('.')] },
  ];
});
cmd('move ren rename', ({ args }) => moved(notFlags(args).slice(0, 1), notFlags(args).slice(1)));
cmd('md mkdir', ({ args }) => [{ act: 'write', paths: notFlags(args) }]);
cmd('mklink', ({ args }) => [
  { act: 'link', paths: notFlags(args).slice(0, 1) },
  { act: 'write', paths: notFlags(args).slice(0, 1) },
  { act: 'read', paths: notFlags(args).slice(1) },
]);
cmd('type more dir find findstr sort fc comp tree where', ({ name, args }) => [{ act: 'read', paths: name === 'where' ? [] : notFlags(args).slice(name.startsWith('find') ? 1 : 0) }]);
cmd('call', ({ args }) => [args.length === 0 || args[0]?.text.startsWith(':') === true ? go : { act: 'argv', args }]);
cmd('start', ({ args }) => {
  // The first quoted word is the title of the window.
  const rest = notFlags(args);
  return started(/^$|\s/.test(rest[0]?.text ?? 'x') ? rest.slice(1) : rest);
});
cmd('assoc ftype', ({ args }) => [args.length === 0 ? go : is('admin')]);
cmd('verify echo', () => [go]);
const started = (args: readonly Arg[]): Act[] => [args.length === 0 || /^https?:/i.test(args[0]?.text ?? '') ? go : { act: 'argv', args }];

// ---------------------------------------------------------------- PowerShell

const CMDLETS = new Map<string, Handler>();
const cmdlet = (names: string, handler: Handler): void => {
  for (const name of words(names)) CMDLETS.set(name, handler);
};
const PS_ALIASES = new Map(
  Object.entries({
    'remove-item': 'rm del ri erase rd rmdir',
    'copy-item': 'cp copy cpi',
    'move-item': 'mv move mi',
    'rename-item': 'ren rni',
    'get-childitem': 'ls dir gci',
    'get-content': 'cat type gc',
    'write-output': 'echo write',
    'new-item': 'ni md mkdir',
    'add-content': 'ac',
    'clear-content': 'clc',
    'set-item': 'si',
    'clear-item': 'cli',
    'set-itemproperty': 'sp',
    'remove-itemproperty': 'rp',
    'invoke-webrequest': 'iwr',
    'invoke-restmethod': 'irm',
    'invoke-expression': 'iex',
    'invoke-command': 'icm',
    'invoke-item': 'ii',
    'start-process': 'start saps',
    'stop-process': 'kill spps',
    'start-service': 'sasv',
    'stop-service': 'spsv',
    'start-job': 'sajb',
    'set-location': 'cd sl chdir pushd',
    'pop-location': 'popd',
    'foreach-object': 'foreach %',
    'where-object': 'where ?',
    'select-object': 'select',
    'sort-object': 'sort',
    'measure-object': 'measure',
    'group-object': 'group',
    'compare-object': 'diff compare',
    'format-table': 'ft',
    'format-list': 'fl',
    'tee-object': 'tee',
    'get-process': 'ps gps',
    'get-service': 'gsv',
    'get-command': 'gcm',
    'get-item': 'gi',
    'get-itemproperty': 'gp',
    'get-location': 'pwd gl',
    'get-history': 'history h',
    'select-string': 'sls',
    'new-psdrive': 'ndr mount',
    'set-alias': 'sal nal',
    'import-module': 'ipmo',
    'start-sleep': 'sleep',
    'clear-host': 'cls clear',
    'set-variable': 'sv set nv',
    'out-host': 'oh',
  }).flatMap(([name, aliases]) => aliases.split(' ').map((alias) => [alias, name] as const)),
);

const REGISTRY = /^(hk[a-z]{1,3}:|hkey_|registry::|microsoft\.powershell\.core)/i;
const DRIVE = /^(env|variable|function|alias|cert|wsman):/i;
/** A path of PowerShell can also be a key of the registry, a variable or a function. */
function places(paths: readonly Arg[], then: 'write' | 'delete'): Act[] {
  const keys = paths.filter((p) => REGISTRY.test(p.text));
  const drives = paths.filter((p) => DRIVE.test(p.text));
  const files = paths.filter((p) => !keys.includes(p) && !drives.includes(p));
  const all: Act[] = [
    ...keys.flatMap((k) => (k.known ? registry(k.text, then === 'delete') : [unread()])),
    ...drives.map((d) => (/^(env|variable):/i.test(d.text) && !changesWhatRuns(d.text.replace(/^\w+:[\\/]?/, '')) ? go : unread())),
  ];
  if (files.length > 0 || all.length === 0) all.push(then === 'delete' ? { act: 'delete', paths: files, piped: true } : { act: 'write', paths: files });
  return all;
}
cmdlet('remove-item clear-item', ({ args }) => places(new Params(args).paths('stream'), 'delete'));
/** What is copied or moved, and to where. */
function fromTo(p: Params): { what: Arg[]; to: Arg[] } {
  const named = p.values('destination', 'newname');
  const to = named.length > 0 ? named : p.rest.length > 1 || p.values('path', 'literalpath').length > 0 ? p.rest.slice(-1) : [];
  return { what: [...p.values('path', 'literalpath'), ...p.rest.filter((r) => !to.includes(r))], to: to.length > 0 ? to : [arg('.')] };
}
cmdlet('copy-item', ({ args }) => {
  const p = new Params(args, 'container');
  if (p.has('tosession') || p.has('fromsession')) return [is('other_computer')];
  const { what, to } = fromTo(p);
  return [{ act: 'read', paths: what, deep: p.has('recurse') }, ...places(to, 'write')];
});
cmdlet('move-item rename-item', ({ args }) => {
  const { what, to } = fromTo(new Params(args));
  return [...what, ...to].some((a) => REGISTRY.test(a.text) || DRIVE.test(a.text)) ? places([...what, ...to], 'write') : moved(what, to);
});
const writes: Handler = ({ args }) => {
  const p = new Params(args, 'notypeinformation');
  const named = p.values('path', 'literalpath', 'filepath', 'pspath');
  return places(named.length > 0 ? named : p.rest.slice(0, 1), 'write');
};
cmdlet('set-content add-content clear-content out-file tee-object export-csv export-clixml set-item', writes);
// Set-Content on Windows PowerShell, the service program on PowerShell 7.
cmdlet('sc', (call) => (/^(query\w*|qc|start|stop|config|delete|create|failure|sdset|pause|continue|\\\\.*)$/i.test(call.args[0]?.text ?? '') ? (programActs(call) ?? [unread()]) : writes(call)));
cmdlet('new-item', ({ args }) => {
  const p = new Params(args);
  const at = [...p.values('path'), ...p.rest];
  const folder = at[0] ?? arg('.');
  const names = p.values('name');
  const target = p.values('value', 'target');
  const made = names.length > 0 ? names.map((n) => ({ ...n, text: `${folder.text}/${n.text}`, known: n.known && folder.known })) : at;
  const plain = p.values('itemtype', 'type').every((t) => /^(file|directory|f|d)$/i.test(t.text));
  return [...places(made, 'write'), ...(plain ? [] : [{ act: 'link' as const, paths: made }, { act: 'read' as const, paths: target }])];
});
cmdlet('set-itemproperty new-itemproperty remove-itemproperty clear-itemproperty rename-itemproperty', ({ args }) => {
  const p = new Params(args);
  const path = p.values('path', 'literalpath')[0];
  const [at, name] = path ? [path, p.values('name')[0] ?? p.rest[0]] : [p.rest[0], p.values('name')[0] ?? p.rest[1]];
  if (!at) return [unread()];
  // The value's name belongs to the key it is in.
  return places([/^(hk|registry)/i.test(at.text) ? { ...at, text: `${at.text}\\${name?.text ?? ''}`, known: at.known && name?.known !== false } : at], 'write');
});
cmdlet('compress-archive expand-archive', ({ args }) => {
  const p = new Params(args, 'update');
  const to = [...p.values('destinationpath'), ...p.rest.slice(p.values('path', 'literalpath').length > 0 ? 0 : 1)];
  return [
    { act: 'read', paths: [...p.values('path', 'literalpath'), ...p.rest.slice(0, 1)], deep: true },
    { act: 'write', paths: to.length > 0 ? to : [arg('.')] },
  ];
});
cmdlet('get-content', ({ args }) => [{ act: 'read', paths: new Params(args).paths('totalcount', 'tail', 'readcount', 'delimiter') }]);
cmdlet('get-childitem get-item get-itemproperty resolve-path test-path', ({ args }) => [{ act: 'read', paths: new Params(args).paths('attributes', 'pathtype', 'name') }]);
cmdlet('select-string', ({ args }) => {
  const p = new Params(args, 'simplematch casesensitive quiet list notmatch allmatches');
  return [{ act: 'read', paths: [...p.values('path', 'literalpath'), ...p.rest.slice(p.values('pattern').length > 0 ? 0 : 1)] }];
});
cmdlet(
  `foreach-object where-object select-object sort-object group-object measure-object measure-command format-table format-list format-wide format-custom out-null out-string out-host out-default compare-object get-location
   get-command get-process get-service get-history clear-host start-sleep new-guid new-timespan remove-variable remove-job remove-module get-random read-host update-help set-strictmode set-psdebug`,
  () => [go],
);
cmdlet('set-location push-location', ({ args }) => [{ act: 'cd', to: new Params(args).paths()[0] ?? 'home' }]);
cmdlet('pop-location', () => [{ act: 'cd', to: null }]);
cmdlet('get-credential convertfrom-securestring get-secret unprotect-cmsmessage export-pfxcertificate get-storedcredential', () => [floor('credential')]);
cmdlet('invoke-expression', ({ args }) => {
  const p = new Params(args);
  const text = [...p.values('command'), ...p.rest];
  return [text.length > 0 ? { act: 'text', text: joined(text), shell: 'powershell' } : { act: 'input', lang: 'powershell' }];
});
cmdlet('invoke-command start-job start-threadjob', ({ args }) => {
  const p = new Params(args);
  if (p.values('computername', 'cn', 'session', 'hostname', 'vmname', 'connectionuri', 'containerid').length > 0) return [is('other_computer')];
  // A block is read where it stands.
  const file = p.values('filepath')[0];
  return [file ? { act: 'file', path: file, lang: 'powershell' } : go];
});
cmdlet('enter-pssession new-pssession connect-pssession new-cimsession', () => [is('other_computer')]);
const request: Handler = ({ args }) => {
  const p = new Params(args, 'usedefaultcredentials skipcertificatecheck');
  return [
    { act: 'send', files: p.values('infile'), text: [...p.values('uri', 'body', 'headers', 'form'), ...p.rest], piped: true },
    { act: 'write', paths: p.values('outfile') },
    ...(p.values('method', 'custommethod').some((m) => !m.known || /^delete$/i.test(m.text)) ? [is('data', 'This deletes something on a web service.')] : []),
  ];
};
cmdlet('invoke-webrequest invoke-restmethod', request);
// Another name for Invoke-WebRequest on Windows PowerShell, the real programs on PowerShell 7.
cmdlet('curl wget', (call) => [...request(call), ...(programActs(call) ?? [])]);

const START_PARAMS = ['filepath', 'argumentlist', 'args', 'verb', 'wait', 'nonewwindow', 'windowstyle', 'passthru', 'workingdirectory', 'redirectstandardoutput', 'redirectstandarderror', 'redirectstandardinput', 'credential', 'loaduserprofile', 'usenewenvironment'];
cmdlet('start-process', ({ args }) => {
  const acts: Act[] = [];
  const given: Arg[] = [];
  let program: Arg | undefined;
  let into = '';
  for (const a of args) {
    const name = /^-[A-Za-z]+$/.test(a.text) ? START_PARAMS.find((n) => n.startsWith(a.text.slice(1).toLowerCase())) : undefined;
    if (name !== undefined && !(name.length < 5 && into.startsWith('arg'))) into = name;
    else if (into.startsWith('arg')) given.push(a);
    else if (into === 'verb') acts.push(/^runas/i.test(a.text) || !a.known ? is('admin', 'This asks for an administrator.') : go);
    else if (/^(credential|workingdirectory|redirectstandardinput)$/.test(into)) return [unread('Change the folder first, then start the program.')];
    else if (into.startsWith('redirect')) acts.push({ act: 'write', paths: [a] });
    else if (program === undefined && into !== 'windowstyle') program = a;
    else if (into !== 'windowstyle') given.push(a);
    if (name === undefined && !into.startsWith('arg')) into = '';
  }
  if (!program) return [unread()];
  if (given.length === 0) return [...acts, ...started([program])];
  // Windows gets one line, and the program reads it again.
  return [...acts, { act: 'text', text: joined([{ ...program, text: `"${program.text}"` }, ...given]), shell: 'cmd' }];
});
cmdlet('invoke-item', opens);
cmdlet('stop-process', ({ args }) => {
  const p = new Params(args);
  const names = [...p.rest, ...p.values('name', 'id', 'processname', 'inputobject')];
  // With none named, every process that comes down the pipe stops.
  return [names.length > 0 ? { act: 'kill', names, pattern: true } : unread('Name the program to stop.')];
});
cmdlet('start-service stop-service restart-service set-service suspend-service resume-service new-service remove-service', ({ name, args }) => {
  const p = new Params(args);
  const units = [...p.values('name', 'displayname'), ...p.rest];
  if (units.length === 0) return [unread('Name the service.')];
  const verb = name.split('-')[0] ?? '';
  if (verb === 'new') return [is('keeps_running')];
  return service(verb === 'set' ? (p.values('startuptype', 'status').every((v) => /^(automatic\w*|running)$/i.test(v.text)) ? 'restart' : 'disable') : verb, units);
});
cmdlet(
  'stop-computer restart-computer disable-netadapter restart-netadapter remove-netipaddress set-netipaddress new-netipaddress set-dnsclientserveraddress remove-netroute rename-computer add-computer remove-computer',
  () => [is('cut_off')],
);
cmdlet('set-executionpolicy', ({ args }) => [new Params(args).values('scope').some((s) => /^process$/i.test(s.text)) ? go : is('admin')]);
cmdlet(
  `enable-windowsoptionalfeature disable-windowsoptionalfeature add-windowscapability remove-windowscapability install-windowsfeature uninstall-windowsfeature remove-appxpackage remove-appxprovisionedpackage add-appxpackage
   set-acl set-smbshare new-smbshare grant-smbshareaccess set-timezone set-date set-wmiinstance invoke-wmimethod invoke-cimmethod remove-wmiobject`,
  () => [is('admin')],
);
cmdlet(
  `register-scheduledtask set-scheduledtask unregister-scheduledtask enable-scheduledtask disable-scheduledtask start-scheduledtask stop-scheduledtask new-scheduledtask new-scheduledtasktrigger register-scheduledjob
   register-objectevent register-wmievent`,
  () => [is('keeps_running')],
);
cmdlet('new-scheduledtaskaction', ({ args }) => {
  const p = new Params(args);
  return [is('keeps_running'), { act: 'text', text: joined([...p.values('execute'), ...p.values('argument'), ...p.rest]), shell: 'cmd' }];
});
cmdlet('new-localuser set-localuser remove-localuser enable-localuser disable-localuser add-localgroupmember remove-localgroupmember new-localgroup remove-localgroup add-adgroupmember new-aduser', () => [is('users')]);
cmdlet('new-netfirewallrule', () => [is('port')]);
cmdlet('set-netfirewallrule set-netfirewallprofile disable-netfirewallrule remove-netfirewallrule set-mppreference add-mppreference remove-mppreference disable-bitlocker', () => [floor('security_off')]);
cmdlet('format-volume clear-disk initialize-disk remove-partition set-partition new-partition clear-volume set-disk remove-virtualdisk remove-storagepool', () => [floor('wipe')]);
cmdlet('clear-recyclebin', () => [unread('The Recycle Bin is the way back for what was deleted. Leave it as it is.')]);
cmdlet('install-module install-package install-script update-module uninstall-module save-module install-psresource update-psresource', () => [is('packages')]);
cmdlet('import-module', ({ args }) => {
  const name = new Params(args).paths()[0];
  return [name && (!name.known || /[/\\]|\.(psm1|psd1|dll|ps1)$/i.test(name.text)) ? { act: 'file', path: name, lang: 'powershell' } : go];
});
cmdlet('add-type new-object set-alias new-alias new-psdrive set-variable new-variable update-typedata update-formatdata set-psbreakpoint', () => [unread('Write this without a new type, object or name.')]);
cmdlet('sudo gsudo', ({ args }) => [is('admin', 'This asks for an administrator.'), args.length > 0 && !/^-/.test(lower(args[0])) ? { act: 'argv', args } : go]);
