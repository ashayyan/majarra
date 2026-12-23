import { chatEssentialsRequestSchemas, type ChatEssentialsChannel } from '@majarra/shared';
import type { IpcHandlers } from './ipc-router.js';

/** Chat essentials for the window: the chat list, plans, side questions, attachments and saved prompts. */
export function chatHandlers(notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, ChatEssentialsChannel> {
  return Object.fromEntries(Object.keys(chatEssentialsRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, ChatEssentialsChannel>;
}
