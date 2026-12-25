import { z } from 'zod';
import { secretOk } from './paste.js';

/**
 * P7-B1 (part one): messages the person writes while a run is live wait in the thread's queue and
 * go out one by one, each after the run before it ends done. A run that ends with an error or is
 * stopped leaves the queue as it is; the person sends the next one or removes it.
 */

/** Most messages waiting in one thread. */
export const QUEUE_MAX_PER_THREAD = 20;
/** Longest queued message, as thread.send. */
export const QUEUE_TEXT_MAX = 32_000;

/** Why Majarra did not send the next waiting message by itself: nobody was there, a spending limit, or something else. */
export const QUEUE_REFUSALS = Object.freeze(['needs_you', 'cap', 'failed'] as const);
export type QueueRefusal = (typeof QUEUE_REFUSALS)[number];

const id = z.string().min(1).max(100);

export const queuedMessageSchema = z.strictObject({
  id,
  text: z.string().min(1).max(QUEUE_TEXT_MAX),
  createdAt: z.string().max(40),
  // From a copy of the data that was opened, so it may be sent already: it waits for the person.
  held: z.literal(true).optional(),
  // It was its turn and it could not go: the person reads why, and sends it.
  refused: z.enum(QUEUE_REFUSALS).optional(),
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
    secretOk,
  }),
  'thread.queue.list': z.strictObject({ threadId: id }),
  'thread.queue.remove': z.strictObject({ threadId: id, id }),
  // Send the oldest waiting message now (after a stop or an error); nothing when a run is live.
  'thread.queue.sendNext': z.strictObject({ threadId: id }),
  // Part three: a short note for the live run, read at its next step without stopping it.
  'thread.queue.steer': z.strictObject({
    threadId: id,
    text: z
      .string()
      .max(QUEUE_TEXT_MAX)
      .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
    secretOk,
  }),
} as const;

/**
 * Part three (steering): what became of a note written while a bot works.
 * - steered: the live run takes it at its next step (between tool calls); it is stored as the
 *   person's message on that run (`note`), and the run goes on.
 * - queued: it waits in the queue instead. reason 'engine': this engine cannot take input while it
 *   works, so it reads the note when it finishes; 'ending': the run was already ending.
 * - sent: no run was live, so it went out as the next message (`runId`).
 * - approval_pending: the run waits on the person's answer to an approval; nothing was done, so a
 *   note can never stand in for that answer.
 * - full: it would have waited, but the queue is full; nothing was done.
 */
export const STEER_OUTCOMES = ['steered', 'queued', 'sent', 'approval_pending', 'full'] as const;
export type SteerOutcome = (typeof STEER_OUTCOMES)[number];
export const steerNoteSchema = z.strictObject({
  id,
  text: z.string().min(1).max(QUEUE_TEXT_MAX),
  createdAt: z.string().max(40),
});
export type SteerNote = z.output<typeof steerNoteSchema>;

export const queueResponseSchemas = {
  // runId: the run the message started when the thread was idle; null when it waits.
  // problem 'full': the thread already has QUEUE_MAX_PER_THREAD waiting, so it was not added.
  'thread.queue.add': z.strictObject({ queued: queueSchema, runId: id.nullable(), problem: z.enum(['full']).nullable() }),
  'thread.queue.list': z.strictObject({ queued: queueSchema }),
  'thread.queue.remove': z.strictObject({ queued: queueSchema, removed: z.boolean() }),
  'thread.queue.sendNext': z.strictObject({ queued: queueSchema, runId: id.nullable() }),
  // runId: the run that took the note (steered) or that it started (sent); else null.
  'thread.queue.steer': z.strictObject({
    outcome: z.enum(STEER_OUTCOMES),
    note: steerNoteSchema.nullable(),
    runId: id.nullable(),
    queued: queueSchema,
    reason: z.enum(['engine', 'ending']).nullable(),
  }),
} as const;

export type QueueChannel = keyof typeof queueRequestSchemas;
export const QUEUE_CHANNELS: readonly QueueChannel[] = Object.freeze(Object.keys(queueRequestSchemas) as QueueChannel[]);

export type QueueAddResponse = z.output<(typeof queueResponseSchemas)['thread.queue.add']>;
export type QueueListResponse = z.output<(typeof queueResponseSchemas)['thread.queue.list']>;
export type QueueRemoveResponse = z.output<(typeof queueResponseSchemas)['thread.queue.remove']>;
export type QueueSendNextResponse = z.output<(typeof queueResponseSchemas)['thread.queue.sendNext']>;
export type QueueSteerResponse = z.output<(typeof queueResponseSchemas)['thread.queue.steer']>;
