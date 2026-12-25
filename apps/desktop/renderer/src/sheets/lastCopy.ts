import type { SheetCell } from './api';

/** What was copied last, so that a formula goes along and not only its answer. */
export interface CopiedCells {
  /** The words that went on the clipboard. */
  text: string;
  plain: boolean;
  left: number;
  rows: { n: number; cells: (SheetCell | null)[] }[];
}

let last: CopiedCells | null = null;
let sure = false;

export function keepCopy(copy: CopiedCells): void {
  last = copy;
  sure = true;
}
/** The cells these words were copied from, when they are ours. */
export const copyOf = (text: string): CopiedCells | null => (last?.text === text.replace(/\r\n/g, '\n') ? last : null);
/** What is on the clipboard, while nothing else can have been put there. Only a paste may read the clipboard itself. */
export const sureCopy = (): CopiedCells | null => (sure ? last : null);
export function doubtCopy(): void {
  sure = false;
}

const outside = (e: Event) => {
  if (!(e.target instanceof Element && e.target.closest('.sv, .sg-float'))) doubtCopy();
};

/** Watches for whatever may put something else on the clipboard: another window, another copy, or work anywhere but in a sheet. */
export function watchCopies(): () => void {
  window.addEventListener('blur', doubtCopy);
  const copies = ['copy', 'cut'] as const;
  const works = ['pointerdown', 'focusin'] as const;
  for (const kind of copies) document.addEventListener(kind, doubtCopy, true);
  for (const kind of works) document.addEventListener(kind, outside, true);
  return () => {
    window.removeEventListener('blur', doubtCopy);
    for (const kind of copies) document.removeEventListener(kind, doubtCopy, true);
    for (const kind of works) document.removeEventListener(kind, outside, true);
  };
}
