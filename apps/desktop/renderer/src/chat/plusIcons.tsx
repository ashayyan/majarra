import { LineIcon, type LineIconName } from '../icons/LineIcon';

/** What a "+" menu entry or an attached item is, said in the app's own icons beside its words. */
export type PlusIconName = 'file' | 'image' | 'shot' | 'folder' | 'link' | 'repo' | 'skill' | 'app' | 'picks' | 'code' | 'open' | 'search' | 'sheet' | 'team' | 'prompt' | 'side' | 'research';

const ICONS: Readonly<Record<PlusIconName, LineIconName>> = {
  file: 'file',
  image: 'image',
  shot: 'camera',
  folder: 'folder',
  link: 'link',
  repo: 'branch',
  skill: 'spark',
  app: 'apps',
  picks: 'settings',
  code: 'code',
  open: 'eye',
  search: 'search',
  sheet: 'table',
  team: 'orbit',
  prompt: 'copy',
  side: 'chat',
  research: 'globe',
};

export function PlusIcon({ name }: { name: PlusIconName }) {
  return <LineIcon name={ICONS[name]} className="plus-icon" />;
}
