import type { MajarraBridge } from '../bridge';

/**
 * The connected apps a chat may use (composer, 2026-12-19). Every app is on for every chat until
 * the person turns it off here; main keeps the choice and leaves an app's tools out of that chat.
 */
export interface ChatToolView {
  id: string;
  name: string;
  local: boolean;
  on: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function readTools(answer: unknown): ChatToolView[] | null {
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.data) || !Array.isArray(answer.data.tools)) return null;
  return answer.data.tools.flatMap((v: unknown): ChatToolView[] =>
    isRecord(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.on === 'boolean'
      ? [{ id: v.id, name: v.name, local: v.local === true, on: v.on }]
      : [],
  );
}

/** chatTools.get: the apps and whether this chat (null: a new one) may use each; null when main could not say. */
export async function getChatTools(bridge: MajarraBridge, threadId: string | null): Promise<ChatToolView[] | null> {
  try {
    return readTools(await bridge.invoke('chatTools.get', { threadId }));
  } catch {
    return null;
  }
}

/** chatTools.set: the ids this chat turns off. */
export async function setChatTools(bridge: MajarraBridge, threadId: string, off: readonly string[]): Promise<ChatToolView[] | null> {
  try {
    return readTools(await bridge.invoke('chatTools.set', { threadId, off: [...off] }));
  } catch {
    return null;
  }
}

/** The list with one app switched, and the ids now off. */
export function toggled(tools: readonly ChatToolView[], id: string): { tools: ChatToolView[]; off: string[] } {
  const next = tools.map((tool) => (tool.id === id ? { ...tool, on: !tool.on } : tool));
  return { tools: next, off: next.filter((tool) => !tool.on).map((tool) => tool.id) };
}
