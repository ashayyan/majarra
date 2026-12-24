import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface PastedKeyNoticeProps {
  bridge: MajarraBridge;
  draft: string;
  setDraft: (change: (now: string) => string) => void;
  /** Main held the message back: it found a secret in it. */
  refused: boolean;
  /** Sends the same words again, with the person's yes. */
  onSendAsIs: () => void;
}

/** Said over the words in the composer when they look like a key: move it to the vault, or send it as it is. */
export const PastedKeyNotice: (props: PastedKeyNoticeProps) => ReactNode = () => null;
