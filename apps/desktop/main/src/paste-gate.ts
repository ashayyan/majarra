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
const all = (...words: readonly Words[]): string => words.filter((w) => w !== undefined).join('\n');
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
  'attach.text': text,
  'askBar.ask': text,
  'godMode.answer': (request) => ('text' in request ? request.text : undefined),
  'thread.create': ({ title, words }) => all(title, words),
  'routine.create': ({ name, prompt }) => all(name, prompt),
  'routine.update': ({ name, prompt }) => all(name, prompt),
  'bot.create': ({ name, description, rolePrompt }) => all(name, description, rolePrompt),
  'bot.update': ({ name, description, rolePrompt }) => all(name, description, rolePrompt),
  'bot.draft': ({ description }) => description,
};

/** Where a key has no place: a chat's name stands in every list, and a skill is read by every bot. */
const NEVER = {
  'thread.rename': (request: IpcRequest<'thread.rename'>): Words => request.title,
  'skills.draft': ({ title, instructions }: IpcRequest<'skills.draft'>): Words => all(title, instructions),
};

const READS: Partial<Record<IpcChannel, unknown>> = { ...WORDS, ...NEVER };

/** Throws when the words hold something shaped like a secret, unless the person said to send them as they are. */
export function guardWords(words: string, secretOk?: true): void {
  if (secretOk) return;
  const kinds = new Set(findPastedSecrets(words).map(({ kind }) => kind));
  if (kinds.size > 0) throw new SecretInTextError([...kinds]);
}

/** Looks at a request before its handler runs. */
export function guardRequest<C extends IpcChannel>(channel: C, request: IpcRequest<C>): void {
  const wordsOf = (READS as Partial<Record<IpcChannel, (request: IpcRequest<C>) => Words>>)[channel];
  const words = wordsOf?.(request);
  if (words !== undefined) guardWords(words, (request as { readonly secretOk?: true }).secretOk);
}

/** The longest name a chat gets from its first message, as the window cuts it. */
const NAME_MAX = 60;

/** A name made of the words a chat starts with, and never of a key that stands in them. */
export const nameFrom = (words: string): string => Array.from(withoutPastedSecrets(words).trim().replace(/\s+/g, ' ')).slice(0, NAME_MAX).join('');

/** What a new chat is called: the window's cut of its first message, and never a key that stands in it. */
export const chatName = (title: string, words: string = title): string => (withoutPastedSecrets(words) === words ? title : nameFrom(words));

/** What a request saves: all of it but the person's yes to send the words as they are. */
export function forStore<T extends { readonly secretOk?: true | undefined }>(request: T): Omit<T, 'secretOk'> {
  const { secretOk, ...rest } = request;
  void secretOk;
  return rest;
}
