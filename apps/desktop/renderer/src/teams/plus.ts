import type { PlusContext, PlusEntry } from '../chat/PlusMenu';
import { translate } from '../i18n';

/** What teams add to the composer's plus menu. A room picks its bots itself. */
export const teamPlus = ({ roomId, pickTeam }: PlusContext): PlusEntry[] => (roomId === null ? [{ id: 'team', label: translate('teamUse'), icon: 'team', run: pickTeam }] : []);
