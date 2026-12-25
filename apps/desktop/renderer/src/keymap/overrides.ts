import { useMemo } from 'react';
import type { MessageKey } from '../i18n';
import { localStore, useLocalStore } from '../shell/localStore';
import { APP_KEYS, appKey, digitOf, SHEET, SHORTCUTS, type AppKey, type KeyActionName, type KeyLike, type OwnKeys, type Shortcut } from './keymap';

/**
 * The person's own shortcuts. Each one stands in for the app's; Stop all keeps its own and gets a
 * second. Every key here holds Ctrl, so typing is never taken over, and none of the actions sends,
 * pays or approves.
 */

/** A key as it is kept: where it is on the keyboard, and whether Shift goes with it. */
export type KeyPlace = Pick<AppKey, 'code' | 'shift'>;

export type KeyCheck =
  | { key: KeyPlace }
  | { refused: 'taken'; by: MessageKey }
  /** What has it is not one of the app's actions: the keys that change words, the window, a waiting question. */
  | { refused: 'editing' | 'window' | 'answer' | 'other' | 'plain' };

const EDITING: ReadonlySet<string> = new Set(['KeyA', 'KeyB', 'KeyC', 'KeyI', 'KeyU', 'KeyV', 'KeyX', 'KeyY', 'KeyZ', 'Backspace', 'Delete', 'Insert']);
const WINDOW: ReadonlySet<string> = new Set(['KeyQ', 'KeyR', 'KeyW', 'KeyM', 'Digit0', 'Numpad0', 'Minus', 'Equal', 'NumpadAdd', 'NumpadSubtract', 'F4']);
const FREE = /^(?:Key[A-Z]|F(?:[1-9]|1[0-2])|Tab|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|Digit[1-9]|Numpad[1-9])$/;
const MODIFIER = /^(?:Control|Shift|Alt|Meta|OS)(?:Left|Right)?$|^CapsLock$/;

const same = (a: KeyPlace, b: KeyPlace) => a.code === b.code && a.shift === b.shift;
export const actionLabel = (name: KeyActionName): MessageKey => SHEET.flatMap((g) => g.rows).find((r) => r.id === name)?.label ?? 'keyShortcuts';

/** Who holds a key now, besides `name` itself. */
function takenBy(key: KeyPlace, name: KeyActionName, own: OwnKeys): MessageKey | null {
  if (!key.shift && digitOf(key.code) !== null) return 'keyThreadJump';
  if (same(key, SHORTCUTS.stopAll)) return 'stopAll';
  const holder = APP_KEYS.find((other) => other !== name && same(key, own[other] ?? SHORTCUTS[other]));
  return holder === undefined ? null : actionLabel(holder);
}

function check(key: KeyPlace, name: KeyActionName, own: OwnKeys): KeyCheck {
  if (key.code === 'Enter' || key.code === 'NumpadEnter') return { refused: 'answer' };
  if (EDITING.has(key.code)) return { refused: 'editing' };
  if (WINDOW.has(key.code) || (key.shift && (key.code === 'KeyJ' || key.code === 'KeyT'))) return { refused: 'window' };
  if (!FREE.test(key.code)) return { refused: 'other' };
  const by = takenBy(key, name, own);
  return by === null ? { key } : { refused: 'taken', by };
}

/** Whether the keys just pressed can be `name`'s. Null while only Ctrl or Shift is down. */
export function checkKey(e: KeyLike, name: KeyActionName, own: OwnKeys): KeyCheck | null {
  if (MODIFIER.test(e.code)) return null;
  if (!e.ctrlKey || e.altKey || e.metaKey) return { refused: 'plain' };
  return check({ code: e.code, shift: e.shiftKey }, name, own);
}

const without = (own: OwnKeys, name: KeyActionName): OwnKeys => Object.fromEntries(Object.entries(own).filter(([other]) => other !== name));

const store = localStore<OwnKeys>('majarra.keys', (stored) => {
  if (typeof stored !== 'object' || stored === null) return {};
  const kept = APP_KEYS.flatMap((name) => {
    const v: unknown = (stored as Record<string, unknown>)[name];
    if (typeof v !== 'object' || v === null) return [];
    const { code, shift } = v as Record<string, unknown>;
    return typeof code === 'string' && typeof shift === 'boolean' ? [{ name, key: appKey(code, shift) }] : [];
  });
  // Two that changed places are both right, so they are judged against each other's new keys.
  let own: OwnKeys = Object.fromEntries(kept.map(({ name, key }) => [name, key]));
  for (const { name, key } of kept) if (!('key' in check(key, name, own))) own = without(own, name);
  return own;
});

export const readOverrides = (): OwnKeys => store.get();

/** Null: the app's own keys again, unless another action has them now. */
export function saveOverride(name: KeyActionName, key: KeyPlace | null): MessageKey | null {
  const now = store.get();
  if (key === null && name !== 'stopAll') {
    const by = takenBy(SHORTCUTS[name], name, now);
    if (by !== null) return by;
  }
  const changed = key !== null && (name === 'stopAll' || !same(key, SHORTCUTS[name]));
  store.set(changed ? { ...now, [name]: appKey(key.code, key.shift) } : without(now, name));
  return null;
}
export const clearOverrides = (): void => store.set({});

const withOwn = (own: OwnKeys): Readonly<Record<keyof typeof SHORTCUTS, Shortcut>> => ({ ...SHORTCUTS, ...own, stopAll: SHORTCUTS.stopAll });
/** Every shortcut as it is now, to show. Stop all is shown with the keys that always work. */
export const shortcutsNow = () => withOwn(store.get());
export function useShortcuts() {
  const own = useLocalStore(store);
  return useMemo(() => ({ own, now: withOwn(own) }), [own]);
}
