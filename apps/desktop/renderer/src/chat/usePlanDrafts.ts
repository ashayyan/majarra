import type { MajarraBridge, ThreadSummary } from '../bridge';
import type { NeedsYou } from '../shell/needsYou';

const NONE: readonly NeedsYou[] = [];

/** The chats whose plan draft waits for the person, one row each, for "Needs you". */
export const usePlanDrafts: (bridge: MajarraBridge | null, threads: readonly ThreadSummary[]) => readonly NeedsYou[] = () => NONE;
