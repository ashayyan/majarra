import type { LineIconName } from '../icons/LineIcon';
import type { MessageKey } from '../i18n';

/**
 * The places at the foot of the sidebar, in order. To add one, add its line here and give the shell
 * what opens it: a place with nothing to open it is not shown.
 */
export interface SidePlace {
  id: string;
  name: MessageKey;
  icon: LineIconName;
}

export const SIDE_PLACES = [
  { id: 'routines', name: 'routinesNav', icon: 'time' },
  { id: 'boards', name: 'boardTitle', icon: 'board' },
  { id: 'library', name: 'libraryTitle', icon: 'library' },
  { id: 'connections', name: 'connTitle', icon: 'apps' },
  { id: 'more', name: 'sideMore', icon: 'more' },
  { id: 'settings', name: 'settingsTitle', icon: 'settings' },
] as const satisfies readonly SidePlace[];

/** Under this height the window has no room for every place and three recent chats, so these stand first under More. */
export const SIDE_SHORT = 900;
export const FOLDS: readonly string[] = ['routines', 'boards', 'library', 'connections'];

/** What More holds. */
export const MORE_PLACES = [
  { id: 'memory', name: 'sideMemory', icon: 'memory' },
  { id: 'skills', name: 'chatSkills', icon: 'spark' },
  { id: 'team', name: 'teamTitle', icon: 'orbit' },
  { id: 'logbook', name: 'sideLogbook', icon: 'logbook' },
  { id: 'trophies', name: 'trophiesTitle', icon: 'trophy' },
] as const satisfies readonly SidePlace[];

export type SidePlaceId = Exclude<(typeof SIDE_PLACES)[number]['id'], 'more'> | (typeof MORE_PLACES)[number]['id'];

/** What each place opens; left out, the place is not there. */
export type SideActions = Partial<Record<SidePlaceId, () => void>>;
