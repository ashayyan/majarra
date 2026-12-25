import { Unreadable } from './command-parse.js';

/**
 * What a compose file lets its containers reach on this computer (God mode, command-judge.ts).
 * It reads the plain part of YAML: blocks, one-line lists, quotes, anchors. A key that is not
 * on the list, and any other way to write YAML, is Unreadable.
 */

export interface Compose {
  readonly shares: readonly { readonly host: string; readonly inside: string; readonly readOnly: boolean }[];
  /** What each container starts, with the folders it has. */
  readonly starts: readonly { readonly command: string | readonly string[]; readonly shares: readonly { readonly host: string; readonly inside: string }[] }[];
  /** A container gets rights over the whole computer. */
  readonly rights: boolean;
}

type Tree = string | null | readonly Tree[] | ReadonlyMap<string, Tree>;
const isMap = (t: Tree | undefined): t is ReadonlyMap<string, Tree> => t instanceof Map;
const isList = (t: Tree | undefined): t is readonly Tree[] => Array.isArray(t);

const TOP = /^(version|name|services|volumes|networks|secrets|configs|x-.+)$/;
const HARMLESS =
  /^(image|build|environment|env_file|ports|expose|depends_on|networks|network_mode|restart|healthcheck|labels|container_name|hostname|domainname|working_dir|user|logging|deploy|profiles|platform|init|tty|stdin_open|stop_grace_period|stop_signal|ulimits|shm_size|mem_limit|mem_reservation|memswap_limit|mem_swappiness|cpus|cpu_\w+|cpuset|pids_limit|oom_score_adj|tmpfs|read_only|secrets|configs|extra_hosts|dns|dns_search|dns_opt|pull_policy|links|external_links|attach|develop|annotations|scale|cap_drop|mac_address|gpus|x-.+)$/;
const RIGHTS = /^(privileged|cap_add|devices|device_cgroup_rules|security_opt|volumes_from|pid|ipc|uts|cgroup|cgroup_parent|userns_mode|runtime|sysctls|group_add|use_api_socket|credential_spec)$/;
const BUILD = /^(context|dockerfile|dockerfile_inline|args|target|cache_from|cache_to|labels|network|shm_size|tags|platforms|extra_hosts|no_cache|pull|secrets|ssh|additional_contexts)$/;
const SOCKET = /(docker|podman|containerd|crio)[\w.-]*\.sock|^\/(var\/)?run\/?$/i;

/** What the files say together: a service of a later file adds to the one of the same name. */
export function readCompose(sources: readonly string[]): Compose {
  const services = new Map<string, Service>();
  const parts = sources.map((source) => readFile(source, services));
  const shares = [...parts.flatMap((part) => part.shares), ...[...services.values()].flatMap((service) => service.shares)];
  const starts = [...services.values()].flatMap((service) => service.commands.map((command) => ({ command, shares: service.shares })));
  return { shares, starts, rights: parts.some((part) => part.rights) || shares.some((s) => SOCKET.test(s.host)) };
}

interface Service {
  readonly shares: Compose['shares'][number][];
  readonly commands: (string | readonly string[])[];
}

/** Puts the services of one file to those of the files before it; gives what belongs to none of them. */
function readFile(source: string, services: Map<string, Service>): { shares: Compose['shares']; rights: boolean } {
  const tree = new Yaml(source).read();
  if (!isMap(tree) || ![...tree.keys()].every((key) => TOP.test(key))) throw new Unreadable('a compose file');
  let rights = false;
  const shares: Compose['shares'][number][] = [];
  const named = new Map<string, string>();
  for (const [name, volume] of entries(tree.get('volumes'))) {
    const options = isMap(volume) ? volume.get('driver_opts') : undefined;
    const device = isMap(options) ? options.get('device') : undefined;
    if (typeof device === 'string') named.set(name, device);
    else if (device !== undefined) throw new Unreadable('a volume');
  }
  for (const kind of ['secrets', 'configs']) {
    for (const [, given] of entries(tree.get(kind))) {
      const file = isMap(given) ? given.get('file') : undefined;
      if (typeof file === 'string') shares.push({ host: file, inside: '/run', readOnly: true });
    }
  }
  for (const [name, service] of entries(tree.get('services'))) {
    if (!isMap(service)) throw new Unreadable('a service');
    const { shares: own, commands } = services.get(name) ?? { shares: [], commands: [] };
    services.set(name, { shares: own, commands });
    for (const [key, value] of service) {
      if (RIGHTS.test(key)) rights ||= !(value === 'false' || (key === 'security_opt' && isList(value) && value.every((v) => /^no-new-privileges/.test(String(v)))));
      else if (key === 'volumes') {
        for (const volume of isList(value) ? value : bad('volumes')) {
          const share = shareOf(volume, named);
          if (share) own.push(share);
        }
      } else if (key === 'build') {
        if (isMap(value) && ![...value.keys()].every((k) => BUILD.test(k))) throw new Unreadable('a build');
      } else if (key !== 'command' && key !== 'entrypoint' && !HARMLESS.test(key)) throw new Unreadable('a key of a compose file');
    }
    for (const key of ['entrypoint', 'command']) {
      const value = service.get(key);
      if (typeof value === 'string') commands.push(value);
      else if (isList(value)) commands.push(value.map((v) => (typeof v === 'string' ? v : bad('a command'))));
    }
  }
  return { shares, rights };
}

function bad(what: string): never {
  throw new Unreadable(what);
}
const entries = (tree: Tree | undefined): (readonly [string, Tree])[] => (tree === undefined || tree === null ? [] : isMap(tree) ? [...tree] : bad('a compose file'));

/** One line of `volumes`; null when no folder of the computer is in it. */
function shareOf(volume: Tree, named: ReadonlyMap<string, string>): Compose['shares'][number] | null {
  const folder = (host: string, inside: string, readOnly: boolean): Compose['shares'][number] | null => {
    const at = named.get(host) ?? host;
    return named.has(host) || /[/\\.~$]/.test(at) ? { host: at, inside, readOnly } : null;
  };
  if (typeof volume === 'string') {
    // A `:` inside `${…}` is no part of the path.
    const parts = volume.replace(/\$\{[^}]*\}/g, (v) => (v === '${PWD}' ? '.' : '$')).match(/^((?:[A-Za-z]:(?=[\\/]))?[^:]*):([^:]*)(?::([\w,]*))?$/);
    if (!parts) return volume.includes(':') || volume.includes('$') ? bad('a volume') : null;
    return folder(parts[1] ?? '', parts[2] ?? '', /(^|,)ro(,|$)/.test(parts[3] ?? ''));
  }
  if (!isMap(volume)) return bad('a volume');
  const [type, source, target] = ['type', 'source', 'target'].map((key) => volume.get(key));
  if (![...volume.keys()].every((key) => /^(type|source|target|read_only|bind|volume|tmpfs|image|consistency)$/.test(key))) return bad('a volume');
  if (type === 'tmpfs' || type === 'image' || source === undefined) return type === 'bind' ? bad('a volume') : null;
  if (typeof source !== 'string' || typeof target !== 'string') return bad('a volume');
  return type === 'bind' ? { host: source.replace(/^\$(\{PWD\}|PWD(?!\w))/, '.'), inside: target, readOnly: volume.get('read_only') === 'true' } : folder(source, target, volume.get('read_only') === 'true');
}

interface Line {
  readonly indent: number;
  readonly text: string;
}
const DEPTH_MAX = 20;
const NODES_MAX = 20_000;

class Yaml {
  readonly #lines: Line[] = [];
  readonly #anchors = new Map<string, Tree>();
  #at = 0;
  #nodes = 0;

  constructor(source: string) {
    let block = -1;
    for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
      const indent = /^ */.exec(raw)?.[0].length ?? 0;
      // The text of a `|` block says nothing about folders, but it can be a command.
      if (block !== -1 && (raw.trim() === '' || indent > block)) {
        const last = this.#lines.at(-1);
        if (last && raw.trim() !== '') this.#lines[this.#lines.length - 1] = { ...last, text: `${last.text}\n${raw.trim()}` };
        continue;
      }
      block = -1;
      const text = uncommented(raw).trim();
      if (text === '' || (this.#lines.length === 0 && text === '---')) continue;
      if (/^\s*\t/.test(raw) || /^(---|\.\.\.|%|\?)(\s|$)/.test(text)) throw new Unreadable('a YAML file');
      this.#lines.push({ indent, text });
      if (/(^|[\s:])[|>][-+]?$/.test(text)) block = indent;
    }
  }

  read(): Tree {
    const tree = this.#lines.length === 0 ? null : this.#block(this.#lines[0]?.indent ?? 0, 0);
    if (this.#at < this.#lines.length) throw new Unreadable('a YAML file');
    return tree;
  }

  /** The lines from here on that stand at `indent`. */
  #block(indent: number, depth: number): Tree {
    if (depth > DEPTH_MAX || ++this.#nodes > NODES_MAX) throw new Unreadable('a YAML file');
    const first = this.#lines[this.#at];
    if (first === undefined) return null;
    if (/^-(\s|$)/.test(first.text)) {
      const list: Tree[] = [];
      for (let line = this.#lines[this.#at]; line?.indent === indent && /^-(\s|$)/.test(line.text); line = this.#lines[this.#at]) {
        const rest = line.text.slice(1);
        const inner = rest.trimStart();
        if (inner === '') {
          this.#at++;
          list.push(this.#below(indent, depth));
        } else if (keyOf(inner) || /^-\s/.test(inner)) {
          // `- a: b` opens a block of its own, as far in as its first word.
          const at = indent + 1 + rest.length - inner.length;
          this.#lines[this.#at] = { indent: at, text: inner };
          list.push(this.#block(at, depth + 1));
        } else {
          this.#at++;
          list.push(this.#value(inner, indent, depth));
        }
      }
      return list;
    }
    const map = new Map<string, Tree>();
    const merged: Tree[] = [];
    for (let line = this.#lines[this.#at]; line?.indent === indent; line = this.#lines[this.#at]) {
      const key = keyOf(line.text);
      if (!key) {
        if (map.size > 0) throw new Unreadable('a YAML file');
        this.#at++;
        return this.#value(line.text, indent, depth);
      }
      this.#at++;
      if (map.has(key.name)) throw new Unreadable('a key that is there twice');
      const value = this.#value(key.rest, indent, depth);
      if (key.name === '<<') merged.push(...(isList(value) ? value : [value]));
      else map.set(key.name, value);
    }
    for (const from of merged) {
      if (!isMap(from)) throw new Unreadable('a YAML file');
      for (const [name, value] of from) if (!map.has(name)) map.set(name, value);
    }
    return map;
  }

  /** What stands under a key or a dash that has nothing behind it. */
  #below(indent: number, depth: number): Tree {
    const next = this.#lines[this.#at];
    // A list may stand as far out as its key.
    return next && (next.indent > indent || (next.indent === indent && /^-(\s|$)/.test(next.text) && !/^-(\s|$)/.test(this.#lines[this.#at - 1]?.text ?? ''))) ? this.#block(next.indent, depth + 1) : null;
  }

  #value(source: string, indent: number, depth: number): Tree {
    const anchor = /^&([\w-]+)(?:\s+|$)/.exec(source);
    const text = anchor ? source.slice(anchor[0].length) : source;
    let value: Tree;
    if (text === '') value = this.#below(indent, depth);
    else if (/^\*[\w-]+$/.test(text)) value = this.#anchors.get(text.slice(1)) ?? bad('an alias');
    else if (/^[|>][-+]?(\n|$)/.test(text)) value = text.slice(text.indexOf('\n') + 1);
    else {
      const flow = new Flow(text);
      value = flow.value(0);
      flow.end();
      // A text that goes on in the next line.
      if ((this.#lines[this.#at]?.indent ?? -1) > indent) throw new Unreadable('a YAML text');
    }
    if (anchor) this.#anchors.set(anchor[1] ?? '', value);
    return value;
  }
}

/** The line without a comment; a `#` inside quotes stays. */
function uncommented(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? '';
    if (quote !== '') {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && /(^|[\s:,[{-])$/.test(line.slice(Math.max(0, i - 1), i))) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] ?? ''))) return line.slice(0, i);
  }
  return line;
}

function keyOf(text: string): { name: string; rest: string } | null {
  const m = /^(?:"([^"\\]*)"|'([^']*)'|([^\s"'#&*!|>%@`[\]{},?:-][^\s:#"']{0,200}|<<))\s*:(?:\s+|$)/.exec(text);
  return m ? { name: m[1] ?? m[2] ?? m[3] ?? '', rest: text.slice(m[0].length) } : null;
}

/** A value on one line: a word, a quoted text, `[a, b]` or `{a: b}`. */
class Flow {
  #i = 0;
  constructor(readonly text: string) {}

  value(depth: number): Tree {
    if (depth > DEPTH_MAX) throw new Unreadable('a YAML file');
    this.#blank();
    const c = this.text[this.#i] ?? '';
    if (c === '[') {
      const list: Tree[] = [];
      this.#i++;
      while (!this.#closes(']')) {
        list.push(this.value(depth + 1));
        this.#comma(']');
      }
      return list;
    }
    if (c === '{') {
      const map = new Map<string, Tree>();
      this.#i++;
      while (!this.#closes('}')) {
        this.#blank();
        const name = this.#word(depth + 1, true);
        this.#blank();
        if (this.text[this.#i] !== ':' || map.has(name)) throw new Unreadable('a YAML file');
        this.#i++;
        map.set(name, this.value(depth + 1));
        this.#comma('}');
      }
      return map;
    }
    return this.#word(depth, false);
  }

  end(): void {
    this.#blank();
    if (this.#i < this.text.length) throw new Unreadable('a YAML text');
  }

  #blank(): void {
    while (/\s/.test(this.text[this.#i] ?? '')) this.#i++;
  }

  #closes(by: string): boolean {
    this.#blank();
    if (this.#i >= this.text.length) throw new Unreadable('a YAML list');
    if (this.text[this.#i] !== by) return false;
    this.#i++;
    return true;
  }

  #comma(close: string): void {
    this.#blank();
    if (this.text[this.#i] === ',') this.#i++;
    else if (this.text[this.#i] !== close) throw new Unreadable('a YAML list');
  }

  #word(depth: number, key: boolean): string {
    const c = this.text[this.#i] ?? '';
    if (c === '"' || c === "'") {
      let out = '';
      for (this.#i++; ; this.#i++) {
        const d = this.text[this.#i];
        if (d === undefined) throw new Unreadable('a YAML text');
        if (d === c && c === "'" && this.text[this.#i + 1] === "'") this.#i++;
        else if (d === c) break;
        else if (d === '\\' && c === '"') {
          const e = this.text[++this.#i] ?? '';
          if (!/["\\/nt]/.test(e)) throw new Unreadable('a YAML escape');
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          continue;
        }
        out += d;
      }
      this.#i++;
      return out;
    }
    if (/[&*!|>%@`]/.test(c)) throw new Unreadable('a YAML text');
    const from = this.#i;
    while (this.#i < this.text.length) {
      const d = this.text[this.#i] ?? '';
      if (depth > 0 && /[,[\]{}]/.test(d)) break;
      if (d === ':' && (key || /^:(\s|$)/.test(this.text.slice(this.#i, this.#i + 2)))) break;
      this.#i++;
    }
    return this.text.slice(from, this.#i).trim();
  }
}
