/**
 * Messaging gateway v1: Telegram (P8-B6). The person makes their own bot with Telegram's
 * BotFather and gives Majarra its token, which stays in the vault. Majarra long-polls Telegram's
 * getUpdates from the PC while the gateway is on, so no public address or webhook is needed.
 *
 * Only private chats the person paired (by sending the one-time code shown in Majarra) count. Any
 * other chat is never run, and gets at most one fixed "not paired" line. A paired chat's text
 * starts or continues a Majarra chat with the chosen bot or room, as an unattended run: anything
 * the bot would send, pay, delete or post waits on its card in Majarra until the person says yes
 * there. The answer goes back only to that same chat. Files and pictures are not read in v1.
 *
 * Nothing here logs message text, chat ids or the token: log entries carry an event name and, at
 * most, a short code or a count. The token sits in the request path, so no error text is logged.
 */

export type TelegramState = 'off' | 'connecting' | 'on' | 'failed';

/** Why the gateway stopped trying: no token, a token Telegram refused, or another reader of the bot. */
export type TelegramFailure = 'TELEGRAM_NO_TOKEN' | 'TELEGRAM_AUTH' | 'TELEGRAM_CONFLICT';

/** What the bridge needs from fetch; the global fetch fits. */
export type TelegramFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

export interface TelegramChat {
  /** Start a new chat with the ask; `answer` settles once every reply to it is written. */
  start(text: string): { threadId: string; answer: Promise<string | null> };
  /** Continue a chat. Throws (ThreadBusyError) when the chat is still busy, or when it is gone. */
  continue(threadId: string, text: string): { answer: Promise<string | null> };
}

export interface TelegramWords {
  readonly notPaired: string;
  readonly paired: string;
  readonly help: string;
  readonly newChat: string;
  readonly busy: string;
  readonly failed: string;
  readonly noAnswer: string;
  readonly cut: string;
  readonly fileIgnored: string;
  readonly fileNote: string;
  readonly stale: string;
}

export interface TelegramBridgeOptions {
  /** Read on every poll, so a new token applies at once. */
  readonly token: () => string | null;
  readonly isPaired: (chatId: string) => boolean;
  /** The code shown in Majarra (TelegramPairing fits). */
  readonly pairing: { attempt(text: string): 'match' | 'wrong' | 'none' };
  /** A chat just sent the right code: keep it as paired. */
  readonly onPaired: (chatId: string) => void;
  readonly chat: TelegramChat;
  /** In the app's language, read for each line sent. */
  readonly words: () => TelegramWords;
  readonly fetch: TelegramFetch;
  readonly log: (entry: { event: string; code?: string; count?: number }) => void;
  readonly onState?: (state: TelegramState) => void;
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

const TELEGRAM_API = 'https://api.telegram.org/bot';
/** A bot token from BotFather: the bot's number, a colon, then the secret part. */
export const TELEGRAM_TOKEN_PATTERN = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/;
/** A private chat id: a positive number (Telegram's are up to 52 bits). */
export const TELEGRAM_CHAT_ID_PATTERN = /^[1-9][0-9]{0,15}$/;
/** Seconds Telegram holds each getUpdates open when nothing comes. */
export const TELEGRAM_POLL_SECONDS = 25;
/** Waits between tries after a failed poll, in seconds; the last one repeats. */
export const TELEGRAM_RETRY_SECONDS: readonly number[] = Object.freeze([1, 2, 5, 10, 30, 60]);
/** A message older than this (sent while Majarra was closed) is not run. */
export const TELEGRAM_STALE_SECONDS = 600;
/** Longest ask taken from Telegram, in characters. */
export const TELEGRAM_ASK_MAX = 4000;
/** Longest answer sent back; Telegram's own limit is 4,096. */
export const TELEGRAM_ANSWER_MAX = 3500;
/** Unknown chats told "not paired" since the gateway started; past this they get nothing. */
const NOT_PAIRED_TOLD_MAX = 500;
const SEND_TIMEOUT_MS = 15_000;
const POLL_TIMEOUT_MS = (TELEGRAM_POLL_SECONDS + 15) * 1000;
const RETRY_AFTER_MAX_SECONDS = 300;

export const TELEGRAM_WORDS: Readonly<Record<'ar' | 'en', TelegramWords>> = Object.freeze({
  en: Object.freeze({
    notPaired: 'This chat is not paired.',
    paired: 'Paired. What you send here now goes to Majarra on your PC.',
    help: 'Send me a message and Majarra on your PC answers here. Send /new to start a new chat.',
    newChat: 'Your next message starts a new chat.',
    busy: 'I am still working on your last message. Send this again once I answer.',
    failed: 'I could not start on that. Open Majarra on your PC to see why.',
    noAnswer: 'I stopped without an answer. Open Majarra on your PC to see this chat.',
    cut: '\n\n(The rest is in Majarra on your PC.)',
    fileIgnored: 'I cannot read files or pictures from Telegram yet. Send your message as text.',
    fileNote: '\n\n(I did not read the file you sent: files from Telegram are not read yet.)',
    stale: 'This reached me while Majarra was closed. Send it again if you still need it.',
  }),
  ar: Object.freeze({
    notPaired: 'هذه المحادثة غير مقترنة.',
    paired: 'تم الاقتران. ما ترسله هنا يصل الآن إلى مجرة على حاسوبك.',
    help: 'أرسل لي رسالة وستجيبك مجرة هنا من حاسوبك. أرسل ‎/new‎ لبدء محادثة جديدة.',
    newChat: 'رسالتك القادمة تبدأ محادثة جديدة.',
    busy: 'ما زلت أعمل على رسالتك السابقة. أرسل هذه مرة أخرى بعد أن أجيب.',
    failed: 'لم أستطع البدء بهذا. افتح مجرة على حاسوبك لمعرفة السبب.',
    noAnswer: 'توقفت دون جواب. افتح مجرة على حاسوبك لرؤية هذه المحادثة.',
    cut: '\n\n(البقية في مجرة على حاسوبك.)',
    fileIgnored: 'لا أستطيع بعدُ قراءة الملفات أو الصور من تيليجرام. أرسل رسالتك نصًا.',
    fileNote: '\n\n(لم أقرأ الملف الذي أرسلته: ملفات تيليجرام لا تُقرأ بعد.)',
    stale: 'وصلتني هذه ومجرة مغلقة. أرسلها مرة أخرى إن كنت ما زلت تحتاجها.',
  }),
});

/** Message parts that carry a file, a picture or other content that is not text. */
const NOT_TEXT = ['photo', 'document', 'video', 'audio', 'voice', 'video_note', 'sticker', 'animation', 'contact', 'location', 'venue', 'poll'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | null => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) return null;
  const s = String(v);
  return TELEGRAM_CHAT_ID_PATTERN.test(s) ? s : null;
};

export interface TelegramMessage {
  readonly chatId: string;
  /** Unix seconds, as Telegram gives it. */
  readonly date: number;
  /** The text, or a file's caption; empty when there is none. */
  readonly text: string;
  /** A file, a picture or other content that is not text came with it. */
  readonly file: boolean;
}

/** A person's message in a private chat with the bot, read from one update; 'ignored' for anything else. */
export function readTelegramMessage(update: unknown): TelegramMessage | 'ignored' {
  if (!isRecord(update) || !isRecord(update.message)) return 'ignored';
  const m = update.message;
  if (!isRecord(m.chat) || m.chat.type !== 'private' || !isRecord(m.from)) return 'ignored';
  if (m.from.is_bot !== false) return 'ignored';
  const chatId = idOf(m.chat.id);
  // In a private chat the chat is the person: anything else is not a person writing to the bot.
  if (chatId === null || idOf(m.from.id) !== chatId) return 'ignored';
  const date = typeof m.date === 'number' && Number.isFinite(m.date) ? m.date : 0;
  const raw = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : '';
  const text = raw.trim().slice(0, TELEGRAM_ASK_MAX);
  const file = NOT_TEXT.some((key) => m[key] !== undefined);
  return { chatId, date, text, file };
}

/** The answer as sent: each reply trimmed, a room member's under their name, cut at TELEGRAM_ANSWER_MAX. */
export function telegramAnswerText(replies: readonly { name: string | null; text: string }[], words: TelegramWords): string {
  const parts = replies
    .map((r) => ({ name: r.name, text: r.text.trim() }))
    .filter((r) => r.text.length > 0)
    .map((r) => (r.name === null ? r.text : `${r.name}: ${r.text}`));
  const text = parts.join('\n\n');
  if (text.length === 0) return words.noAnswer;
  if (text.length <= TELEGRAM_ANSWER_MAX) return text;
  return text.slice(0, TELEGRAM_ANSWER_MAX).trimEnd() + words.cut;
}

/** A Telegram API answer, or null when the call itself failed (network, time-out, not JSON). */
type ApiAnswer = Record<string, unknown> | null;

export class TelegramBridge {
  readonly #o: TelegramBridgeOptions;
  readonly #setTimer: (fn: () => void, ms: number) => unknown;
  readonly #clearTimer: (handle: unknown) => void;
  readonly #now: () => number;
  #state: TelegramState = 'off';
  #failure: TelegramFailure | null = null;
  /** Bumped by start and stop: a loop or an answer from an older run does nothing. */
  #generation = 0;
  #running = false;
  #poll: AbortController | null = null;
  #wait: { handle: unknown; resolve: () => void } | null = null;
  #offset: number | null = null;
  /** Paired chat → its Majarra chat. Forgotten on stop, so a restart starts a new chat. */
  readonly #threads = new Map<string, string>();
  readonly #toldNotPaired = new Set<string>();

  constructor(options: TelegramBridgeOptions) {
    this.#o = options;
    this.#setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.#now = options.now ?? (() => Date.now());
  }

  state(): TelegramState {
    return this.#state;
  }

  failure(): TelegramFailure | null {
    return this.#failure;
  }

  /** Poll until stop(). Never throws. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#failure = null;
    this.#generation += 1;
    void this.#loop(this.#generation);
  }

  /** Abort the poll, forget chats and drop answers still to come. Never throws. */
  stop(): void {
    this.#running = false;
    this.#generation += 1;
    this.#poll?.abort();
    this.#poll = null;
    this.#endWait();
    this.#threads.clear();
    this.#toldNotPaired.clear();
    this.#setState('off');
  }

  #live(generation: number): boolean {
    return this.#running && this.#generation === generation;
  }

  #setState(state: TelegramState): void {
    if (this.#state === state) return;
    this.#state = state;
    try {
      this.#o.onState?.(state);
    } catch {
      // A listener's failure never stops the gateway.
    }
  }

  #fail(code: TelegramFailure): void {
    this.#running = false;
    this.#generation += 1;
    this.#failure = code;
    this.#setState('failed');
    this.#o.log({ event: 'telegram-failed', code });
  }

  #endWait(): void {
    const w = this.#wait;
    this.#wait = null;
    if (w) {
      this.#clearTimer(w.handle);
      w.resolve();
    }
  }

  #sleep(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      const handle = this.#setTimer(() => {
        if (this.#wait?.handle === handle) this.#wait = null;
        resolve();
      }, seconds * 1000);
      this.#wait = { handle, resolve };
    });
  }

  #token(): string | null {
    try {
      return this.#o.token();
    } catch {
      return null;
    }
  }

  async #api(token: string, method: string, body: Record<string, unknown>, timeoutMs: number, poll: AbortController): Promise<ApiAnswer> {
    const timer = this.#setTimer(() => poll.abort(), timeoutMs);
    try {
      const response = await this.#o.fetch(TELEGRAM_API + token + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        signal: poll.signal,
      });
      const data: unknown = await response.json();
      return isRecord(data) ? data : null;
    } catch {
      // The error's text can hold the request address, and with it the token: it is never kept.
      return null;
    } finally {
      this.#clearTimer(timer);
    }
  }

  async #loop(generation: number): Promise<void> {
    let attempt = 0;
    this.#setState('connecting');
    while (this.#live(generation)) {
      const token = this.#token();
      if (!token) return this.#fail('TELEGRAM_NO_TOKEN');
      if (!TELEGRAM_TOKEN_PATTERN.test(token)) return this.#fail('TELEGRAM_AUTH');
      const poll = new AbortController();
      this.#poll = poll;
      const answer = await this.#api(
        token,
        'getUpdates',
        { ...(this.#offset !== null && { offset: this.#offset }), timeout: TELEGRAM_POLL_SECONDS, allowed_updates: ['message'] },
        POLL_TIMEOUT_MS,
        poll,
      );
      if (this.#poll === poll) this.#poll = null;
      if (!this.#live(generation)) return;
      let waitSeconds: number | null = null;
      if (answer === null) {
        waitSeconds = TELEGRAM_RETRY_SECONDS[Math.min(attempt, TELEGRAM_RETRY_SECONDS.length - 1)] ?? 60;
      } else if (answer.ok !== true) {
        const code = typeof answer.error_code === 'number' ? answer.error_code : 0;
        // 404 is Telegram's answer to a token it does not know at all.
        if (code === 401 || code === 404) return this.#fail('TELEGRAM_AUTH');
        // A webhook is set on the bot, or another program reads its updates.
        if (code === 409) return this.#fail('TELEGRAM_CONFLICT');
        const after = isRecord(answer.parameters) ? answer.parameters.retry_after : undefined;
        waitSeconds =
          code === 429 && typeof after === 'number' && after > 0
            ? Math.min(after, RETRY_AFTER_MAX_SECONDS)
            : (TELEGRAM_RETRY_SECONDS[Math.min(attempt, TELEGRAM_RETRY_SECONDS.length - 1)] ?? 60);
        this.#o.log({ event: 'telegram-poll-refused', code: String(code) });
      }
      if (waitSeconds !== null) {
        attempt += 1;
        this.#setState('connecting');
        await this.#sleep(waitSeconds);
        continue;
      }
      attempt = 0;
      if (this.#state !== 'on') this.#o.log({ event: 'telegram-connected' });
      this.#setState('on');
      const updates = Array.isArray(answer?.result) ? answer.result : [];
      for (const update of updates) {
        if (!this.#live(generation)) return;
        const id = isRecord(update) && typeof update.update_id === 'number' && Number.isSafeInteger(update.update_id) ? update.update_id : null;
        // Confirmed on the next poll, handled or not, so Telegram never sends it again.
        if (id !== null) this.#offset = Math.max(this.#offset ?? 0, id + 1);
        this.#onUpdate(update, generation);
      }
    }
  }

  #onUpdate(update: unknown, generation: number): void {
    const message = readTelegramMessage(update);
    if (message === 'ignored') {
      this.#o.log({ event: 'telegram-ignored' });
      return;
    }
    const words = this.#words();
    if (!this.#paired(message.chatId)) {
      if (this.#o.pairing.attempt(message.text) === 'match') {
        try {
          this.#o.onPaired(message.chatId);
        } catch {
          this.#o.log({ event: 'telegram-pair-failed' });
          return;
        }
        this.#o.log({ event: 'telegram-paired' });
        void this.#send(message.chatId, words.paired, 'telegram-paired-told', generation);
        return;
      }
      this.#o.log({ event: 'telegram-not-paired' });
      if (this.#toldNotPaired.has(message.chatId) || this.#toldNotPaired.size >= NOT_PAIRED_TOLD_MAX) return;
      this.#toldNotPaired.add(message.chatId);
      void this.#send(message.chatId, words.notPaired, 'telegram-not-paired-told', generation, true);
      return;
    }
    if (this.#now() / 1000 - message.date > TELEGRAM_STALE_SECONDS) {
      this.#o.log({ event: 'telegram-stale' });
      void this.#send(message.chatId, words.stale, 'telegram-stale-told', generation);
      return;
    }
    if (message.text.length === 0) {
      void this.#send(message.chatId, message.file ? words.fileIgnored : words.help, 'telegram-file-ignored', generation);
      return;
    }
    const command = message.text.toLowerCase();
    if (command === '/new' || command.startsWith('/new@')) {
      this.#threads.delete(message.chatId);
      void this.#send(message.chatId, words.newChat, 'telegram-new-chat', generation);
      return;
    }
    if (command === '/start' || command.startsWith('/start ') || command.startsWith('/start@') || command === '/help') {
      void this.#send(message.chatId, words.help, 'telegram-help', generation);
      return;
    }
    this.#onAsk(message, generation);
  }

  #onAsk(message: TelegramMessage, generation: number): void {
    const known = this.#threads.get(message.chatId);
    let answer: Promise<string | null>;
    try {
      if (known !== undefined) {
        answer = this.#o.chat.continue(known, message.text).answer;
      } else {
        const started = this.#o.chat.start(message.text);
        this.#threads.set(message.chatId, started.threadId);
        answer = started.answer;
      }
    } catch (error) {
      const busy = error instanceof Error && error.name === 'ThreadBusyError';
      this.#o.log({ event: 'telegram-ask-refused', code: busy ? 'busy' : 'failed' });
      const words = this.#words();
      void this.#send(message.chatId, busy ? words.busy : words.failed, 'telegram-refusal-sent', generation);
      return;
    }
    this.#o.log({ event: 'telegram-asked' });
    void answer.then(
      (reply) => {
        const words = this.#words();
        let text = reply === null || reply.trim().length === 0 ? words.noAnswer : reply;
        if (message.file) text += words.fileNote;
        return this.#send(message.chatId, text, 'telegram-answered', generation);
      },
      () => this.#send(message.chatId, this.#words().noAnswer, 'telegram-answered', generation),
    );
  }

  #paired(chatId: string): boolean {
    try {
      return this.#o.isPaired(chatId);
    } catch {
      return false;
    }
  }

  #words(): TelegramWords {
    try {
      return this.#o.words();
    } catch {
      return TELEGRAM_WORDS.ar;
    }
  }

  /** Sends one plain-text line to a chat: a paired chat, or (only for the not-paired line) any private chat. */
  async #send(chatId: string, text: string, event: string, generation: number, unpaired = false): Promise<void> {
    if (!this.#live(generation)) return;
    if (!unpaired && !this.#paired(chatId)) return;
    const token = this.#token();
    if (!token || !TELEGRAM_TOKEN_PATTERN.test(token)) {
      this.#o.log({ event: 'telegram-send-failed', code: 'no-token' });
      return;
    }
    const body = text.length > TELEGRAM_ANSWER_MAX + 200 ? text.slice(0, TELEGRAM_ANSWER_MAX) : text;
    const answer = await this.#api(
      token,
      'sendMessage',
      // Plain text (no parse mode), and no link previews fetched for what the bot wrote.
      { chat_id: chatId, text: body, link_preview_options: { is_disabled: true } },
      SEND_TIMEOUT_MS,
      new AbortController(),
    );
    if (answer?.ok === true) this.#o.log({ event });
    else this.#o.log({ event: 'telegram-send-failed', code: answer === null ? 'network' : 'refused' });
  }
}
