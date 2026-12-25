import { chatEssentialsRequestSchemas, type ChatEssentialsChannel } from '@majarra/shared';
import { AttachmentNotFoundError, PlanError, SavedPromptError, ThreadBusyError, ThreadNotFoundError } from '@majarra/core';
import type { ChatEssentials } from './chat-essentials.js';
import { BusyError, ChatRuleError, NotFoundError, type IpcHandlers } from './ipc-router.js';

type Handlers = Pick<IpcHandlers, ChatEssentialsChannel>;

function ipcError(error: unknown, sendError: (error: unknown) => unknown): unknown {
  if (error instanceof ThreadNotFoundError || error instanceof AttachmentNotFoundError) return new NotFoundError();
  if (error instanceof SavedPromptError && error.code === 'NOT_FOUND') return new NotFoundError();
  if (error instanceof ThreadBusyError) return new BusyError();
  if (error instanceof PlanError) return new ChatRuleError(error.code);
  return sendError(error);
}

/**
 * Chat essentials for the window: the chat list, plans, side questions, attachments and saved
 * prompts. `sendError` maps what sending a message can refuse (an approved plan is one).
 */
export function chatHandlers(
  notYet: (channel: string) => () => Promise<never>,
  { chat, sendError = (error) => error }: { readonly chat?: ChatEssentials | undefined; readonly sendError?: (error: unknown) => unknown } = {},
): Handlers {
  const answer = (channel: ChatEssentialsChannel) => {
    if (!chat) return notYet(channel);
    const own = chat[channel] as (ask: unknown) => unknown;
    return async (ask: unknown): Promise<unknown> => {
      try {
        return await own(ask);
      } catch (error) {
        throw ipcError(error, sendError);
      }
    };
  };
  const channels = Object.keys(chatEssentialsRequestSchemas) as ChatEssentialsChannel[];
  return Object.fromEntries(channels.map((c) => [c, answer(c)])) as unknown as Handlers;
}
