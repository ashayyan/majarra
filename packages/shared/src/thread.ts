import type { EngineDetectResult } from './engine.js';
import type { LocaleResponse } from './settings.js';

/** Response shapes for the thread.* IPC channels. Timestamps are ISO 8601 UTC. */
export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface ThreadMessage {
  id: string;
  threadId: string;
  role: MessageRole;
  text: string;
  createdAt: string;
}

export interface ThreadDetail extends ThreadSummary {
  messages: ThreadMessage[];
}


export interface AppPingResponse {
  pong: true;
  nonce: string | null;
  version: string;
}

/** What approval.decide recorded. */
export interface ApprovalDecideResponse {
  approvalId: string;
  decision: 'approved' | 'denied';
}

/** What each channel's handler resolves to, so main and renderer agree on response shapes. */
export interface IpcResponses {
  'app.ping': AppPingResponse;
  'engine.detect': EngineDetectResult;
  'thread.list': ThreadSummary[];
  'thread.create': ThreadSummary;
  'thread.get': ThreadDetail | null;
  'thread.send': ThreadMessage;
  'approval.decide': ApprovalDecideResponse;
  'settings.getLocale': LocaleResponse;
  'settings.setLocale': LocaleResponse;
}
