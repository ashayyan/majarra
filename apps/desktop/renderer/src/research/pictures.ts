import type { MajarraBridge } from '../bridge';
import { getToolDetail } from '../chat/api';
import type { ToolEntry } from '../chat/chatState';
import { libraryPage, type LibraryItem } from '../library/api';

const PICTURE_TOOL = /(?:^|__)pictures__(generate|edit)$/;
const ENDING = /\.(?:png|jpe?g|webp|gif)$/i;
/** How long after its reply a picture may still reach the library. */
const LATE_MS = 120_000;
/** Pages of the library looked through for a picture, the newest first. */
const PAGES_MAX = 4;

/** A picture a reply asked for: the words, the name its file starts with, and the folder it goes in. */
export interface PictureStep {
  words: string;
  base: string;
  folder: string;
}
export interface MadePicture extends PictureStep {
  item: LibraryItem;
}

/** The steps of a reply that made a picture and were not stopped or refused. */
export const pictureSteps = (tools: readonly ToolEntry[] | undefined): ToolEntry[] => (tools ?? []).filter((tool) => PICTURE_TOOL.test(tool.name) && tool.state === 'done' && tool.denied !== true);

/** The file name main makes of the words when the bot gives none. */
const nameFrom = (words: string): string => (words.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 6).join(' ').slice(0, 60).trim() || 'picture';

async function readStep(bridge: MajarraBridge, tool: ToolEntry): Promise<PictureStep | null> {
  let input: unknown = tool.input;
  if (tool.storedId !== undefined) {
    const stored = await getToolDetail(bridge, tool.storedId);
    try {
      input = stored.ok ? JSON.parse(stored.input) : null;
    } catch {
      return null;
    }
  }
  if (typeof input !== 'object' || input === null) return null;
  const { prompt, name, file_path: source } = input as Record<string, unknown>;
  if (typeof prompt !== 'string') return null;
  const from = typeof source === 'string' ? /^(.*[\\/])?([^\\/]*)$/.exec(source) : null;
  return { words: prompt.trim(), base: (typeof name === 'string' ? name : (from?.[2] ?? nameFrom(prompt))).replace(ENDING, ''), folder: from?.[1] ?? '' };
}

/** Main puts a number after a name that is taken. */
const isNamed = (item: LibraryItem, base: string): boolean => {
  const name = item.name.replace(ENDING, '').toLowerCase();
  const wanted = base.toLowerCase();
  return name === wanted || (name.startsWith(`${wanted} `) && /^\d+$/.test(name.slice(wanted.length + 1)));
};

/**
 * The library's item for each picture a reply made. A run does not say which file came of a step, so it is
 * found by its chat, its name and its time: of the ones with that name, the last made before the reply ended.
 */
export async function findPictures(bridge: MajarraBridge, threadId: string, tools: readonly ToolEntry[], endedAt: string | undefined): Promise<MadePicture[]> {
  const steps = (await Promise.all(tools.map((tool) => readStep(bridge, tool)))).filter((step) => step !== null);
  const until = endedAt === undefined ? Infinity : Date.parse(endedAt) + LATE_MS;
  const items: LibraryItem[] = [];
  let made: MadePicture[] = [];
  for (let page = 0; page < PAGES_MAX && made.length < steps.length; page += 1) {
    const next = await libraryPage(bridge, { kind: 'image' }, items.at(-1)?.at);
    if (!next) break;
    items.push(...next.items);
    const free = items.filter((item) => item.threadId === threadId && !(Date.parse(item.at) > until));
    // From the last step back, as the library has the newest first.
    made = steps
      .toReversed()
      .flatMap((step) => {
        const at = free.findIndex((item) => isNamed(item, step.base));
        const [item] = at < 0 ? [] : free.splice(at, 1);
        return item ? [{ ...step, item }] : [];
      })
      .toReversed();
    if (!next.more) break;
  }
  return made;
}
