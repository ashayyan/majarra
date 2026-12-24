import type { MajarraBridge } from '../bridge';

/** The plan a bot wrote while plan mode is on, for the person to change, approve or drop. */
export interface PlanDraft {
  id: string;
  text: string;
  status: 'draft' | 'approved' | 'dismissed';
  createdAt: string;
}

export interface PlanMode {
  /** The bot plans and changes nothing. */
  on: boolean;
  plan: PlanDraft | null;
  setOn: (on: boolean) => void;
}

const OFF: PlanMode = { on: false, plan: null, setOn: () => undefined };

export const usePlanMode: (bridge: MajarraBridge | null, threadId: string | null) => PlanMode = () => OFF;
