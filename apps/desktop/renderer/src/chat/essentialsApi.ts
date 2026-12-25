/** Chat essentials over the bridge: every answer is read before it is used, and nothing here throws. */
import type { MajarraBridge } from '../bridge';
import { call } from './api';
import { readPicked } from './attachments';
import type { PlanDraft } from './usePlanMode';

export type Answer<T> = { ok: true; data: T } | { ok: false; code: string };
type Fields = Record<string, unknown>;

const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown): v is string => isText(v) && v !== '';
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const orNull = (v: unknown): string | null => (isText(v) ? v : null);

/** Asks main, and reads its answer; one that is not what it should be is a failure like any other. */
async function ask<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<Answer<T>> {
  const r = await call(run);
  if (!r.ok) return { ok: false, code: r.code };
  const data = read(r.data);
  return data === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, data };
}
const done = (v: unknown): true | null => (isFields(v) ? true : null);

// --- A chat's row -------------------------------------------------------------------------------

export const renameChat = (bridge: MajarraBridge, threadId: string, title: string) =>
  ask(() => bridge.invoke('thread.rename', { threadId, title }), (d) => (isFields(d) && isText(d.title) ? d.title : null));
/** Calls a chat after the first words it was given: one made before them, for God mode's form, has only a stand-in name. */
export const nameAfter = (bridge: MajarraBridge, threadId: string, words: string) => ask(() => bridge.invoke('thread.rename', { threadId, words }), done);
export const pinChat = (bridge: MajarraBridge, threadId: string, on: boolean) => ask(() => bridge.invoke('thread.pin', { threadId, on }), done);
export const archiveChat = (bridge: MajarraBridge, threadId: string, on: boolean) => ask(() => bridge.invoke('thread.archive', { threadId, on }), done);
export const restoreChat = (bridge: MajarraBridge, threadId: string) => ask(() => bridge.invoke('thread.restore', { threadId }), done);

/** What goes with a chat, to say before it is deleted. */
export interface DeleteInfo {
  running: boolean;
  helpers: number;
  /** Its git copy, and whether something in it is not saved anywhere else. */
  copy: { unsaved: boolean } | null;
  facts: number;
  /** The routine that writes in it. */
  routine: string | null;
}
export const deleteInfo = (bridge: MajarraBridge, threadId: string) =>
  ask(
    () => bridge.invoke('thread.deleteInfo', { threadId }),
    (d): DeleteInfo | null =>
      isFields(d) && typeof d.running === 'boolean' && isCount(d.helpers) && isCount(d.facts)
        ? { running: d.running, helpers: d.helpers, facts: d.facts, copy: isFields(d.copy) ? { unsaved: d.copy.unsaved !== false } : null, routine: orNull(d.routine) }
        : null,
  );
/** The chats that went, the one asked for and its helpers', and how long they can come back. */
export const deleteChat = (bridge: MajarraBridge, threadId: string, forgetFacts: boolean) =>
  ask(
    () => bridge.invoke('thread.delete', { threadId, forgetFacts }),
    (d) => (isFields(d) && Array.isArray(d.threadIds) && d.threadIds.every(isId) && isCount(d.undoMs) ? { threadIds: d.threadIds, undoMs: d.undoMs } : null),
  );
export const exportChat = (bridge: MajarraBridge, threadId: string, format: 'md' | 'pdf', steps: boolean) =>
  ask(() => bridge.invoke('thread.export', { threadId, format, steps }), (d) => (isFields(d) && typeof d.saved === 'boolean' ? { saved: d.saved } : null));

// --- Search -------------------------------------------------------------------------------------

export interface ChatHit {
  threadId: string;
  title: string;
  /** Null when only the title matched. */
  messageId: string | null;
  role: 'user' | 'assistant' | null;
  snippet: string;
  at: string;
  archived: boolean;
}
function readHit(v: unknown): ChatHit | null {
  if (!isFields(v) || !isId(v.threadId) || !isText(v.title) || !isText(v.snippet) || !isText(v.at)) return null;
  const role = v.role === 'user' || v.role === 'assistant' ? v.role : null;
  return { threadId: v.threadId, title: v.title, messageId: orNull(v.messageId), role, snippet: v.snippet, at: v.at, archived: v.archived === true };
}
/** Every chat, the archived ones too. */
export const searchChats = (bridge: MajarraBridge, query: string, limit: number) =>
  ask(() => bridge.invoke('thread.search', { query, archived: true, limit }), (d) => {
    if (!isFields(d) || !Array.isArray(d.hits)) return null;
    const hits = d.hits.map(readHit);
    return hits.every((h) => h !== null) ? hits : null;
  });

// --- How much of the chat fits ------------------------------------------------------------------

export interface ChatContext {
  /** Null while no engine has read the chat. */
  engine: string | null;
  usedTokens: number | null;
  /** Null when the engine does not say how much fits. */
  windowTokens: number | null;
  compactedAt: string | null;
  /** How many older messages the bot has as a summary. */
  summed: number;
  compacting: boolean;
}
export const readContext = (bridge: MajarraBridge, threadId: string) =>
  ask(
    () => bridge.invoke('thread.context', { threadId }),
    (d): ChatContext | null =>
      isFields(d)
        ? {
            engine: orNull(d.engine),
            usedTokens: isCount(d.usedTokens) ? d.usedTokens : null,
            windowTokens: isCount(d.windowTokens) && d.windowTokens > 0 ? d.windowTokens : null,
            compactedAt: orNull(d.compactedAt),
            summed: isCount(d.summed) ? d.summed : 0,
            compacting: d.compacting === true,
          }
        : null,
  );
const COMPACT = ['started', 'nothing', 'busy', 'unavailable'] as const;
export type CompactStatus = (typeof COMPACT)[number];
export const compactChat = (bridge: MajarraBridge, threadId: string) =>
  ask(() => bridge.invoke('thread.compact', { threadId }), (d) => (isFields(d) ? (COMPACT.find((s) => s === d.status) ?? null) : null));

// --- Plan mode ----------------------------------------------------------------------------------

const PLAN_REFUSALS = ['ENGINE', 'ROOM', 'GOAL'] as const;
export type PlanRefusal = (typeof PLAN_REFUSALS)[number];

function readPlan(v: unknown): PlanDraft | null {
  if (!isFields(v) || !isId(v.id) || !isText(v.text) || !isText(v.createdAt)) return null;
  if (v.status !== 'draft' && v.status !== 'approved' && v.status !== 'dismissed') return null;
  return { id: v.id, text: v.text, status: v.status, createdAt: v.createdAt };
}
export const getPlan = (bridge: MajarraBridge, threadId: string) =>
  ask(() => bridge.invoke('plan.get', { threadId }), (d) => (isFields(d) && typeof d.on === 'boolean' ? { on: d.on, plan: readPlan(d.plan) } : null));
export const setPlanMode = (bridge: MajarraBridge, threadId: string, on: boolean) =>
  ask(() => bridge.invoke('plan.setMode', { threadId, on }), (d): { on: boolean; refused: PlanRefusal | null } | null =>
    isFields(d) && typeof d.on === 'boolean' ? { on: d.on, refused: PLAN_REFUSALS.find((r) => r === d.refused) ?? null } : null,
  );
export const savePlan = (bridge: MajarraBridge, threadId: string, planId: string, text: string) => ask(() => bridge.invoke('plan.save', { threadId, planId, text }), readPlan);
export const approvePlan = (bridge: MajarraBridge, threadId: string, planId: string, text: string, secretOk: boolean) =>
  ask(() => bridge.invoke('plan.approve', { threadId, planId, text, ...(secretOk && { secretOk }) }), done);
export const dismissPlan = (bridge: MajarraBridge, threadId: string, planId: string) => ask(() => bridge.invoke('plan.dismiss', { threadId, planId }), done);

// --- Side questions -----------------------------------------------------------------------------

const SIDE_REFUSALS = ['ENGINE', 'CAP', 'ROOM', 'TWO_OPEN'] as const;
export type SideRefusal = (typeof SIDE_REFUSALS)[number];
export const askSide = (bridge: MajarraBridge, threadId: string, sideId: string | null, text: string, secretOk: boolean) =>
  ask(() => bridge.invoke('side.ask', { threadId, sideId, text, ...(secretOk && { secretOk }) }), (d): { sideId: string } | { refused: SideRefusal } | null => {
    if (!isFields(d)) return null;
    if (isId(d.sideId)) return { sideId: d.sideId };
    const refused = SIDE_REFUSALS.find((r) => r === d.refused);
    return refused === undefined ? null : { refused };
  });
export const stopSide = (bridge: MajarraBridge, sideId: string) => ask(() => bridge.invoke('side.stop', { sideId }), done);
export const closeSide = (bridge: MajarraBridge, sideId: string) => ask(() => bridge.invoke('side.close', { sideId }), done);

export type SideEvent = { sideId: string; seq: number } & ({ type: 'delta'; text: string } | { type: 'done' } | { type: 'error'; code: string });
export function onSideEvent(bridge: MajarraBridge, listener: (event: SideEvent) => void): () => void {
  return (
    bridge.onSideEvent?.((v) => {
      if (!isFields(v) || !isId(v.sideId) || !isCount(v.seq)) return;
      const at = { sideId: v.sideId, seq: v.seq };
      if (v.type === 'delta' && isText(v.text)) listener({ ...at, type: 'delta', text: v.text });
      else if (v.type === 'done') listener({ ...at, type: 'done' });
      else if (v.type === 'error' && isText(v.code)) listener({ ...at, type: 'error', code: v.code });
    }) ?? (() => undefined)
  );
}

// --- What goes with a message -------------------------------------------------------------------

export const attachText = (bridge: MajarraBridge, name: string, text: string, secretOk = false) =>
  readPicked(() => bridge.invoke('attach.text', { name, text, ...(secretOk && { secretOk: true as const }) }));
export const attachChat = (bridge: MajarraBridge, threadId: string) => readPicked(() => bridge.invoke('attach.chat', { threadId }));
export const attachFile = (bridge: MajarraBridge, threadId: string, ref: string) => readPicked(() => bridge.invoke('attach.file', { threadId, ref }));
export interface FoundFile {
  ref: string;
  name: string;
}
export const findFiles = (bridge: MajarraBridge, threadId: string, query: string) =>
  ask(() => bridge.invoke('attach.find', { threadId, query }), (d) => {
    if (!isFields(d) || !Array.isArray(d.files)) return null;
    return d.files.flatMap((f: unknown): FoundFile[] => (isFields(f) && isId(f.ref) && isId(f.name) ? [{ ref: f.ref, name: f.name }] : []));
  });

// --- Saved prompts ------------------------------------------------------------------------------

export const SAVED_PROMPTS_MAX = 100;
export const PROMPT_NAME_MAX = 60;
export interface SavedPrompt {
  id: string;
  name: string;
  text: string;
}
const readPrompts = (d: unknown): SavedPrompt[] | null => {
  if (!isFields(d) || !Array.isArray(d.prompts)) return null;
  return d.prompts.flatMap((p: unknown): SavedPrompt[] => (isFields(p) && isId(p.id) && isText(p.name) && isText(p.text) ? [{ id: p.id, name: p.name, text: p.text }] : []));
};
export const listPrompts = (bridge: MajarraBridge) => ask(() => bridge.invoke('prompt.list', {}), readPrompts);
export const savePrompt = (bridge: MajarraBridge, prompt: { id?: string; name: string; text: string }) => ask(() => bridge.invoke('prompt.save', prompt), readPrompts);
export const removePrompt = (bridge: MajarraBridge, id: string) => ask(() => bridge.invoke('prompt.remove', { id }), readPrompts);

// --- A chat made from another -------------------------------------------------------------------

/** A new chat with the words up to and including this message. Nothing is sent in it. */
export const forkAt = (bridge: MajarraBridge, threadId: string, messageId: string) =>
  ask(() => bridge.invoke('thread.fork', { threadId, messageId }), (d) => (isFields(d) && isFields(d.thread) && isId(d.thread.id) ? d.thread.id : null));

// --- What main tells the window ------------------------------------------------------------------

export type ChatChange = { threadId: string; what: 'list' | 'plan' | 'context' };
export function onChatChange(bridge: MajarraBridge, listener: (change: ChatChange) => void): () => void {
  return (
    bridge.onThreadChanged?.((v) => {
      if (isFields(v) && isId(v.threadId) && (v.what === 'list' || v.what === 'plan' || v.what === 'context')) listener({ threadId: v.threadId, what: v.what });
    }) ?? (() => undefined)
  );
}
export interface ToolOutput {
  threadId: string;
  runId: string;
  toolCallId: string;
  chunk: string;
}
export function onStepOutput(bridge: MajarraBridge, listener: (output: ToolOutput) => void): () => void {
  return (
    bridge.onToolOutput?.((v) => {
      if (isFields(v) && isId(v.threadId) && isId(v.runId) && isId(v.toolCallId) && isText(v.chunk)) listener({ threadId: v.threadId, runId: v.runId, toolCallId: v.toolCallId, chunk: v.chunk });
    }) ?? (() => undefined)
  );
}
