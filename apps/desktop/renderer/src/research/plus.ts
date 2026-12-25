import type { PlusContext, PlusEntry } from '../chat/PlusMenu';
import { translate } from '../i18n';
import { hasResearchKey } from './api';
import { askForKey } from './keyAsk';

/** What web research adds to the composer's plus menu. */
export const researchPlus = ({ bridge, setResearch }: PlusContext): PlusEntry[] => [
  {
    id: 'research',
    icon: 'research',
    label: translate('modelResearchPlus'),
    hint: translate('modelResearchPlusHint'),
    run: () => void hasResearchKey(bridge).then((key) => (key ? setResearch(true) : askForKey(bridge))),
  },
];
