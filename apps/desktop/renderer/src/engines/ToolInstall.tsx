import type { ReactNode } from 'react';
import type { BridgeRequests, MajarraBridge } from '../bridge';

export interface ToolInstallProps {
  bridge: MajarraBridge;
  engine: BridgeRequests['toolInstall.start']['id'];
  action: BridgeRequests['toolInstall.start']['action'];
  /** It finished: look for the tool again. */
  onDone: () => void;
}

/** Installs or updates a tool from here, after the person read the line it runs. */
export const ToolInstall: (props: ToolInstallProps) => ReactNode = () => null;
