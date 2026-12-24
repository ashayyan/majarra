import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { PlanMode } from './usePlanMode';

export interface PlanCardProps {
  bridge: MajarraBridge;
  threadId: string;
  mode: PlanMode;
}

/** The plan draft, at the top of the Plan tab. */
export const PlanCard: (props: PlanCardProps) => ReactNode = () => null;
