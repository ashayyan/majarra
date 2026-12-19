import { createContext, useContext } from 'react';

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
}

export const MessageToolsContext = createContext<MessageTools>({});

export const useMessageTools = (): MessageTools => useContext(MessageToolsContext);
