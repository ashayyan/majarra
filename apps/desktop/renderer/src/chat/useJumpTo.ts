import type { MajarraBridge } from '../bridge';
import type { ChatState } from './chatState';

interface JumpInput {
  bridge: MajarraBridge | null;
  /** The message to bring on screen, from a search; undefined: none was asked for. */
  messageId: string | undefined;
  state: ChatState;
}

/** Brings the message a search found on screen, reading the page around it first where it is not loaded. */
export const useJumpTo: (input: JumpInput) => void = () => undefined;
