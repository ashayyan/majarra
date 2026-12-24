/**
 * A bot's step in plain words: "Ran a command", never "Bash". Tool names are the engine's own, so
 * each known one is matched to what it does; a connected app is named by the app. The raw name is
 * kept by the caller for the step's detail.
 */
import { fillTemplate } from '../galaxy/model';
import { translate, type MessageKey } from '../i18n';

/**
 * How a step is said: once it is over, while it runs, as a thing ("You allowed a command"), and as
 * what it would do ("run this command"), which an approval asks and its button says.
 */
export type ToolTense = 'did' | 'doing' | 'thing' | 'do';

type Act =
  | 'Command'
  | 'Read'
  | 'Edit'
  | 'Find'
  | 'WebSearch'
  | 'WebRead'
  | 'Browser'
  | 'Pc'
  | 'Helper'
  | 'Plan'
  | 'Ask'
  | 'Memory'
  | 'Chats'
  | 'Skill'
  | 'Document'
  | 'Picture'
  | 'Board'
  | 'Meeting'
  | 'Design'
  | 'AppLook'
  | 'AppSearch'
  | 'AppSend'
  | 'App'
  | 'Pay'
  | 'Password'
  | 'Launch'
  | 'Other';

const PREFIX: Readonly<Record<ToolTense, string>> = { did: 'toolDid', doing: 'toolDoing', thing: 'toolThing', do: 'toolDo' };

/** The engines' own tools, by name without case or separators. */
const OWN: Readonly<Record<string, Act>> = {
  bash: 'Command',
  bashoutput: 'Command',
  killshell: 'Command',
  killbash: 'Command',
  shell: 'Command',
  localshell: 'Command',
  runshellcommand: 'Command',
  runterminalcmd: 'Command',
  runcommand: 'Command',
  execcommand: 'Command',
  exec: 'Command',
  powershell: 'Command',
  terminal: 'Command',
  read: 'Read',
  readfile: 'Read',
  readmanyfiles: 'Read',
  notebookread: 'Read',
  viewfile: 'Read',
  write: 'Edit',
  writefile: 'Edit',
  edit: 'Edit',
  multiedit: 'Edit',
  editfile: 'Edit',
  notebookedit: 'Edit',
  applypatch: 'Edit',
  patch: 'Edit',
  replace: 'Edit',
  searchreplace: 'Edit',
  filechange: 'Edit',
  grep: 'Find',
  glob: 'Find',
  ls: 'Find',
  list: 'Find',
  listdir: 'Find',
  listdirectory: 'Find',
  searchfiles: 'Find',
  searchfilecontent: 'Find',
  codebasesearch: 'Find',
  searchoutput: 'Read',
  websearch: 'WebSearch',
  googlewebsearch: 'WebSearch',
  webfetch: 'WebRead',
  fetch: 'WebRead',
  task: 'Helper',
  agent: 'Helper',
  todowrite: 'Plan',
  updateplan: 'Plan',
  writetodos: 'Plan',
  askuserquestion: 'Ask',
  memory: 'Memory',
  savememory: 'Memory',
  sessionsearch: 'Chats',
  skill: 'Skill',
  generateimage: 'Picture',
  payment: 'Pay',
  password: 'Password',
  applaunch: 'Launch',
};

/** Majarra's own tool groups on the bridge ("web_browser__click"). */
const GROUPS: Readonly<Record<string, Act>> = {
  boards: 'Board',
  code: 'Find',
  design: 'Design',
  documents: 'Document',
  meetings: 'Meeting',
  pc_control: 'Pc',
  pictures: 'Picture',
  skills: 'Skill',
  team: 'Helper',
  web_browser: 'Browser',
  web_research: 'WebSearch',
};

/** App names that a capital letter alone does not write right. */
const APPS: Readonly<Record<string, string>> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  hubspot: 'HubSpot',
  clickup: 'ClickUp',
  paypal: 'PayPal',
  onedrive: 'OneDrive',
  whatsapp: 'WhatsApp',
};

const LOOK = /^(?:get|read|fetch|check|show|view|list|describe|retrieve)[_-]+(.+)$/i;
const SEND = /^(?:send|reply|post|forward)(?:[_-].*)?$/i;
const SEARCH = /^(?:search|find|query)(?:[_-].*)?$/i;

const plainName = (name: string) => name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();

function appName(server: string): string {
  const key = server.toLowerCase();
  const name = plainName(server);
  return APPS[key] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

/** "get_deployment" of Vercel: "a Vercel deployment"; "list_deployments": "Vercel deployments". */
function lookedAt(app: string, rest: string): string | null {
  const words = plainName(rest).toLowerCase();
  // Two words read as a thing's name; more are an API's name, which says nothing.
  if (!/^[a-z]+(?: [a-z]+)?$/.test(words)) return null;
  if (/[^s]s$/.test(words)) return `${app} ${words}`;
  return `${/^[aeiou]/i.test(app) ? 'an' : 'a'} ${app} ${words}`;
}

/** `step`: what is done in the app or tool group, in its own name's words, where `act` does not say it. */
function read(tool: string): { act: Act; name: string; step?: string } {
  const [prefix, ...rest] = tool.split('__');
  // "mcp__vercel__get_deployment", "mcp__majarra__notion__search", or the bridge's own "notion__search".
  const parts = prefix === 'mcp' ? rest : [prefix ?? '', ...rest];
  if (parts[0] === 'majarra') parts.shift();
  const known = OWN[(parts.length === 1 ? (parts[0] ?? '') : '').replace(/[_-]/g, '').toLowerCase()];
  if (known) return { act: known, name: '' };
  if (parts.length < 2) return { act: 'Other', name: plainName(parts[0] ?? '') || translate('toolUnnamed') };
  const group = GROUPS[parts[0] ?? ''];
  const step = plainName(parts.slice(group ? 1 : -1).join(' ')).toLowerCase();
  if (group) return parts[1] === 'read_pages' ? { act: 'WebRead', name: '' } : { act: group, name: '', step };
  if (parts[0] === 'api_plugin' && parts.length > 2) parts.shift();
  const app = appName(parts[0] ?? '');
  const does = parts.slice(1).join('_');
  const seen = LOOK.exec(does);
  const thing = seen ? lookedAt(app, seen[1] ?? '') : null;
  if (thing) return { act: 'AppLook', name: thing };
  if (SEND.test(does)) return { act: 'AppSend', name: app };
  return { act: SEARCH.test(does) ? 'AppSearch' : 'App', name: app, step };
}

/** The step in plain words. */
export function toolWords(tool: string, tense: ToolTense): string {
  const { act, name } = read(tool);
  return fillTemplate(translate(`${PREFIX[tense]}${act}` as MessageKey), { name });
}

/** A step the bot has asked for and not been given: "Wants to run this command". */
export const toolWants = (tool: string): string => fillTemplate(translate('toolWants'), { act: toolWords(tool, 'do') });

/** A step that never ran, by its name alone: "A command". */
export function toolUnrun(tool: string): string {
  const thing = toolWords(tool, 'thing');
  return thing.charAt(0).toUpperCase() + thing.slice(1);
}

/** What the step does inside an app or a tool group: "create refund". Null when its words already say it. */
export const toolStep = (tool: string): string | null => read(tool).step || null;

/** The step as a thing, with what it does there: "a step in Stripe (create refund)". */
export function toolThing(tool: string): string {
  const step = toolStep(tool);
  return step === null ? toolWords(tool, 'thing') : `${toolWords(tool, 'thing')} (${step})`;
}

/** Whether the step has words of its own; an unknown tool is only named. */
export const toolKnown = (tool: string): boolean => read(tool).act !== 'Other';
