/**
 * Every request the window can make, looked at field by field: one that takes free words is read for
 * keys by the paste gate, or stands below with the reason why not. A new field nobody thought about
 * fails here.
 */
import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS, ipcRequestSchemas, type IpcChannel } from '@majarra/shared';
import { guardRequest } from '../src/paste-gate.js';

/** Short, so it fits into a name too. Put together here: written out it would look like a real one. */
const KEY = `${['AK', 'IA'].join('')}${'Z7Q2'.repeat(4)}`;
const WORDS = `a ${KEY}`;

/** What the test reads of a zod schema. */
interface Def {
  readonly type: string;
  readonly shape?: Readonly<Record<string, Schema>>;
  readonly innerType?: Schema;
  readonly element?: Schema;
  readonly options?: readonly Schema[];
  readonly items?: readonly Schema[];
  readonly left?: Schema;
  readonly right?: Schema;
  readonly in?: Schema;
  readonly keyType?: Schema;
  readonly valueType?: Schema;
  readonly values?: readonly unknown[];
  readonly entries?: Readonly<Record<string, unknown>>;
}
interface Schema {
  readonly _zod: { readonly def: Def };
  safeParse(value: unknown): { readonly success: boolean };
}
/** One place in a request, and a request with these words there and nothing much anywhere else. */
interface Spot {
  readonly path: string;
  readonly value: unknown;
}

const INSIDE = new Set(['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'readonly', 'catch']);
const CLOSED = new Set(['number', 'int', 'boolean', 'literal', 'enum', 'null', 'undefined', 'void', 'never']);
const inner = ({ innerType, in: before }: Def): Schema => (innerType ?? before) as Schema;

/** A stand-in with the right shape: the gate reads requests that zod has let through. */
function blank({ _zod: { def } }: Schema): unknown {
  if (def.type === 'object') return Object.fromEntries(Object.entries(def.shape ?? {}).flatMap(([key, schema]) => (schema._zod.def.type === 'optional' ? [] : [[key, blank(schema)]])));
  if (def.type === 'array') return [];
  if (def.type === 'union') return blank((def.options ?? [])[0] as Schema);
  if (def.type === 'pipe' || INSIDE.has(def.type)) return blank(inner(def));
  if (def.type === 'literal') return def.values?.[0];
  if (def.type === 'enum') return Object.values(def.entries ?? {})[0];
  return def.type === 'string' ? 'x' : null;
}

/** Every place of a request where somebody's words can stand. */
function spots(schema: Schema): Spot[] {
  const { def } = schema._zod;
  const under = (child: Schema, at: string, put: (value: unknown) => unknown): Spot[] => spots(child).map(({ path, value }) => ({ path: `${at}${path}`, value: put(value) }));
  // A field that takes no space, such as the name of a model, can still take the key alone.
  if (def.type === 'string') return [WORDS, KEY].filter((value) => schema.safeParse(value).success).slice(0, 1).map((value) => ({ path: '', value }));
  if (def.type === 'pipe' || INSIDE.has(def.type)) return spots(inner(def));
  if (CLOSED.has(def.type)) return [];
  switch (def.type) {
    case 'object':
      return Object.entries(def.shape ?? {}).flatMap(([key, child]) => under(child, `.${key}`, (value) => ({ ...(blank(schema) as object), [key]: value })));
    case 'array':
      return under(def.element as Schema, '[]', (value) => [value]);
    case 'union':
      return (def.options ?? []).flatMap(spots);
    case 'record':
      return [...under(def.keyType as Schema, '{key}', (value) => ({ [String(value)]: blank(def.valueType as Schema) })), ...under(def.valueType as Schema, '{}', (value) => ({ x: value }))];
    default:
      // A kind of value this test cannot look into has to be named below.
      return [{ path: '', value: WORDS }];
  }
}

/** Not words of the person: the id of a stored thing, or what to look for in a list. */
const NAMES_A_THING = /(?:^|[.\w])(?:id|\w+Id|\w+Ids\[\])$/;
const SEARCHES = /\.(?:find|query)$/;

const CATALOGUE = 'a name main or the engine gave out, sent back';
const LOOKED_UP = 'names something that is stored already';
const OWN_FILE = "a file on the person's own disk, where they may keep what they like";
const FROM_A_BOT = 'made by a bot, and stands in its chat already';
const CHECKED = 'refused by the part that reads it, with its own reason';
const ONLY_READ = 'read once for the answer and never kept';

/** Fields that take any words and are not gated, by the start of their path, and why. */
const OPEN: Readonly<Record<string, string>> = {
  'app.ping.nonce': ONLY_READ,
  'secret.put.value': 'the vault, where a key belongs',
  'voice.transcribe.pcm': 'sound',
  'terminal.write.data': "keys typed into the person's own terminal",
  'attach.url.url': 'an address to open',
  'browser.act.url': 'an address to open',
  'attach.drop.entries[]': OWN_FILE,
  'fileView.': OWN_FILE,
  'folder.': OWN_FILE,
  'sheets.': OWN_FILE,
  'viz.save.': OWN_FILE,
  'documents.keep.': OWN_FILE,
  'documents.preview.': OWN_FILE,
  'viz.frame.html': FROM_A_BOT,
  'board.keep.tiles[].content.columns': FROM_A_BOT,
  'board.keep.tiles[].content.rows': FROM_A_BOT,
  'board.keep.tiles[].content.items': FROM_A_BOT,
  'board.keep.tiles[].content.html': FROM_A_BOT,
  'board.keep.tiles[].content.sheet': LOOKED_UP,
  'board.keep.tiles[].view.': 'chooses among the columns and values of the tile',
  'board.change.changes[].content.columns': FROM_A_BOT,
  'board.change.changes[].content.rows': FROM_A_BOT,
  'board.change.changes[].content.items': FROM_A_BOT,
  'board.change.changes[].content.html': FROM_A_BOT,
  'board.change.changes[].content.sheet': LOOKED_UP,
  'board.change.changes[].view.': 'chooses among the columns and values of the tile',
  'recording.stop.title': 'goes into a draft in the window, and saving that is refused',
  'skills.save.': CHECKED,
  'team.importPack.text': CHECKED,
  'bot.packExport.title': CHECKED,
  'bot.packPreview.text': CHECKED,
  'bot.packImport.text': CHECKED,
  'localMcp.preview.command': CHECKED,
  'localMcp.preview.args[]': CHECKED,
  'localMcp.preview.cwd': 'a folder',
  'team.estimate.roles[]': ONLY_READ,
  'team.check.draft.': ONLY_READ,
  'routine.parseSchedule.text': ONLY_READ,
  'routine.previewSchedule.schedule.': ONLY_READ,
  'job.siteWarnings.goal': ONLY_READ,
  'askBar.submit.text': 'put into the message box, and held there when it is sent',
  'thread.rename.words': 'main makes the name of these and leaves the key out',
  'meetings.get.series': LOOKED_UP,
  'meetings.forgetSeries.series': LOOKED_UP,
  'chatTools.set.off[]': CATALOGUE,
  'settings.addAskRule.scope.tool': CATALOGUE,
  'settings.addNeverRule.scope.tool': CATALOGUE,
  'toolInstall.start.line': CATALOGUE,
  'pictures.set.model': CATALOGUE,
  'settings.setReadAloud.voice': CATALOGUE,
};

const free = IPC_CHANNELS.flatMap((channel) => spots(ipcRequestSchemas[channel] as unknown as Schema).map(({ path, value }) => ({ channel, field: `${channel}${path}`, value })));
const gated = (channel: IpcChannel, value: unknown): boolean => {
  try {
    guardRequest(channel, value as never);
    return false;
  } catch (error) {
    if ((error as Error).name === 'SecretInTextError') return true;
    throw error;
  }
};

describe('the words of every request', () => {
  it('are read for keys, or are left out for a reason', () => {
    const forgotten = free.filter(({ channel, field, value }) => !gated(channel, value) && !NAMES_A_THING.test(field) && !SEARCHES.test(field) && !Object.keys(OPEN).some((start) => field.startsWith(start)));
    expect([...new Set(forgotten.map(({ field }) => field))]).toEqual([]);
  });

  it('no reason stands for a field that is gone or is read', () => {
    for (const start of Object.keys(OPEN)) {
      const fields = free.filter(({ field }) => field.startsWith(start));
      expect(fields.length, start).toBeGreaterThan(0);
      expect(fields.filter(({ channel, value }) => gated(channel, value)).map(({ field }) => field), start).toEqual([]);
    }
  });

  it('are found where they are known to be', () => {
    const fields = new Set(free.map(({ field }) => field));
    for (const known of ['thread.send.text', 'team.save.roles[].part', 'board.change.changes[].content.text', 'board.keep.board.name', 'documents.keep.words.slides[].bullets[]']) expect(fields).toContain(known);
  });
});
