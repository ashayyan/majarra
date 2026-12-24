import type { PlusContext, PlusEntry } from './PlusMenu';

/** What saved prompts add to the composer's plus menu. */
export const promptPlus: (ctx: PlusContext) => PlusEntry[] = () => [];
