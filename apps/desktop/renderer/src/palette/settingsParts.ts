import type { MessageKey } from '../i18n';
import type { SettingsGroup } from '../settings/SettingsScreen';

/** What stands in each group of Settings, by its own title, so a person who types a part's name lands on it. */
export const SETTINGS_PARTS: Readonly<Record<SettingsGroup, readonly { title: MessageKey; alt?: MessageKey }[]>> = {
  general: [{ title: 'settingsLook' }, { title: 'stepsTitle' }, { title: 'chatArchivedTitle' }, { title: 'backgroundTitle' }, { title: 'updatesTitle' }],
  notify: [{ title: 'notifyTitle' }, { title: 'briefTitle' }],
  ask: [{ title: 'askBarSettingsTitle' }, { title: 'voiceTitle' }, { title: 'modelReadTitle' }],
  bots: [{ title: 'yesRulesTitle', alt: 'chatModeFull' }, { title: 'godNeverTitle' }, { title: 'savedKeysTitle' }, { title: 'botToBotTitle' }, { title: 'botSessTitle' }, { title: 'godPastTitle' }],
  learn: [{ title: 'learnTitle' }],
  accounts: [{ title: 'accTitle' }, { title: 'accRulesTitle' }, { title: 'modelResearchTitle' }, { title: 'modelPicturesTitle' }, { title: 'modelApiTitle' }],
  reach: [{ title: 'phoneTitle' }, { title: 'slackTitle' }, { title: 'telegramTitle' }],
  machines: [{ title: 'machineTitle' }, { title: 'ownServerTitle' }],
};
