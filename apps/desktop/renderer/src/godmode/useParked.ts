import type { MajarraBridge, ThreadSummary } from '../bridge';
import type { NeedsYou } from '../shell/needsYou';

const NONE: readonly NeedsYou[] = [];

/** The chats with a parked step, one row each, for "Needs you". */
export const useParked: (bridge: MajarraBridge | null, threads: readonly ThreadSummary[]) => readonly NeedsYou[] = () => NONE;
