import { localStore } from '../shell/localStore';

/** How much of a reply's steps is on show: one line for all, or each of them. The person's choice, on this computer. */
export const stepsShown = localStore<'quiet' | 'full'>('majarra.chat.steps', (stored) => (stored === 'full' ? 'full' : 'quiet'));
