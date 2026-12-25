import { HOLE, arg, type Arg } from './command-parse.js';
import { ENV_NOTE, changesWhatRuns, is, unread, userVariables, type Act } from './command-table.js';

/** Reads the expressions of PowerShell (God mode): the types and calls it may use are listed, any other sends the step back. */

const UNKNOWN: Arg = { text: HOLE, known: false, glob: false };

const PS_TYPES = /^(system\.)?(math|datetime|datetimeoffset|timespan|guid|string|char|byte|int|int16|int32|int64|uint32|uint64|long|double|decimal|single|float|bool|boolean|version|uri|console|io\.path|text\.encoding|text\.regularexpressions\.regex|regex|environment|net\.webutility|web\.httputility|array|globalization\.cultureinfo|stringcomparison|consolecolor|collections\.\S+|runtime\.interopservices\.runtimeinformation)$/;
const PS_METHODS = /^(tostring|trim|trimstart|trimend|split|replace|substring|startswith|endswith|contains|indexof|lastindexof|toupper|tolower|padleft|padright|add|addrange|adddays|addhours|addminutes|addseconds|addmonths|addyears|format|join|equals|compareto|containskey|insert|round|floor|ceiling|max|min|abs|parse|tryparse|isnullorempty|isnullorwhitespace|newguid|getfilename|getfilenamewithoutextension|getextension|getdirectoryname|combine|getfolderpath|getenvironmentvariable|writeline|write|count|getenumerator|toarray|ismatch|match|matches|exists|readalltext|readalllines|gettemppath)$/;

/** What a PowerShell expression does: arithmetic and text go, .NET calls that delete or write are read, others are not. */
export function psExpression(source: string): Act[] {
  const acts: Act[] = [];
  const code = source.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"`]|`[\s\S]|"")*"/g, '""');
  // `&` starts a job, and what stands after it is a command of its own.
  if (code.includes('&')) return [unread()];
  if (/psdefaultparametervalues|\$executioncontext|\$host\.ui\.prompt|\$ps(cmdlet|session\w*)/i.test(code)) return [unread()];
  for (const m of code.matchAll(/\[([\w.]+)(?:\[[\w.,\s]*\])*\]\s*::\s*(\$?\w+)/g)) {
    const type = (m[1] ?? '').toLowerCase();
    if (/^(system\.)?io\.(file|directory)$/.test(type)) acts.push(...fileCall(source, (m[2] ?? '').toLowerCase()));
    else if (type.replace('system.', '') === 'environment' && /^setenvironmentvariable$/i.test(m[2] ?? '')) acts.push(environment(source));
    else if (!PS_TYPES.test(type) || /^(exit|failfast|frombase64string)$/i.test(m[2] ?? '')) return [unread()];
  }
  if (/::/.test(code.replace(/\[([\w.]+)(?:\[[\w.,\s]*\])*\]\s*::/g, ''))) return [unread()];
  if (/\[(system\.management\.automation\.)?(scriptblock|powershell|wmi\w*|adsi\w*|ref)\]/i.test(code)) return [unread()];
  for (const m of code.matchAll(/(?<!::\s*\w*)\.\s*(\$?\w+|['"({])\s*(\()?/g)) {
    const name = (m[1] ?? '').toLowerCase();
    if (/^['"({$]/.test(name) || (m[2] !== undefined && !PS_METHODS.test(name))) return [unread()];
  }
  return acts.length > 0 ? acts : [is('plain')];
}

/** `[Environment]::SetEnvironmentVariable('A', 'b', 'User')` lasts; without the last word it is a variable of this shell. */
function environment(source: string): Act {
  const [, name, scope] = /::\s*SetEnvironmentVariable\(\s*['"](\w+)['"]\s*,[^,()]*,\s*['"](\w+)['"]\s*\)\s*$/i.exec(source) ?? [];
  if (name === undefined || (changesWhatRuns(name) && !/^path$/i.test(name))) return unread(ENV_NOTE);
  return /^user$/i.test(scope ?? '') ? userVariables : /^machine$/i.test(scope ?? '') ? is('admin') : unread();
}

/** `[IO.File]::Delete('x')`: only with the path written out. */
function fileCall(source: string, member: string): Act[] {
  const call = new RegExp(`::\\s*${member}\\s*\\(([^()]*)\\)`, 'i').exec(source)?.[1];
  if (/^(exists|readall\w*|readlines|getfiles|getdirectories|enumerate\w+|get\w*time\w*)$/.test(member)) {
    const read = /^\s*'([^']*)'|^\s*"([^"$`]*)"/.exec(call ?? '');
    return [read ? { act: 'read', paths: [arg(read[1] ?? read[2] ?? '')] } : unread()];
  }
  const paths = (call ?? '').split(',').map((p) => /^\s*(?:'([^']*)'|"([^"$`]*)")\s*$/.exec(p)).map((p) => (p ? arg(p[1] ?? p[2] ?? '') : UNKNOWN));
  if (member === 'delete') return [{ act: 'delete', paths: paths.slice(0, 1) }];
  if (/^(writeall\w*|appendall\w*|create|createdirectory|createtext|openwrite)$/.test(member)) return [{ act: 'write', paths: paths.slice(0, 1) }];
  if (/^(move|copy|replace)$/.test(member)) return [{ act: 'write', paths: paths.slice(0, 1), how: 'away' }, { act: 'write', paths: paths.slice(1, 2) }];
  return [unread()];
}
