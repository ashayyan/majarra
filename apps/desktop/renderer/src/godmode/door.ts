import { createContext } from 'react';

/** Opens God mode's form for the chat on screen, or its report where it is on already; null where there is none to open. Turning it on still takes the phrase. */
export type GodDoor = () => void;
export const GodDoorContext = createContext<GodDoor | null>(null);

/** The chat on screen, not sent yet, made for the form with all that was picked for it. */
export interface MadeChat {
  readonly threadId: string;
  /** God mode is on: the chat on screen becomes this one, with its words and files where they are. */
  readonly keep: () => void;
  /** It stayed off, and the chat goes again: the one on screen is as it was. */
  readonly drop: () => void;
}
/** Null: it could not be made. 'told': the chat on screen already says what is wrong. */
export type ChatMaker = (title: string) => Promise<MadeChat | 'told' | null>;
