import { fillTemplate } from '../galaxy/model';
import type { MessageKey } from '../i18n';
import type { SheetCell, SheetLock, SheetProblem, SheetRefused, SheetSorted } from './api';
import { colName, readArea } from './cells';

type T = (key: MessageKey) => string;

const PROBLEM_KEYS: Readonly<Record<SheetProblem, MessageKey>> = {
  gone: 'sheetGone',
  outside: 'fileViewOutside',
  too_large: 'sheetTooLarge',
  not_supported: 'fileViewNotSupported',
  locked_file: 'fileViewLockedFile',
  unreadable: 'sheetUnreadable',
  canceled: 'fileViewCanceled',
  changed: 'sheetMoved',
  open_elsewhere: 'sheetOpenElsewhere',
  unwritable: 'sheetUnwritable',
  busy: 'sheetBusy',
  bad_op: 'sheetBadOp',
  sheet_locked: 'sheetLocked',
};
const LOCK_KEYS: Readonly<Record<SheetLock, MessageKey>> = {
  pivot: 'sheetLockPivot',
  comments: 'sheetLockComments',
  array_formula: 'sheetLockArray',
  table_columns: 'sheetLockTable',
  protected: 'sheetLockProtected',
  unknown_part: 'sheetLockUnknown',
};

export const lockWords = (t: T, lock: SheetLock): string => t(LOCK_KEYS[lock]);

/** Why something was refused: what main says about it, else what the problem means. */
export function problemWords(t: T, { problem, lock, detail }: Omit<SheetRefused, 'ok'>): string {
  if (lock) return lockWords(t, lock);
  return detail ?? t(PROBLEM_KEYS[problem]);
}

const ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  '#DIV/0!': 'sheetWhyDivide',
  '#REF!': 'sheetWhyRef',
  '#VALUE!': 'sheetWhyValue',
  '#NAME?': 'sheetWhyNameElsewhere',
  '#N/A': 'sheetWhyMissing',
  '#NUM!': 'sheetWhyNumber',
  '#SPILL!': 'sheetWhySpill',
  '#CALC!': 'sheetWhyEmpty',
  '#NULL!': 'sheetWhyNull',
  '#CIRC!': 'sheetWhyLoop',
};
const WORD_KEYS = { function: 'sheetWhyFunction', name: 'sheetWhyName', excel: 'sheetWhyExcel' } as const satisfies Record<NonNullable<SheetCell['x']>['kind'], MessageKey>;

/** Why a formula has no result, or null when it has one. */
export function whyWords(t: T, cell: SheetCell | null | undefined): string | null {
  if (!cell || cell.f === undefined) return null;
  if (cell.x) {
    const { word, kind, like } = cell.x;
    return [fillTemplate(t(WORD_KEYS[kind]), { word }), ...(like === undefined ? [] : [fillTemplate(t('sheetWhyLike'), { like })])].join(' ');
  }
  return cell.k === 'e' ? t(ERROR_KEYS[cell.t] ?? 'sheetWhyOther') : null;
}

/** Which rows a sort took, when the sheet holds more than them or their first row might be headings. */
export function sortedWords(t: T, sorted: readonly SheetSorted[]): string {
  return sorted
    .flatMap(({ range, beside, first }) => {
      const area = readArea(range);
      if (!area) return [];
      const { top, left, bottom, right } = area;
      const name = left === right ? colName(left) : `${colName(left)}:${colName(right)}`;
      return [fillTemplate(t(beside ? 'sheetSortedBeside' : 'sheetSorted'), { from: top.toLocaleString('en'), to: bottom.toLocaleString('en'), name }), ...(first ? [fillTemplate(t(first === 'data' ? 'sheetSortedFirst' : 'sheetSortedUnder'), { n: (first === 'data' ? top : top - 1).toLocaleString('en') })] : [])];
    })
    .join(' ');
}

/** "1 cell" or "24 cells". */
export const counted = (t: T, one: MessageKey, many: MessageKey, n: number): string => (n === 1 ? t(one) : fillTemplate(t(many), { n: n.toLocaleString('en') }));
