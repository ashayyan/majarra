import { z } from 'zod';

/**
 * P7-B1 (part one): messages the person writes while a run is live wait in the thread's queue and
 * go out one by one, each after the run before it ends done. A run that ends with an error or is
 * stopped leaves the queue as it is; the person sends the next one or removes it.
 */

/** Most messages waiting in one thread. */
export const QUEUE_MAX_PER_THREAD = 20;
/** Longest queued message, as thread.send. */
export const QUEUE_TEXT_MAX = 32_000;

const id = z.string().min(1).max(100);

export const queuedMessageSchema = z.strictObject({
  id,
  text: z.string().min(1).max(QUEUE_TEXT_MAX),
  createdAt: z.string().max(40),
});
export type QueuedMessageView = z.output<typeof queuedMessageSchema>;

const queueSchema = z.array(queuedMessageSchema).max(QUEUE_MAX_PER_THREAD);

export const queueRequestSchemas = {
  // Waits behind the live run; with none live it goes out now.
  'thread.queue.add': z.strictObject({
    threadId: id,
    text: z
      .string()
      .max(QUEUE_TEXT_MAX)
      .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
  }),
  'thread.queue.list': z.strictObject({ threadId: id }),
  'thread.queue.remove': z.strictObject({ threadId: id, id }),
  // Send the oldest waiting message now (after a stop or an error); nothing when a run is live.
  'thread.queue.sendNext': z.strictObject({ threadId: id }),
} as const;

export const queueResponseSchemas = {
  // runId: the run the message started when the thread was idle; null when it waits.
  // problem 'full': the thread already has QUEUE_MAX_PER_THREAD waiting, so it was not added.
  'thread.queue.add': z.strictObject({ queued: queueSchema, runId: id.nullable(), problem: z.enum(['full']).nullable() }),
  'thread.queue.list': z.strictObject({ queued: queueSchema }),
  'thread.queue.remove': z.strictObject({ queued: queueSchema, removed: z.boolean() }),
  'thread.queue.sendNext': z.strictObject({ queued: queueSchema, runId: id.nullable() }),
} as const;

export type QueueChannel = keyof typeof queueRequestSchemas;
export const QUEUE_CHANNELS: readonly QueueChannel[] = Object.freeze(Object.keys(queueRequestSchemas) as QueueChannel[]);

export type QueueAddResponse = z.output<(typeof queueResponseSchemas)['thread.queue.add']>;
export type QueueListResponse = z.output<(typeof queueResponseSchemas)['thread.queue.list']>;
export type QueueRemoveResponse = z.output<(typeof queueResponseSchemas)['thread.queue.remove']>;
export type QueueSendNextResponse = z.output<(typeof queueResponseSchemas)['thread.queue.sendNext']>;
