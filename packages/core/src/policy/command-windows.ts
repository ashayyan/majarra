import { arg, type Arg } from './command-parse.js';
import { moved } from './command-classes.js';
import { paysAt } from './command-money.js';
import { holdsPasswords, opens, registry, service } from './command-net.js';
import { changesWhatRuns, floor, go, is, isProgram, joined, knownParams, lower, programActs, unread, words, type Act, type Call, type Handler, type Params } from './command-table.js';

/**
 * The commands cmd and PowerShell have of their own (God mode). Everything else is a program:
 * command-classes.ts. A cmdlet is known by the parameters it takes; another one, or a table of
 * them handed over with `@`, sends the step back.
 */

/** What a program start does in its shell, or null when Majarra does not know it. */
export function actsOf(call: Call): Act[] | null {
  if (call.shell === 'cmd') return CMD.get(call.name)?.(call) ?? programActs(call);
  if (call.shell !== 'powershell') return programActs(call);
  const name = PS_ALIASES.get(call.name) ?? call.name;
  const own = CMDLETS.get(name);
  if (own) return own({ ...call, name });
  return programActs(call);
}

/** A name that a file on the way of a program could take over. */
export const knownProgram = (name: string): boolean => isProgram(name) || CMDLETS.has(name);

// ---------------------------------------------------------------- cmd

const CMD = new Map<string, Handler>();
const cmd = (names: string, handler: Handler): void => {
  for (const name of words(names)) CMD.set(name, handler);
};
/** The flags a command of cmd may be given; another one sends the step back. */
const flagged =
  (allowed: RegExp, run: Handler): Handler =>
  (call) => {
    const odd = call.args.find((a) => /^\/[A-Za-z?-]/.test(a.text) && !allowed.test(a.text));
    return odd ? [unread(`Majarra does not know ${odd.text.slice(0, 40)} of ${call.name}.`)] : run(call);
  };
const notFlags = (args: readonly Arg[]): Arg[] => args.filter((a) => !/^\/[A-Za-z?-]/.test(a.text));
cmd('del erase rd rmdir', flagged(/^(\/[pfsq?]|\/a(:?-?[rhsaiol]*)*)+$/i, ({ args }) => [{ act: 'delete', paths: notFlags(args) }]));
cmd(
  'copy',
  flagged(/^(\/(-?y|[abdvnzl?]))+$/i, ({ args }) => {
    const paths = notFlags(args);
    return [
      { act: 'read', paths: paths.slice(0, 1) },
      { act: 'write', paths: paths.length > 1 ? paths.slice(-1) : [arg('.')] },
    ];
  }),
);
cmd('move ren rename', flagged(/^\/(-?y|\?)$/i, ({ args }) => moved(notFlags(args).slice(0, 1), notFlags(args).slice(1))));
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
const AT = 'path: literalpath: lp: pspath: filter: include: exclude: force ';
const named = (p: Params): Arg[] => p.values('path', 'literalpath', 'lp', 'pspath');
/** What a cmdlet that takes one path works on: the one named, or the first word. */
const target = (p: Params): Arg[] => (named(p).length > 0 ? named(p) : p.rest.slice(0, 1));
cmdlet(
  'remove-item clear-item',
  knownParams(`${AT}recurse stream: credential:`, (p) => places([...named(p), ...p.rest], 'delete')),
);
/** What is copied or moved, and to where. With nothing named, it is what comes down the pipe. */
function fromTo(p: Params): { what: Arg[]; to: Arg[]; piped: boolean } {
  const given = p.values('destination', 'newname');
  const to = given.length > 0 ? given : p.rest.length > 1 || named(p).length > 0 ? p.rest.slice(-1) : [];
  const what = [...named(p), ...p.rest.filter((r) => !to.includes(r))];
  return { what, to: to.length > 0 ? to : [arg('.')], piped: what.length === 0 };
}
cmdlet(
  'copy-item',
  knownParams(`${AT}destination: recurse container passthru tosession: fromsession: credential:`, (p) => {
    if (p.has('tosession') || p.has('fromsession')) return [is('other_computer')];
    const { what, to, piped } = fromTo(p);
    return [{ act: 'read', paths: what, deep: p.has('recurse'), piped }, ...places(to, 'write')];
  }),
);
cmdlet(
  'move-item rename-item',
  knownParams(`${AT}destination: newname: passthru credential:`, (p) => {
    const { what, to, piped } = fromTo(p);
    if ([...what, ...to].some((a) => REGISTRY.test(a.text) || DRIVE.test(a.text))) return places([...what, ...to], 'write');
    return piped ? [{ act: 'write', paths: [], how: 'away', piped }, ...(p.has('newname') ? [] : [{ act: 'write' as const, paths: to }])] : moved(what, to);
  }),
);
const WRITES = `${AT}filepath: value: encoding: nonewline append noclobber width: inputobject: passthru stream: asbytestream notypeinformation delimiter: useculture depth: variable: quotefields: usequotes: noheader includetypeinformation credential:`;
/** With no file named, they change every file that comes down the pipe. */
const writes = knownParams(WRITES, (p) => {
  const into = [...p.values('filepath'), ...target(p)].slice(0, 1);
  return into.length > 0 ? places(into, 'write') : p.has('variable') ? [go] : [{ act: 'write', paths: [], piped: true }];
});
cmdlet('set-content add-content clear-content out-file tee-object export-csv export-clixml set-item', writes);
// Set-Content on Windows PowerShell, the service program on PowerShell 7.
cmdlet('sc', (call) => (/^(query\w*|qc|start|stop|config|delete|create|failure|sdset|pause|continue|\\\\.*)$/i.test(call.args[0]?.text ?? '') ? (programActs(call) ?? [unread()]) : writes(call)));
cmdlet(
  'new-item',
  knownParams(`${AT}name: itemtype: type: value: target:`, (p) => {
    const at = [...named(p), ...p.rest];
    const folder = at[0] ?? arg('.');
    const names = p.values('name');
    const made = names.length > 0 ? names.map((n) => ({ ...n, text: `${folder.text}/${n.text}`, known: n.known && folder.known })) : at;
    const plain = p.values('itemtype', 'type').every((t) => /^(file|directory|f|d)$/i.test(t.text));
    return [...places(made, 'write'), ...(plain ? [] : [{ act: 'link' as const, paths: made }, { act: 'read' as const, paths: p.values('value', 'target') }])];
  }),
);
cmdlet(
  'set-itemproperty new-itemproperty remove-itemproperty clear-itemproperty rename-itemproperty',
  knownParams(`${AT}name: value: type: propertytype: newname: passthru credential:`, (p) => {
    const path = named(p)[0];
    const [at, name] = path ? [path, p.values('name')[0] ?? p.rest[0]] : [p.rest[0], p.values('name')[0] ?? p.rest[1]];
    if (!at) return [unread()];
    // The value's name belongs to the key it is in.
    if (REGISTRY.test(at.text)) return at.known && name?.known !== false ? registry(at.text, false, name?.text) : [unread()];
    return places([at], 'write');
  }),
);
cmdlet(
  'compress-archive expand-archive',
  knownParams('path: literalpath: destinationpath: update force compressionlevel: passthru', (p) => {
    const what = named(p);
    const to = [...p.values('destinationpath'), ...p.rest.slice(what.length > 0 ? 0 : 1)];
    return [
      { act: 'read', paths: [...what, ...p.rest.slice(0, 1)], deep: true, piped: what.length === 0 && p.rest.length === 0 },
      { act: 'write', paths: to.length > 0 ? to : [arg('.')] },
    ];
  }),
);
/** Cmdlets that show the files they are given, or that come down the pipe. */
const shows = (names: string, spec: string): void =>
  cmdlet(
    names,
    knownParams(`${AT}credential: ${spec}`, (p) => {
      const paths = [...named(p), ...p.rest];
      return [paths.some((a) => REGISTRY.test(a.text) && holdsPasswords(a.text)) ? floor('credential') : { act: 'read', paths, piped: true }];
    }),
  );
shows('get-content', 'totalcount: head: first: tail: last: readcount: delimiter: raw wait encoding: stream: asbytestream');
shows('get-childitem get-item resolve-path test-path convert-path split-path', 'recurse depth: file directory hidden readonly system attributes: name followsymlink pathtype: isvalid newerthan: olderthan: relative stream: leaf parent leafbase extension noqualifier qualifier isabsolute resolve');
shows('get-filehash get-acl get-authenticodesignature import-csv import-clixml get-itemproperty get-itempropertyvalue test-json format-hex unblock-file get-pfxcertificate select-xml', 'algorithm: audit name: delimiter: useculture header: encoding: inputstream: schema: schemafile: json: raw count: offset: xpath: xml: namespace:');
cmdlet(
  'select-string',
  knownParams(`${AT}pattern: simplematch casesensitive quiet list notmatch allmatches context: encoding: inputobject: raw noemphasis culture:`, (p) => [{ act: 'read', paths: [...named(p), ...p.rest.slice(p.values('pattern').length > 0 ? 0 : 1)], piped: true }]),
);
cmdlet(
  'foreach-object',
  knownParams('process: begin: end: remainingscripts: parallel: throttlelimit: timeoutseconds: asjob inputobject: usenewrunspace', (p) => {
    // A block is judged where it stands. A bare word is the name of something that is called on every object, such as Delete.
    const all = [...p.rest, ...p.values('process', 'begin', 'end', 'parallel', 'remainingscripts')];
    return [all.length > 0 && all.every((a) => a.block === true) ? go : unread('Write the block out: ForEach-Object { … }.')];
  }),
);
/** Cmdlets that only show or compute. */
const plainly = (names: string, spec: string): void =>
  cmdlet(
    names,
    knownParams(spec, () => [go]),
  );
plainly(
  'where-object',
  'filterscript: property: value: eq ieq ceq ne ine cne gt igt cgt lt ilt clt ge ige cge le ile cle like ilike clike notlike inotlike cnotlike match imatch cmatch notmatch inotmatch cnotmatch contains icontains ccontains notcontains inotcontains cnotcontains in iin cin notin inotin cnotin is isnot not inputobject:',
);
plainly(
  `select-object sort-object group-object measure-object measure-command format-table format-list format-wide format-custom out-null out-string out-host out-default compare-object convertto-json convertfrom-json convertto-csv convertfrom-csv
   convertto-html convertto-xml get-unique get-member join-string`,
  `property: excludeproperty: expandproperty: first: last: skip: skiplast: skipindex: index: unique wait descending ascending stable top: bottom: culture: casesensitive noelement ashashtable asstring sum average maximum minimum allstats standarddeviation line word character ignorewhitespace expression: autosize wrap
   hidetableheaders groupby: view: showerror displayerror force expand: column: width: stream paging inputobject: referenceobject: differenceobject: syncwindow: includeequal excludedifferent passthru depth: compress enumsarrays asarray escapehandling: delimiter: notypeinformation includetypeinformation useculture header: title: head: body:
   precontent: postcontent: fragment as: cssuri: membertype: static name: separator: outputprefix: outputsuffix: singlequote doublequote formatstring: usequotes: quotefields: nonewline asbytestream`,
);
plainly('write-output write-host write-information write-verbose write-warning write-error write-debug write-progress', 'inputobject: noenumerate object: nonewline separator: foregroundcolor: backgroundcolor: message: messagedata: tags: category: errorid: targetobject: recommendedaction: exception: activity: status: id: percentcomplete: secondsremaining: currentoperation: parentid: completed sourceid:');
plainly(
  `get-location get-command get-process get-service get-history clear-host start-sleep new-guid new-timespan get-random read-host update-help set-strictmode get-date get-host get-module get-help get-alias get-variable get-psdrive get-job wait-job receive-job remove-job stop-job wait-process
   get-culture get-uiculture get-timezone get-executionpolicy get-error join-path get-package get-packageprovider find-package find-module get-installedmodule get-psrepository find-script get-installedscript get-verb get-event show-command`,
  `name: id: module: all argumentlist: commandtype: count: list noun: verb: syntax totalcount: listimported parametername: parametertype: showcommandinfo computername: includeusername fileversioninfo displayname: dependentservices requiredservices seconds: milliseconds: duration: start: end: days: hours: minutes: minimum: maximum: setseed: shuffle inputobject:
   prompt: assecurestring maskinput version: off latest format: uformat: asutc date: day: month: year: hour: minute: second: millisecond: unixtimeseconds: displayhint: listavailable refresh full detailed examples online parameter: showwindow category: definition: scope: valueonly psprovider: psdrive: location: stack stackname: any timeout: force keep
   job: instanceid: state: hasmoredata: childjobstate: newest: before: after: autoremovejob writeevents writejobinresults wait path: childpath: additionalchildpath: resolve allversions requiredversion: minimumversion: maximumversion: repository: tag: includedependencies allowprerelease type: providername: provider: source: first: skip: errorlog`,
);
plainly(
  `get-nettcpconnection get-netudpendpoint get-netipaddress get-netadapter get-netipconfiguration get-netroute get-dnsclientserveraddress get-dnsclientcache get-netfirewallrule get-netfirewallprofile get-netneighbor get-netconnectionprofile get-computerinfo get-hotfix get-volume get-disk get-partition
   get-physicaldisk get-eventlog get-winevent get-ciminstance get-wmiobject get-counter get-localuser get-localgroup get-localgroupmember get-scheduledtask get-scheduledtaskinfo get-mpcomputerstatus get-mppreference get-windowsoptionalfeature get-windowscapability get-appxpackage get-bitlockervolume get-tpm
   get-smbshare get-printer get-pnpdevice get-uptime get-clipboard`,
  `state: localport: remoteport: localaddress: remoteaddress: owningprocess: interfaceindex: interfacealias: addressfamily: prefixorigin: physical name: detailed all destinationprefix: displayname: enabled: direction: action: profile: policystore: property: id: description: driveletter: filesystemlabel: number: disknumber: partitionnumber: logname:
   newest: entrytype: source: after: before: instanceid: index: message: list listlog: listprovider: maxevents: filterhashtable: filterxpath: filterxml: oldest force provider: classname: class: namespace: filter: query: keyonly counter: sampleinterval: maxsamples: continuous sid: group: member: taskname: taskpath: online featurename: allusers user: mountpoint: since raw
   textformattype: format: path: presentonly friendlyname: status: cimsession: computername:`,
);
cmdlet('test-connection test-netconnection resolve-dnsname', knownParams('targetname: computername: name: count: quiet port: commontcpport: informationlevel: type: server: dnsonly nohostsfile traceroute ping timeoutseconds: delay: buffersize: maxhops: ipv4 ipv6 tcpport: detailed', (p) => [{ act: 'send', files: [], text: [...p.rest, ...p.values('targetname', 'computername', 'name', 'server')], piped: false }]));
cmdlet('set-location push-location', knownParams('path: literalpath: passthru stackname:', (p) => [{ act: 'cd', to: target(p)[0] ?? 'home' }]));
cmdlet('pop-location', () => [{ act: 'cd', to: null }]);
cmdlet('get-credential convertfrom-securestring get-secret unprotect-cmsmessage export-pfxcertificate get-storedcredential', () => [floor('credential')]);
cmdlet(
  'invoke-expression',
  knownParams('command:', (p) => {
    const text = [...p.values('command'), ...p.rest];
    return [text.length > 0 ? { act: 'text', text: joined(text), shell: 'powershell' } : { act: 'input', lang: 'powershell' }];
  }),
);
cmdlet(
  'invoke-command start-job start-threadjob',
  knownParams('scriptblock: filepath: argumentlist: args: name: throttlelimit: asjob nonewscope inputobject: workingdirectory: computername: cn: session: hostname: vmname: connectionuri: containerid: credential: streaminghost:', (p) => {
    if (p.values('computername', 'cn', 'session', 'hostname', 'vmname', 'connectionuri', 'containerid').length > 0) return [is('other_computer')];
    // A block is judged where it stands.
    const file = p.values('filepath')[0];
    if (file) return [{ act: 'file', path: file, lang: 'powershell' }];
    const blocks = [...p.values('scriptblock'), ...p.rest];
    return [blocks[0]?.block === true && p.values('workingdirectory').length === 0 ? go : unread('Write the block out: Invoke-Command { … }.')];
  }),
);
cmdlet('enter-pssession new-pssession connect-pssession new-cimsession', () => [is('other_computer')]);
const request = knownParams(
  `uri: method: custommethod: body: headers: form: infile: outfile: contenttype: useragent: timeoutsec: usebasicparsing usedefaultcredentials skipcertificatecheck maximumredirection: websession: sessionvariable: credential: authentication: token: allowunencryptedauthentication disablekeepalive proxy: proxycredential:
   transferencoding: passthru skipheadervalidation skiphttperrorcheck statuscodevariable: responseheadersvariable: followrellink maximumfollowrellink: maximumretrycount: retryintervalsec: resume sslprotocol: httpversion: noproxy preserveauthorizationonredirect connectiontimeoutseconds: operationtimeoutseconds:`,
  (p) => [
    { act: 'send', files: p.values('infile'), text: [...p.values('uri', 'body', 'headers', 'form'), ...p.rest], piped: true },
    { act: 'write', paths: p.values('outfile') },
    ...(p.values('method', 'custommethod').some((m) => !m.known || /^delete$/i.test(m.text)) ? [is('data', 'This deletes something on a web service.')] : []),
    ...(p.values('method', 'custommethod').some((m) => !/^(get|head|options)$/i.test(m.text)) ? paysAt([...p.values('uri'), ...p.rest], [...p.values('uri', 'headers', 'body', 'token'), ...p.rest]) : []),
  ],
);
cmdlet('invoke-webrequest invoke-restmethod', request);
// Another name for Invoke-WebRequest on Windows PowerShell, the real programs on PowerShell 7: one of the two has to read it, and what either would do counts.
cmdlet('curl wget', (call) => {
  const real = programActs(call) ?? [unread()];
  const cmdletActs = request(call);
  return cmdletActs.some((a) => a.act === 'is' && a.kind === 'unread') ? real : real.some((a) => a.act === 'is' && a.kind === 'unread') ? cmdletActs : [...cmdletActs, ...real];
});

const START_PARAMS = ['filepath', 'argumentlist', 'args', 'verb', 'wait', 'nonewwindow', 'windowstyle', 'passthru', 'workingdirectory', 'redirectstandardoutput', 'redirectstandarderror', 'redirectstandardinput', 'credential', 'loaduserprofile', 'usenewenvironment'];
cmdlet('start-process', ({ args }) => {
  const acts: Act[] = [];
  const given: Arg[] = [];
  let program: Arg | undefined;
  let into = '';
  for (const a of args) {
    if (a.text.startsWith('@')) return [unread()];
    const name = /^-[A-Za-z]+$/.test(a.text) ? START_PARAMS.find((n) => n.startsWith(a.text.slice(1).toLowerCase())) : undefined;
    if (name !== undefined && !(a.text.length < 5 && into.startsWith('arg'))) into = name;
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
cmdlet(
  'stop-process',
  knownParams('name: id: processname: inputobject: force passthru', (p) => {
    const names = [...p.rest, ...p.values('name', 'id', 'processname', 'inputobject')];
    // With none named, every process that comes down the pipe stops.
    return [names.length > 0 ? { act: 'kill', names, pattern: true } : unread('Name the program to stop.')];
  }),
);
cmdlet(
  'start-service stop-service restart-service set-service suspend-service resume-service new-service remove-service',
  knownParams('name: displayname: startuptype: status: description: force nowait passthru include: exclude: inputobject: binarypathname: credential: dependson: computername:', (p, { name }) => {
    if (p.has('computername')) return [is('other_computer')];
    const units = [...p.values('name', 'displayname'), ...p.rest];
    if (units.length === 0) return [unread('Name the service.')];
    const verb = name.split('-')[0] ?? '';
    if (verb === 'new') return [is('keeps_running')];
    return service(verb === 'set' ? (p.values('startuptype', 'status').every((v) => /^(automatic\w*|running)$/i.test(v.text)) ? 'restart' : 'disable') : verb, units);
  }),
);
cmdlet(
  'stop-computer restart-computer disable-netadapter restart-netadapter remove-netipaddress set-netipaddress new-netipaddress set-dnsclientserveraddress remove-netroute rename-computer add-computer remove-computer',
  () => [is('cut_off')],
);
cmdlet('set-executionpolicy', knownParams('executionpolicy: scope: force', (p) => [p.values('scope').some((s) => /^process$/i.test(s.text)) ? go : is('admin')]));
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
cmdlet(
  'new-scheduledtaskaction',
  knownParams('execute: argument: workingdirectory: id:', (p) => [is('keeps_running'), { act: 'text', text: joined([...p.values('execute'), ...p.values('argument'), ...p.rest]), shell: 'cmd' }]),
);
cmdlet('new-localuser set-localuser remove-localuser enable-localuser disable-localuser add-localgroupmember remove-localgroupmember new-localgroup remove-localgroup add-adgroupmember new-aduser', () => [is('users')]);
cmdlet('new-netfirewallrule', () => [is('port')]);
cmdlet('set-netfirewallrule set-netfirewallprofile disable-netfirewallrule remove-netfirewallrule set-mppreference add-mppreference remove-mppreference disable-bitlocker', () => [floor('security_off')]);
cmdlet('format-volume clear-disk initialize-disk remove-partition set-partition new-partition clear-volume set-disk remove-virtualdisk remove-storagepool', () => [floor('wipe')]);
cmdlet('clear-recyclebin', () => [unread('The Recycle Bin is the way back for what was deleted. Leave it as it is.')]);
cmdlet('install-module install-package install-script update-module uninstall-module save-module install-psresource update-psresource', () => [is('packages')]);
cmdlet(
  'import-module',
  knownParams('name: force passthru scope: global disablenamechecking minimumversion: requiredversion: maximumversion: skipeditioncheck usewindowspowershell function: cmdlet: variable: alias: prefix: noclobber', (p) => {
    const name = p.values('name')[0] ?? p.rest[0];
    return [name && (!name.known || /[/\\]|\.(psm1|psd1|dll|ps1)$/i.test(name.text)) ? { act: 'file', path: name, lang: 'powershell' } : go];
  }),
);
cmdlet('add-type new-object set-alias new-alias new-psdrive set-variable new-variable remove-variable update-typedata update-formatdata set-psbreakpoint set-psdebug remove-module', () => [unread('Write this without a new type, object or name.')]);
cmdlet('sudo gsudo', ({ args }) => [is('admin', 'This asks for an administrator.'), args.length > 0 && !/^-/.test(lower(args[0])) ? { act: 'argv', args } : go]);
