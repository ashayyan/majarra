import { createContext, useContext, type ReactNode } from 'react';
import type { KeepTiles } from '../boards/KeepButton';
import type { ChatMessage } from '../chat/chatState';

/**
 * What a reply's visuals and links may ask of the chat around them (composer, 2026-12-19). Left
 * out where there is no chat (a preview, a test): file links then read as text, and an HTML
 * visual shows its code.
 */
export interface MessageTools {
  /** Open a file a reply named in the file viewer; main judges the path. */
  openFile?: (path: string) => void;
  /** Hand a bot's HTML visual to main; answers its sandboxed frame address, or null. */
  frame?: (html: string) => Promise<string | null>;
  /** Draws a finished fenced block by its language, in lower case. A language not in it shows its code. */
  blocks?: Readonly<Record<string, (code: string) => ReactNode>>;
  /** The control that keeps a visual on a board. */
  keep?: (tiles: KeepTiles) => ReactNode;
  /** The pages a reply names with `[n]` or `[n, m]`, in place of what it wrote. */
  cite?: (numbers: readonly number[], written: string) => ReactNode;
  /** What else can be done with a reply, after Copy. */
  actions?: (message: ChatMessage) => ReactNode;
  /** What a reply came with, under its words. */
  below?: (message: ChatMessage) => ReactNode;
}

export const MessageToolsContext = createContext<MessageTools>({});

export const useMessageTools = (): MessageTools => useContext(MessageToolsContext);
