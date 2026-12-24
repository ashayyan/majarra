import { HOLE, type Arg } from './command-parse.js';
import { go, is, unread, words, type Act } from './command-table.js';

/**
 * The small languages that are written on a command line: sed, awk, SQL, Redis, the Mongo shell and
 * patches (God mode). Each has a reader of its own that goes through the text once. A script goes
 * only when every command and call in it is on the list below.
 */

// ---------------------------------------------------------------- sed

/** A sed script made only of the commands that cannot start a program or open another file. */
export function plainSed(script: string): boolean {
  let i = 0;
  const take = (re: RegExp): string => {
    re.lastIndex = i;
    const found = re.exec(script)?.[0] ?? '';
    i += found.length;
    return found;
  };
  /** Past the next `mark` that is not escaped. In a pattern a mark inside `[…]` does not count, and not every sed agrees. */
  const past = (mark: string, pattern: boolean): boolean => {
    while (i < script.length && script[i] !== mark) {
      if (pattern && script[i] === '[') {
        const from = i++;
        if (script[i] === '^') i++;
        if (script[i] === ']') i++;
        while (i < script.length && script[i] !== ']') {
          const kind = script[i] === '[' ? (script[i + 1] ?? '') : '';
          if (/[:.=]/.test(kind)) {
            const end = script.indexOf(`${kind}]`, i + 2);
            if (end === -1) return false;
            i = end + 2;
          } else i++;
        }
        if (i >= script.length || script.slice(from, i).includes(mark)) return false;
        i++;
      } else i += script[i] === '\\' ? 2 : 1;
    }
    i++;
    return i <= script.length;
  };
  while (i < script.length) {
    take(/[\s;{}]*/y);
    for (let n = 0; n < 2; n++) {
      take(/([+~]?\d+(~\d+)?|\$)/y);
      if (script[i] === '/') {
        i++;
        if (!past('/', true)) return false;
        take(/[IM]*/y);
      }
      if (take(/\s*,\s*/y) === '') break;
    }
    take(/[\s!]*/y);
    const c = script[i];
    if (c === undefined) return true;
    i++;
    if (c === 's' || c === 'y') {
      const mark = script[i] ?? '';
      i++;
      if (mark === '' || /[\s\\[\]\w]/.test(mark) || !past(mark, c === 's') || !past(mark, false)) return false;
      if (!/^[gpiIM0-9]*$/.test(take(/[A-Za-z0-9]*/y))) return false;
    } else if (/[aic]/.test(c)) take(/(\\[\s\S]|[^\\\n])*/y);
    else if (/[:bt]/.test(c)) take(/\s*[\w.-]*/y);
    else if (!/[dDpPnNgGhHxlqQz=}]/.test(c)) return false;
    take(/[ \t]*\d*[ \t]*/y);
    if (i < script.length && !/[;\n}]/.test(script[i] ?? '')) return false;
  }
  return true;
}

// ---------------------------------------------------------------- awk

const AWK_CALLS = words(
  `length substr index split sub gsub match sprintf sin cos atan2 exp log sqrt int rand srand tolower toupper gensub strftime mktime systime asort asorti strtonum and or xor lshift rshift compl patsplit
   typeof isarray if while for switch print printf return in delete`,
);
/** After one of these a slash opens a pattern. */
const AWK_BEFORE_PATTERN = words('print printf return in case');

/** An awk program that only computes and prints: no other program, pipe, file or name of a call that is made up. */
export function plainAwk(program: string): boolean {
  const defined = new Set([...program.matchAll(/\bfunc(?:tion)?\s+(\w+)/g)].map((m) => m[1] ?? ''));
  const token = /[ \t\r]+|\\\r?\n|#[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|([A-Za-z_]\w*)([ \t]*\()?|\d[\w.]*|\|\||&&|>>|[\s\S]/y;
  /** What came before: a value, after which a slash divides, or something else. */
  let value = false;
  let depth = 0;
  let square = 0;
  let printing = -1;
  for (let i = 0; i < program.length; i = token.lastIndex) {
    token.lastIndex = i;
    const m = token.exec(program);
    if (!m) return false;
    const t = m[0];
    if (/^([ \t\r]|\\\r?\n|#)/.test(t)) continue;
    const name = m[1];
    if (name !== undefined) {
      if (/^(system|getline|close|fflush|ENVIRON|ARGV|ARGC|include|load)$/.test(name)) return false;
      if (m[2] !== undefined) {
        // A blank may stand between a call that is built in and its bracket, and a variable may stand before one.
        if (!AWK_CALLS.has(name) && !defined.has(name)) return false;
        depth++;
      }
      if (/^printf?$/.test(name)) printing = depth - (m[2] === undefined ? 0 : 1);
      value = m[2] === undefined && !AWK_BEFORE_PATTERN.has(name);
      continue;
    }
    if (t === '/' && !value) {
      const pattern = /\/((?:\\[^\n]|\[\^?\]?(?:\\[^\n]|[^\]\\\n])*\]|[^/\\[\n])*)\//y;
      pattern.lastIndex = i;
      const found = pattern.exec(program);
      if (!found) return false;
      // An awk that ends the pattern at a slash in `[…]` stops at the `]` that is then left over, and runs nothing.
      const slash = /(?<!\\)\/(.*)$/s.exec(found[1] ?? '')?.[1];
      if (slash !== undefined && (square > 0 || slash.includes('[') || !slash.includes(']'))) return false;
      token.lastIndex = pattern.lastIndex;
      value = true;
      continue;
    }
    if (t === '|' || t === '@' || t === '\\' || t === '"') return false;
    if (t === '[') square++;
    if (t === ']') square--;
    if (t === '(' || t === '[') depth++;
    if (t === ')' || t === ']') depth--;
    if (/^>>?$/.test(t) && (t === '>>' || (printing !== -1 && depth <= printing))) return false;
    if (/^[;\n{}]$/.test(t)) printing = -1;
    value = /^["\d)\]$]/.test(t) && t !== '$';
  }
  return true;
}

// ---------------------------------------------------------------- SQL

/** How one family of databases reads quotes and comments. */
interface Dialect {
  readonly backslash: boolean;
  /** `--` opens a comment only before a blank, and `#` opens one too. */
  readonly mysql: boolean;
  readonly nested: boolean;
}
const DIALECTS: readonly Dialect[] = [
  { backslash: false, mysql: false, nested: true },
  { backslash: true, mysql: true, nested: false },
  { backslash: false, mysql: false, nested: false },
];

interface SqlToken {
  /** A word in lower case, a sign, or `'` for a text and `0` for a number. */
  readonly t: string;
  readonly text?: string;
  readonly line: boolean;
}

/** The words outside texts and comments. A text that does not end takes the rest with it, as it does for the database. */
function sqlTokens(s: string, { backslash, mysql, nested }: Dialect): SqlToken[] {
  const out: SqlToken[] = [];
  let line = true;
  const push = (t: string, text?: string): void => {
    out.push({ t, line, ...(text !== undefined && { text }) });
    line = false;
  };
  const word = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
  const dollar = /\$(\w*)\$/y;
  let i = 0;
  while (i < s.length) {
    const c = s[i] ?? '';
    if (/\s/.test(c)) {
      line ||= c === '\n';
      i++;
    } else if ((c === '-' && s[i + 1] === '-' && (!mysql || /^\s?$/.test(s[i + 2] ?? ''))) || (mysql && c === '#')) {
      const end = s.indexOf('\n', i);
      i = end === -1 ? s.length : end;
    } else if (c === '/' && s[i + 1] === '*') {
      if (mysql && /[!M+]/.test(s[i + 2] ?? '')) {
        // `/*!50000 … */` runs.
        i += 3;
        while (/[\d!]/.test(s[i] ?? '')) i++;
        continue;
      }
      let depth = 1;
      i += 2;
      while (i < s.length && depth > 0) {
        if (s[i] === '*' && s[i + 1] === '/') depth--;
        else if (nested && s[i] === '/' && s[i + 1] === '*') depth++;
        else {
          i++;
          continue;
        }
        i += 2;
      }
    } else if (c === '*' && s[i + 1] === '/') i += 2;
    else if (/['"`]/.test(c)) {
      const from = ++i;
      while (i < s.length && (s[i] !== c || s[i + 1] === c)) i += s[i] === c || (backslash && s[i] === '\\') ? 2 : 1;
      if (c === "'") push("'", s.slice(from, i));
      else push(s.slice(from, i).toLowerCase().replace(/\W+/g, '_') || '_');
      i++;
    } else if (c === '$' && !mysql && ((dollar.lastIndex = i), dollar.test(s))) {
      const tag = s.slice(i, dollar.lastIndex);
      const end = s.indexOf(tag, dollar.lastIndex);
      push("'", s.slice(dollar.lastIndex, end === -1 ? s.length : end));
      i = end === -1 ? s.length : end + tag.length;
    } else if (((word.lastIndex = i), word.test(s))) {
      push(s.slice(i, word.lastIndex).toLowerCase());
      i = word.lastIndex;
    } else if (/\d/.test(c)) {
      while (/[\w.]/.test(s[i] ?? '')) i++;
      push('0');
    } else {
      push(c);
      i++;
    }
  }
  return out;
}

const SQL_STARTS = words(
  `select values with show explain describe desc pragma table use set begin start commit rollback end savepoint release insert update replace merge create analyze vacuum reindex refresh alter comment grant
   revoke listen unlisten notify fetch declare close lock delete drop truncate optimize check checksum deallocate discard reset cluster rename go print`,
);
/** Words that open a file, start a program or run a text, wherever they stand. */
const SQL_REACHES = words(
  `program outfile dumpfile attach copy load infile directory extension xp_cmdshell openrowset bulk utl_file utl_http dbms_scheduler sys_exec sys_eval sys_get lib_mysqludf_sys server foreign plpythonu plpython3u plperlu
   plsh c_function execute exec call handler purge install import export`,
);
const SQL_CALL_REACHES = /^(pg_(read|write|ls|execute|file|terminate|cancel|reload|rotate|switch|create|drop|start|stop|promote|logical)\w*|lo_\w+|xp_\w+|sp_\w+|sys_\w+|dblink\w*|load_\w+|readfile|writefile|edit|shell|system|file|url|s3|remote|read_\w+|write_\w+|http\w*|fts3_tokenizer|query_to_xml\w*|set_config|current_setting|sleep_until)$/;
/** What the shells of databases show with words of their own. */
const PSQL_SHOWS = /^(d\w*|l|x|timing|q|pset|conninfo|echo|a|t|h|z|encoding|g|gx|r|p|s|u|n|c)$/;
const SQLITE_SHOWS = words('tables schema headers header mode indexes indices databases width dump quit exit help nullvalue separator timer changes stats show eqp fullschema limit print bail dbinfo');

/** `where a = 1 and …`: at least one column held against one value, and nothing that lets the others in. */
function narrows(tokens: readonly SqlToken[]): boolean {
  if (tokens.some(({ t }) => /^(or|not|xor|true|\|)$/.test(t))) return false;
  const one = (t: SqlToken | undefined): boolean => t !== undefined && /^['0?$:@]$/.test(t.t);
  return tokens.some(({ t }, i) => {
    const before = tokens[i - 1];
    if (!before || !/^[a-z_]/.test(before.t) || /^(and|where|limit)$/.test(before.t)) return false;
    if (t === '=') return one(tokens[i + 1]) && !/[<>!=+*/|-]/.test(tokens[i + 2]?.t ?? '');
    return t === 'in' && tokens[i + 1]?.t === '(' && one(tokens[i + 2]);
  });
}

function sqlStatement(tokens: readonly SqlToken[]): 'go' | 'data' | 'unread' {
  const at = (i: number): string => tokens[i]?.t ?? '';
  const first = at(0) === '(' ? at(1) : at(0);
  if (first === '') return 'go';
  if (first === '\\') return PSQL_SHOWS.test(at(1)) && !tokens.some(({ t }) => t === '|' || t === '!') ? 'go' : 'unread';
  if (first === '.') return SQLITE_SHOWS.has(at(1)) && !tokens.some(({ t }) => t === '|') ? 'go' : 'unread';
  let worst: 'go' | 'unread' = SQL_STARTS.has(first) ? 'go' : 'unread';
  if (first === 'shutdown') return 'data';
  for (const [i, { t, text, line }] of tokens.entries()) {
    if (t === 'drop' || t === 'truncate' || (t === 'detach' && at(i + 1) === 'partition')) {
      if (at(i + 1) !== '(' && !(t === 'drop' && /^(not|default|constraint|identity|expression)$/.test(at(i + 1)))) return 'data';
    }
    if (t === 'delete' && at(i + 1) === 'from') {
      let end = i + 1;
      let where = -1;
      for (let depth = 0; end < tokens.length; end++) {
        const word = at(end);
        if (word === '(') depth++;
        if (word === ')' && --depth < 0) break;
        if (depth === 0 && word === 'where') where = end;
        if (depth === 0 && word === 'returning') break;
      }
      if (where === -1 || !narrows(tokens.slice(where, end))) return 'data';
    }
    if (SQL_REACHES.has(t) && at(i - 1) !== '.' && !/^[,)=]$/.test(at(i + 1)) && !(t === 'execute' && /^(grant|revoke)$/.test(first)) && !(t === 'execute' && /^(function|procedure)$/.test(at(i + 1)))) worst = 'unread';
    if (at(i + 1) === '(' && SQL_CALL_REACHES.test(t) && !/^pg_(create_restore_point)$/.test(t)) worst = 'unread';
    if ((t === '\\' && !/^(g|gx)$/.test(at(i + 1))) || (t === '.' && line)) worst = 'unread';
    if (t === 'language' && !/^(sql|plpgsql)$/.test(at(i + 1)) && tokens[i + 1]?.text !== 'plpgsql') worst = 'unread';
    if (/^(global|persist|persist_only|system)$/.test(t) && i === 1 && /^(set|alter)$/.test(first)) worst = 'unread';
    // The body of a function runs later, and what it holds is only looked through.
    if (first === 'create' && text !== undefined && /\b(drop|delete|truncate|execute|copy|perform|dblink|pg_\w+|lo_\w+)\b/i.test(text) && tokens.some(({ t: w }) => /^(function|procedure|event)$/.test(w))) worst = 'unread';
  }
  return worst;
}

/** SQL, or the words of a database shell, read the way each family of databases reads its quotes; the worst reading counts. */
export function sqlActs(text: string): Act[] {
  let worst: 'go' | 'data' | 'unread' = text.includes(HOLE) ? 'unread' : 'go';
  for (const dialect of DIALECTS) {
    let statement: SqlToken[] = [];
    const end = (): void => {
      const says = sqlStatement(statement);
      if (says === 'data' || (says === 'unread' && worst === 'go')) worst = says;
      statement = [];
    };
    for (const token of sqlTokens(text, dialect)) {
      // A word of the shell itself ends with its line, and starts one.
      const shell = /^[\\.]$/.test(statement[0]?.t ?? '');
      if (token.t === ';' || (token.line && (shell || (/^[\\.]$/.test(token.t) && statement.length === 0)))) end();
      if (token.t !== ';') statement.push(token);
    }
    end();
  }
  return [worst === 'go' ? go : is(worst)];
}

// ---------------------------------------------------------------- Redis and Mongo

const REDIS_SHOWS = words(
  `ping echo get mget getrange strlen exists ttl pttl type keys scan dbsize info time memory lastsave randomkey object hget hmget hgetall hkeys hvals hlen hexists hscan hstrlen lrange llen lindex lpos
   smembers sismember smismember scard sscan srandmember sinter sunion sdiff zrange zrevrange zrangebyscore zcard zscore zmscore zrank zrevrank zcount zscan xlen xrange xrevrange xinfo xread pfcount bitcount getbit
   geopos geodist geosearch pubsub subscribe psubscribe monitor select auth quit command latency slowlog role wait
   set setex psetex setnx mset msetnx append incr incrby incrbyfloat decr decrby hset hmset hsetnx hincrby lpush rpush lpushx rpushx lset linsert sadd zadd zincrby xadd xgroup xack expire expireat pexpire persist
   publish pfadd setbit setrange geoadd copy multi exec discard watch unwatch bgsave save`,
);
const REDIS_DELETES = words('del unlink flushall flushdb getdel hdel srem spop zrem zpopmin zpopmax zremrangebyrank zremrangebyscore zremrangebylex ltrim lrem lpop rpop xtrim xdel shutdown swapdb restore migrate rename renamenx');
/** Lines of redis-cli. */
export function redisActs(text: string): Act[] {
  let worst: Act = go;
  for (const line of text.split('\n')) {
    const [first = '', second = ''] = line.trim().toLowerCase().split(/\s+/);
    if (first === '' || REDIS_SHOWS.has(first)) continue;
    if (REDIS_DELETES.has(first)) return [is('data')];
    if (!/^(config|client|cluster|acl|function|script|module)$/.test(first) || !/^(get|list|info|nodes|slots|id|getname|whoami|cat|exists|myid|help)$/.test(second)) worst = unread();
  }
  return [worst];
}

const MONGO_CALLS = words(
  `find findone countdocuments estimateddocumentcount count aggregate distinct insertone insertmany insert updateone updatemany replaceone findoneandupdate getcollectionnames getcollectioninfos getcollection stats
   datasize totalindexsize storagesize getindexes createindex createindexes createcollection limit sort pretty toarray explain project projection skip size hasnext next foreach map filter itcount serverstatus
   version getname getmongo getdbs listdatabases admincommand runcommand print printjson objectid isodate numberint numberlong numberdecimal date now getsiblingdb hint maxtimems batchsize join tostring stringify
   getusers isvalid tojson`,
);
/** One expression of the Mongo shell. */
export function mongoActs(source: string): Act[] {
  const strings: string[] = [];
  const text = source.replace(/"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g, (s) => ` '${String(strings.push(s.slice(1, -1)) - 1)}' `);
  if (/[`"]|\\|\/\*|\/\/|=>|\bfunction\b|\$\(/.test(text)) return [unread()];
  // `db['users']['drop']()` is `db.users.drop()`.
  const code = text.replace(/\[\s*'(\d+)'\s*\]/g, (_, n: string) => `.${(strings[Number(n)] ?? '').replace(/\W/g, '_')}`);
  if (/\w\s*\[/.test(code.replace(/\b(in|return)\s*\[/g, ''))) return [unread()];
  let worst: Act = go;
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*\(\s*(\{\s*[^{}]*\})?/g)) {
    const name = (m[1] ?? '').toLowerCase();
    if (/^(drop\w*|remove\w*|deletemany|deleteone|findoneanddelete|findandmodify|bulkwrite|converttocapped|renamecollection|shutdownserver)$/.test(name)) {
      if (!/^(deletemany|deleteone|remove|findoneanddelete)$/.test(name) || !/^\{\s*[\w'.]+\s*:\s*(\d+|'\d+'\s*|ObjectId\s*)/.test(m[2] ?? '{}')) return [is('data')];
    } else if (!MONGO_CALLS.has(name)) worst = unread();
  }
  if (strings.some((s) => /^\$(out|merge|function|where|accumulator)$/.test(s)) || /\$(out|merge|function|where|accumulator)\b/.test(code)) worst = unread();
  if (/\b(drop\w*|shutdown)\s*:/i.test(code) || strings.some((s) => /^(drop\w*|shutdown)$/i.test(s))) return [is('data')];
  // Words such as `show dbs` need no bracket; anything else that is no call has nothing to start.
  return [worst];
}

// ---------------------------------------------------------------- patches

/** True when every file a patch names stays under the folder it is applied in. */
export function patchStays(text: string): boolean {
  for (const m of text.matchAll(/^(?:---|\+\+\+|rename (?:from|to)|copy (?:from|to)|diff --git|Index:)[ \t]+([^\n]*)/gm)) {
    for (const name of (m[1] ?? '').split(/\t|\s(?="?[ab]\/)/)) {
      const path = name.replace(/^"|"\s*$/g, '').trim();
      if (path !== '/dev/null' && (/^([/\\~]|[A-Za-z]:)/.test(path) || /(^|[/\\])\.\.([/\\]|$)/.test(path) || path.includes('\\'))) return false;
    }
  }
  return true;
}

/** A word of a command that is SQL. */
export const sql = (text: Arg): Act => ({ act: 'code', text, lang: 'sql' });
