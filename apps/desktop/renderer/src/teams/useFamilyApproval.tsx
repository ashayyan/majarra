import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

interface FamilyApprovalInput {
  bridge: MajarraBridge | null;
  threadId: string | null;
  /** The question is answered: the cursor goes back to the message box. */
  onAnswered: () => void;
}

/** What a role or a helper of this chat asks, as the card docked to its composer; null while none asks. */
export const useFamilyApproval: (input: FamilyApprovalInput) => ReactNode = () => null;
