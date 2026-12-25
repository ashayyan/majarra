import { findPastedSecrets } from '@majarra/core';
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
  'pipeline.start': goal,
  'side.ask': text,
  'plan.approve': text,
  'attach.text': text,
  'askBar.ask': text,
  'godMode.answer': (request) => ('text' in request ? request.text : undefined),
};

/** Throws when the words hold something shaped like a secret, unless the person said to send them as they are. */
export function guardWords(words: string, secretOk?: true): void {
  if (secretOk) return;
  const kinds = new Set(findPastedSecrets(words).map(({ kind }) => kind));
  if (kinds.size > 0) throw new SecretInTextError([...kinds]);
}

/** Looks at a request before its handler runs. */
export function guardRequest<C extends IpcChannel>(channel: C, request: IpcRequest<C>): void {
  const wordsOf = (WORDS as Partial<Record<IpcChannel, (request: IpcRequest<C>) => string | undefined>>)[channel];
  const words = wordsOf?.(request);
  if (words !== undefined) guardWords(words, (request as { readonly secretOk?: true }).secretOk);
}
