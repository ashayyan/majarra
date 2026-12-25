import { z } from 'zod';
import type { attachmentResponseSchemas } from './attachments.js';
import { secretOk } from './paste.js';
import { QUEUE_TEXT_MAX, type queueResponseSchemas } from './queue.js';
import type { ThreadMessage, ThreadSummary } from './thread.js';

export const CHAT_TITLE_MAX = 200;
/** 32,000 characters fit in a message; "Do this plan:" goes before the plan. */
export const PLAN_TEXT_MAX = 31_000;
export const SIDE_TEXT_MAX = 8_000;
export const CHAT_UNDO_MS = 30_000;
export const SAVED_PROMPTS_MAX = 100;
export const PASTE_TEXT_MAX = 1_000_000;

const threadId = z.uuid();
const id = z.uuid();
const said = (max: number) => z.string().max(max).refine((t) => t.trim().length > 0, { message: 'Message is empty' });

export const chatHitSchema = z.strictObject({
  threadId, title: z.string().max(CHAT_TITLE_MAX), messageId: id.nullable(), role: z.enum(['user', 'assistant']).nullable(),
  snippet: z.string().max(400), at: z.iso.datetime(), archived: z.boolean(),
});
export type ChatHit = z.output<typeof chatHitSchema>;
export const contextViewSchema = z.strictObject({
  engine: z.string().max(64).nullable(), usedTokens: z.number().int().min(0).nullable(), windowTokens: z.number().int().min(1).nullable(),
  compactedAt: z.iso.datetime().nullable(),
  /** How many messages the running summary covers. */
  summed: z.number().int().min(0), compacting: z.boolean(),
});
export type ContextView = z.output<typeof contextViewSchema>;
export const PLAN_STATUSES = ['draft', 'approved', 'dismissed'] as const;
export const planViewSchema = z.strictObject({ id, text: z.string().max(PLAN_TEXT_MAX), status: z.enum(PLAN_STATUSES), createdAt: z.iso.datetime() });
export type PlanView = z.output<typeof planViewSchema>;
export const savedPromptSchema = z.strictObject({ id, name: z.string().trim().min(1).max(60), text: said(QUEUE_TEXT_MAX) });
export type SavedPrompt = z.output<typeof savedPromptSchema>;

export const chatEssentialsRequestSchemas = {
  // The person's own name for it, or the words the chat starts with: main makes a name of those, with no key in it.
  'thread.rename': z
    .strictObject({ threadId, title: z.string().trim().min(1).max(CHAT_TITLE_MAX).optional(), words: said(QUEUE_TEXT_MAX).optional() })
    .refine(({ title, words }) => (title === undefined) !== (words === undefined), { message: 'A name or the words it is made of' }),
  'thread.pin': z.strictObject({ threadId, on: z.boolean() }),
  'thread.archive': z.strictObject({ threadId, on: z.boolean() }),
  'thread.deleteInfo': z.strictObject({ threadId }),
  'thread.delete': z.strictObject({ threadId, forgetFacts: z.boolean() }),
  'thread.restore': z.strictObject({ threadId }),
  'thread.search': z.strictObject({ query: z.string().trim().min(1).max(200), archived: z.boolean().optional(), limit: z.int().min(1).max(50).optional() }),
  'thread.export': z.strictObject({ threadId, format: z.enum(['md', 'pdf']), steps: z.boolean() }),
  'thread.context': z.strictObject({ threadId }),
  'thread.compact': z.strictObject({ threadId }),
  'plan.setMode': z.strictObject({ threadId, on: z.boolean() }),
  'plan.get': z.strictObject({ threadId }),
  'plan.save': z.strictObject({ threadId, planId: id, text: said(PLAN_TEXT_MAX) }),
  'plan.approve': z.strictObject({ threadId, planId: id, text: said(PLAN_TEXT_MAX), secretOk }),
  'plan.dismiss': z.strictObject({ threadId, planId: id }),
  'side.ask': z.strictObject({ threadId, sideId: id.nullable(), text: said(SIDE_TEXT_MAX), secretOk }),
  'side.stop': z.strictObject({ sideId: id }),
  'side.close': z.strictObject({ sideId: id }),
  'thread.queue.edit': z.strictObject({ threadId, id: z.string().min(1).max(100), text: said(QUEUE_TEXT_MAX), secretOk }),
  'attach.text': z.strictObject({ name: z.string().trim().min(1).max(255), text: z.string().min(1).max(PASTE_TEXT_MAX), secretOk }),
  'attach.chat': z.strictObject({ threadId }),
  'attach.find': z.strictObject({ threadId, query: z.string().max(200) }),
  'attach.file': z.strictObject({ threadId, ref: id }),
  'prompt.list': z.strictObject({}),
  'prompt.save': z.strictObject({ id: id.optional(), name: savedPromptSchema.shape.name, text: savedPromptSchema.shape.text }),
  'prompt.remove': z.strictObject({ id }),
} as const;

type Picked = z.output<(typeof attachmentResponseSchemas)['attach.pick']>;
type Prompts = { prompts: SavedPrompt[] };
export interface ChatEssentialsResponses {
  'thread.rename': ThreadSummary;
  'thread.pin': ThreadSummary;
  'thread.archive': ThreadSummary;
  /** What the confirm says: is it working, chats that go with it, its git copy, facts learned in it, the routine that writes in it. */
  'thread.deleteInfo': { running: boolean; helpers: number; copy: { unsaved: boolean } | null; facts: number; routine: string | null };
  'thread.delete': { threadIds: string[]; undoMs: number };
  'thread.restore': ThreadSummary;
  'thread.search': { hits: ChatHit[] };
  'thread.export': { saved: boolean };
  'thread.context': ContextView;
  'thread.compact': { status: 'started' | 'nothing' | 'busy' | 'unavailable' };
  'plan.setMode': { on: boolean; refused?: 'ENGINE' | 'ROOM' | 'GOAL' };
  'plan.get': { on: boolean; plan: PlanView | null };
  'plan.save': PlanView;
  'plan.approve': { message: ThreadMessage };
  'plan.dismiss': { on: false };
  'side.ask': { sideId: string } | { refused: 'ENGINE' | 'CAP' | 'ROOM' | 'TWO_OPEN' };
  'side.stop': { ok: true };
  'side.close': { ok: true };
  'thread.queue.edit': z.output<(typeof queueResponseSchemas)['thread.queue.list']>;
  'attach.text': Picked;
  'attach.chat': Picked;
  'attach.find': { files: { ref: string; name: string }[] };
  'attach.file': Picked;
  'prompt.list': Prompts;
  'prompt.save': Prompts;
  'prompt.remove': Prompts;
}
export type ChatEssentialsChannel = keyof typeof chatEssentialsRequestSchemas;

/** CHAT_NOT_ALLOWED: a room's, a role's or a helper's chat. PLAN_CONFLICT: a newer plan is there. */
export const CHAT_ERROR_CODES = Object.freeze(['CHAT_NOT_ALLOWED', 'ENGINE_NOT_CONNECTED', 'PLAN_CONFLICT', 'PLAN_MODE_ON'] as const);
export type ChatErrorCode = (typeof CHAT_ERROR_CODES)[number];

export const threadChangedPayloadSchema = z.strictObject({ threadId, what: z.enum(['list', 'plan', 'context']) });
export type ThreadChangedPayload = z.output<typeof threadChangedPayloadSchema>;
export const sideEventPayloadSchema = z.discriminatedUnion('type', [
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('delta'), text: z.string().min(1).max(64_000) }),
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('done') }),
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('error'), code: z.string().max(64) }),
]);
export type SideEventPayload = z.output<typeof sideEventPayloadSchema>;
/** toolCallId as in the run's tool_call event. Never stored. */
export const toolOutputPayloadSchema = z.strictObject({ threadId, runId: z.string().min(1).max(128), toolCallId: z.string().min(1).max(200), chunk: z.string().min(1).max(4000) });
export type ToolOutputPayload = z.output<typeof toolOutputPayloadSchema>;
type Parsed<T> = { ok: true; payload: T } | { ok: false; issues: { path: string; code: string }[] };
const read = <T>(schema: z.ZodType<T>, payload: unknown): Parsed<T> => {
  const r = schema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: String(i.code) })) };
};
export const parseThreadChangedPayload = (p: unknown): Parsed<ThreadChangedPayload> => read(threadChangedPayloadSchema, p);
export const parseSideEventPayload = (p: unknown): Parsed<SideEventPayload> => read(sideEventPayloadSchema, p);
export const parseToolOutputPayload = (p: unknown): Parsed<ToolOutputPayload> => read(toolOutputPayloadSchema, p);
