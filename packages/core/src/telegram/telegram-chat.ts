import { telegramAnswerText, type TelegramChat, type TelegramWords } from './telegram-bridge.js';

/**
 * Where a Telegram message goes (P8-B6): a new or continued Majarra chat with no bot, one bot, or
 * a room. Each message is sent as an unattended run, so every message the bot would send or post,
 * and every payment or delete, waits on its card for the person's yes in Majarra; usage counts as
 * for any run. The answer is each run's last reply to that message, a room member's under its name.
 */

export type TelegramRouteTarget = { kind: 'chat' } | { kind: 'bot'; botId: string } | { kind: 'room'; roomId: string };

export interface TelegramChatOptions {
  readonly route: TelegramRouteTarget;
  readonly threads: {
    create(input: { title: string; botId?: string; roomId?: string }): { id: string };
    repliesAfter(threadId: string, messageId: string): { botId: string | null; text: string }[];
    dropUnused(threadId: string): boolean;
  };
  /** The orchestrator's send; throws ThreadBusyError while the chat is busy, or a cap's refusal. */
  readonly send: (input: { threadId: string; text: string; unattended: true }) => {
    readonly message: { readonly id: string };
    readonly done: Promise<unknown>;
  };
  readonly botName: (botId: string) => string | null;
  readonly words: () => TelegramWords;
  readonly title: (text: string) => string;
}

export function telegramChat(options: TelegramChatOptions): TelegramChat {
  const { route } = options;
  const room = route.kind === 'room';
  const answerFor = (threadId: string, text: string): { answer: Promise<string | null> } => {
    const started = options.send({ threadId, text, unattended: true });
    const answer = started.done.then(() => {
      const replies = options.threads.repliesAfter(threadId, started.message.id);
      if (replies.length === 0) return null;
      const named = replies.map((r) => ({ name: room && r.botId !== null ? options.botName(r.botId) : null, text: r.text }));
      return telegramAnswerText(named, options.words());
    });
    return { answer };
  };
  return {
    start(text) {
      const thread = options.threads.create({
        title: options.title(text),
        ...(route.kind === 'bot' && { botId: route.botId }),
        ...(route.kind === 'room' && { roomId: route.roomId }),
      });
      try {
        return { threadId: thread.id, ...answerFor(thread.id, text) };
      } catch (error) {
        // Refused before anything was written (busy, a cap): the empty chat is taken back.
        options.threads.dropUnused(thread.id);
        throw error;
      }
    },
    continue: (threadId, text) => answerFor(threadId, text),
  };
}
