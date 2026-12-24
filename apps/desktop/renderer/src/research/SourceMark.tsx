import type { ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';

export interface SourceMarkProps {
  bridge: MajarraBridge;
  threadId: string;
  /** The number a reply names a page by: its `[n]`. */
  n: number;
}

/** A page a reply names, in its text. */
export const SourceMark: (props: SourceMarkProps) => ReactNode = () => null;
