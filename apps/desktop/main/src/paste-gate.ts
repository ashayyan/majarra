import { findPastedSecrets, withoutPastedSecrets } from '@majarra/core';
import { SECRET_IN_TEXT, type IpcChannel, type IpcRequest, type PastedSecretKind } from '@majarra/shared';

/** Holds the person's own words back when a key was pasted into them, before a model or the chat has them. */

/** Thrown when the person's words hold something shaped like a secret. Carries the kinds, never the words. */
export class SecretInTextError extends Error {
  constructor(readonly secrets: readonly PastedSecretKind[]) {
    super(SECRET_IN_TEXT);
    this.name = 'SecretInTextError';
  }
}

/** The channels where the person can say "send as it is". */
type Holds<R> = R extends unknown ? (string extends keyof R ? never : 'secretOk' extends keyof R ? true : never) : never;
type Held = { [C in IpcChannel]: [Holds<IpcRequest<C>>] extends [never] ? never : C }[IpcChannel];

type Words = string | undefined;
/** Several places of one request, read one by one. */
const all = (...words: readonly (Words | null)[]): string => words.filter((w) => w != null).join('\n');
const text = (request: { readonly text?: string | undefined }): string | undefined => request.text;
const goal = (request: { readonly goal: string }): string => request.goal;

/** Where each of them has the person's words. One that is not here does not compile. */
const WORDS: { readonly [C in Held]: (request: IpcRequest<C>) => string | undefined } = {
  'thread.send': text,
  'thread.fork': text,
  'thread.queue.add': text,
  'thread.queue.steer': text,
  'thread.queue.edit': text,
  'job.start': goal,
  'job.answer': text,
  'team.run': goal,
  'side.ask': text,
  'plan.approve': text,
  'attach.text': (request) => all(request.name, request.text),
  'askBar.ask': text,
  'godMode.answer': (request) => ('text' in request ? request.text : undefined),
  'thread.create': ({ title, words }) => all(title, words),
  'routine.create': ({ name, prompt }) => all(name, prompt),
  'routine.update': ({ name, prompt }) => all(name, prompt),
  'bot.create': ({ name, description, rolePrompt }) => all(name, description, rolePrompt),
  'bot.update': ({ name, description, rolePrompt }) => all(name, description, rolePrompt),
  'bot.draft': ({ description }) => description,
  'memory.add': text,
  'memory.update': text,
  'learn.keep': text,
  'team.save': ({ name, roles }) => all(name, ...roles.flatMap(({ label, part }) => [label, part])),
};

type Tile = Pick<IpcRequest<'board.keep'>['tiles'][number], 'name' | 'content'>;
/** What the person writes on a board: names, notes and the words of a diagram. A bot's tables, numbers and pages stand in its chat already. */
const onBoard = (tile: Tile | IpcRequest<'board.change'>['changes'][number]): string => {
  const content = 'content' in tile ? tile.content : undefined;
  const words = content?.kind === 'note' ? [content.text] : content?.kind === 'diagram' ? [...content.nodes.flatMap(({ label, group }) => [label, group]), ...content.links.flatMap(({ label, from, to }) => [label, from, to])] : [];
  return all('name' in tile ? tile.name : undefined, ...words);
};
const name = (request: { readonly name?: Words }): Words => request.name;
const account = ({ label, planName }: { readonly label?: Words; readonly planName?: Words | null }): Words => all(label, planName);
/** The models a bot or a role of a team works with. */
const models = (by: { readonly model?: Words | null; readonly lightModel?: Words | null; readonly fallbacks?: readonly { readonly model?: Words | null }[] | undefined; readonly backups?: readonly { readonly model?: Words | null }[] }): string =>
  all(by.model, by.lightModel, ...[...(by.fallbacks ?? []), ...(by.backups ?? [])].map(({ model }) => model));
const rule = ({ scope }: IpcRequest<'settings.addNeverRule'>): Words => scope.value;

/**
 * Where a key has no place, so there is no "as it is": a name stands in every list, a skill is read
 * by every bot, a saved prompt is sent again and again, and a commit goes where others read it. A
 * plan with a key in it waits as it was; the person's yes belongs to its approval. The name of a model,
 * a container or a variable is no place for one either, also where the words beside it may hold one.
 */
const NEVER: { readonly [C in IpcChannel]?: (request: IpcRequest<C>) => Words } = {
  'thread.create': ({ model }) => model ?? undefined,
  'thread.setModel': ({ model }) => model ?? undefined,
  'bot.create': models,
  'bot.update': models,
  'team.save': ({ roles }) => all(...roles.map(models)),
  // Words of a draft that the window wants to keep on this computer: they are held against the same rules as a save.
  'team.check': (request) => ('words' in request ? request.words : undefined),
  'thread.rename': (request: IpcRequest<'thread.rename'>): Words => request.title,
  'skills.draft': ({ title, instructions }: IpcRequest<'skills.draft'>): Words => all(title, instructions),
  'plan.save': text,
  'prompt.save': ({ name: called, text: said }) => all(called, said),
  'room.create': name,
  'room.update': name,
  'board.create': name,
  'board.rename': name,
  'board.keep': ({ board, tiles }) => all('name' in board ? board.name : undefined, ...tiles.map(onBoard)),
  'board.change': ({ changes }) => all(...changes.map(onBoard)),
  'accounts.add': account,
  'accounts.update': account,
  'usage.setPlanPrice': account,
  'machine.add': ({ draft }) => all(...Object.values(draft).filter((value) => typeof value === 'string')),
  'connection.connect': name,
  'localMcp.preview': (request) => all(request.name, ...request.envNames),
  'localMcp.pasteEnv': name,
  'apiProviders.setModel': ({ model }) => model,
  'settings.addAskRule': rule,
  'settings.addNeverRule': rule,
  'worktree.commit': ({ message }) => message,
  'worktree.ask': (request) => ('title' in request ? all(request.title, request.body) : undefined),
};

/** Throws when the words hold something shaped like a secret, unless the person said to send them as they are. */
export function guardWords(words: string, secretOk?: true): void {
  if (secretOk) return;
  const kinds = new Set(findPastedSecrets(words).map(({ kind }) => kind));
  if (kinds.size > 0) throw new SecretInTextError([...kinds]);
}

/** Looks at a request before its handler runs. */
export function guardRequest<C extends IpcChannel>(channel: C, request: IpcRequest<C>): void {
  const read = (from: object): string => (from as Partial<Record<IpcChannel, (request: IpcRequest<C>) => Words>>)[channel]?.(request) ?? '';
  guardWords(read(NEVER));
  guardWords(read(WORDS), (request as { readonly secretOk?: true }).secretOk);
}

/** The longest name a chat gets from its first message, as the window cuts it. */
const NAME_MAX = 60;

/** A name made of the words a chat starts with, and never of a key that stands in them. */
export const nameFrom = (words: string): string => Array.from(withoutPastedSecrets(words).trim().replace(/\s+/g, ' ')).slice(0, NAME_MAX).join('');

/** What a new chat is called: the window's cut of its first message, and never a key that stands in it. */
export const chatName = (title: string, words: string = title): string => (withoutPastedSecrets(words) === words ? title : nameFrom(words));

/** What a request saves: all of it but the person's yes to send the words as they are. */
export function forStore<T extends { readonly secretOk?: true | undefined }>(request: T): T extends unknown ? Omit<T, 'secretOk'> : never {
  const { secretOk, ...rest } = request;
  void secretOk;
  return rest as T extends unknown ? Omit<T, 'secretOk'> : never;
}
