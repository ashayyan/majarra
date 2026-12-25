/**
 * What stands at a point of an app's window, or has its focus, as UI Automation gives the window
 * (the text of a look, packages/uia). God mode reads it before a click, Enter or Space goes to an
 * app of this PC, because the call itself names only a point or a key.
 */

/** `button` can be pressed, `field` takes text, `choice` ticks or picks something. */
export type SpotKind = 'button' | 'choice' | 'field' | 'editor' | 'frame';

export interface ScreenSpot {
  /** The program in front, without `.exe`. */
  readonly exe: string;
  /** The control there; null when none can be told. */
  readonly at: { readonly kind: SpotKind; readonly label: string } | null;
  /** Names of everything in the window that can be pressed. */
  readonly buttons: readonly string[];
  /** Every word of the window, one control on a line. */
  readonly text: string;
  /** Some of the window is not in the text. */
  readonly cut: boolean;
}

export type SpotOf = { readonly x: number; readonly y: number } | 'focus';

interface Control {
  readonly depth: number;
  readonly kind: string;
  readonly name: string;
  readonly value: string;
  readonly box: readonly [number, number, number, number] | null;
  readonly focused: boolean;
}

/** The driver ends a name or a value that is too long like this. */
const CUT = /\.\.\.$/;
const LONG = 200;
const CHOICE = /^(check ?box|radio button|combo ?box|slider|spinner|tab|tab item|scroll ?bar|thumb|data item|cell|header|header item|column header|row header|مربع اختيار|زر اختيار|مربع تحرير وسرد|علامة تبويب|شريط التمرير)$/i;
const FIELD = /^(edit|text box|تحرير|مربع نص)$/i;
const EDITOR = /^(document|مستند)$/i;
const FRAME = /^(title bar|شريط العنوان)$/i;
/** They hold other controls. A point in one that is on none of them may be on something drawn there. */
const HOLDS = /^(window|pane|group|custom|dialog|list|list view|table|data grid|tree|tree view|tool ?bar|menu ?bar|menu|status bar|tab control|image|graphic|separator|item|نافذة|جزء|مجموعة|قائمة|جدول|شجرة|شريط الأدوات|صورة)$/i;

function controlOf(line: string): Control | null {
  const m = /^( *)- ([^"[]*?)(?: "([^"]*)")?(?: \[(-?\d+),(-?\d+) (\d+)x(\d+)\])?((?: value "[^"]*")?)((?: \([^"]*\))*)$/.exec(line);
  if (m === null) return null;
  const [, indent = '', kind = '', name = '', x, y, w, h, value = '', flags = ''] = m;
  return {
    depth: indent.length / 2,
    kind: kind.trim(),
    name: name.trim(),
    value: value.replace(/^ value "|"$/g, ''),
    box: x === undefined ? null : [Number(x), Number(y), Number(w), Number(h)],
    focused: flags.includes('(focused)'),
  };
}

const kindOf = ({ kind }: Control): SpotKind => {
  if (FRAME.test(kind)) return 'frame';
  if (FIELD.test(kind)) return 'field';
  if (EDITOR.test(kind)) return 'editor';
  return CHOICE.test(kind) ? 'choice' : 'button';
};

/** What a look says about one point or the focus of its window. */
export function spotIn(look: string, exe: string, of: SpotOf): ScreenSpot {
  const [title = '', ...lines] = look.split('\n');
  const controls: Control[] = [];
  let cut = false;
  for (const line of lines.filter((l) => l.trim() !== '')) {
    const control = controlOf(line);
    // The notice that more is on screen, or a line that broke off.
    if (control === null) cut = true;
    else controls.push(control);
  }
  const long = (text: string): boolean => text.length > LONG && CUT.test(text);
  if (controls.some(({ name, value }) => long(name) || long(value))) cut = true;
  const parents = (index: number): number[] => {
    const up: number[] = [];
    for (let i = index - 1, depth = controls[index]?.depth ?? 0; i >= 0 && depth > 0; i -= 1) {
      const above = controls[i];
      if (above !== undefined && above.depth < depth) {
        up.push(i);
        depth = above.depth;
      }
    }
    return up;
  };
  const chosen: number[] = [];
  controls.forEach(({ box, focused }, i) => {
    if (of === 'focus' ? focused : box !== null && of.x >= box[0] && of.y >= box[1] && of.x < box[0] + box[2] && of.y < box[1] + box[3]) chosen.push(i);
  });
  const above = new Set(chosen.flatMap(parents));
  // The innermost ones, more than one where controls lie over each other, and what they are the words of.
  const inner = chosen.filter((i) => !above.has(i));
  const holds = (i: number): boolean => HOLDS.test(controls[i]?.kind ?? '');
  const parts = [...new Set(inner.flatMap((i) => [i, ...parents(i)]))].filter((i) => !holds(i) && (inner.includes(i) || !/^(editor|frame)$/.test(controls[i] === undefined ? '' : kindOf(controls[i]))));
  const at = parts.flatMap((i) => controls[i] ?? []);
  // A page or a drawing that names nothing inside it and has no text is no place to write in.
  const blank = at.some((c) => EDITOR.test(c.kind) && c.value === '' && !/text editor|محرر/i.test(c.name));
  // A button with no name of its own is named by what stands in it.
  const inside = inner.flatMap((i) => (controls[i]?.name !== '' ? [] : controls.slice(i + 1).filter((c, n, rest) => rest.slice(0, n + 1).every((r) => r.depth > (controls[i]?.depth ?? 0)) && c.name !== '')));
  const names = [...new Set([...at, ...inner.flatMap((i) => controls[i] ?? []), ...inside].map(({ name }) => name).filter((name) => name !== ''))];
  const kinds = at.map(kindOf);
  const kind = (['button', 'choice', 'field', 'editor', 'frame'] as const).find((k) => kinds.includes(k));
  return {
    exe,
    at: kind === undefined || blank || names.some(long) ? null : { kind, label: names.join('\n') },
    buttons: controls.filter((c) => !holds(controls.indexOf(c)) && kindOf(c) === 'button' && !/^(text|نص)$/i.test(c.kind) && c.name !== '').map(({ name }) => name),
    text: [title.replace(/^Window "([^"]*)".*$/, '$1'), ...controls.flatMap(({ name, value }) => [name, value])].filter((t) => t !== '').join('\n'),
    cut,
  };
}
