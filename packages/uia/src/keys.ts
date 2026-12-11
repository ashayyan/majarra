/**
 * A key or shortcut by name, such as `Enter` or `Ctrl+S`, as the Windows virtual-key codes to
 * press in order (modifiers first, the key last). The Windows key is never pressed: Win+R and
 * the like open other apps, outside the one the person allowed.
 */

const MODIFIERS: Readonly<Record<string, number>> = { ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12 };

const NAMED: Readonly<Record<string, number>> = {
  enter: 0x0d,
  return: 0x0d,
  tab: 0x09,
  escape: 0x1b,
  esc: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  del: 0x2e,
  insert: 0x2d,
  ins: 0x2d,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pgup: 0x21,
  pagedown: 0x22,
  pgdn: 0x22,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
};

function keyCode(name: string): number | undefined {
  if (/^[a-z]$/.test(name)) return name.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(name)) return name.charCodeAt(0);
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(name);
  if (f?.[1] !== undefined) return 0x70 + Number(f[1]) - 1;
  return NAMED[name];
}

/** The codes to press for a key name, or null when it is not one Majarra presses. */
export function parseKey(key: string): number[] | null {
  const parts = key.toLowerCase().split('+');
  if (parts.length === 0 || parts.length > 4 || parts.some((p) => p.length === 0)) return null;
  const last = parts.at(-1);
  if (last === undefined) return null;
  const code = keyCode(last);
  if (code === undefined) return null;
  const mods: number[] = [];
  for (const part of parts.slice(0, -1)) {
    const mod = MODIFIERS[part];
    if (mod === undefined) return null;
    if (!mods.includes(mod)) mods.push(mod);
  }
  return [...mods, code];
}
