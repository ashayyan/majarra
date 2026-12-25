import { createContext } from 'react';
import type { ChatMode } from '../bridge';

/**
 * Opens God mode's form for the chat on screen; null where there is none to open. It only opens the
 * form: turning it on still takes the phrase. `mode`: when a chat that is not sent yet is to ask.
 */
export type GodDoor = (mode?: ChatMode | null) => void;
export const GodDoorContext = createContext<GodDoor | null>(null);
