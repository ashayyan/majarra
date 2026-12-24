import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface GodReportProps {
  bridge: MajarraBridge;
  sessionId: string;
}

/** What one God mode session did, chose, left for the person and can put back. */
export const GodReport: (props: GodReportProps) => ReactNode = () => null;
