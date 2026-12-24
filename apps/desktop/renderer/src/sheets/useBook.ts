import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { editSheet, readFilesChanged, resolveSheet, saveSheet, undoSheet, type SheetBook, type SheetChanged, type SheetOp } from './api';

/** What a bot did last in the book, until the person has seen to it. */
export interface BotEdit {
  by: string;
  /** Its changes, the newest last. */
  batches: readonly string[];
  touched: number;
}
export type Resolve = Parameters<typeof resolveSheet>[2];

export interface OpenBook {
  book: SheetBook;
  botEdit: BotEdit | null;
  forgetBotEdit: () => void;
  saving: boolean;
  /** Made on the cells as they are shown: main refuses it when lines moved after that. */
  edit: (ops: SheetOp[]) => Promise<SheetChanged>;
  undo: (what?: { redo?: true; botBatch?: string }) => Promise<SheetChanged>;
  save: (as?: boolean) => Promise<SheetChanged>;
  resolve: (action: Resolve, cells?: { sheet: string; at: string }[]) => Promise<SheetChanged>;
}

/**
 * An open spreadsheet. Changes go to main one after another, each on top of the answer before it, and
 * what a bot or another program changes comes in on its own.
 */
export function useBook(bridge: MajarraBridge, opened: SheetBook): OpenBook {
  const [book, setBook] = useState(opened);
  const [botEdit, setBotEdit] = useState<BotEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const { token } = opened;
  const rev = useRef(opened.rev);
  const turn = useRef<Promise<unknown>>(Promise.resolve());

  const take = useCallback((next: SheetBook) => {
    if (next.rev < rev.current) return;
    rev.current = next.rev;
    setBook(next);
  }, []);

  useEffect(
    () =>
      bridge.onFilesChanged?.((payload) => {
        const told = readFilesChanged(payload);
        if (told?.kind !== 'book' || told.book.token !== token) return;
        take(told.book);
        const { by, batch, touched } = told;
        // One bot at work is one line, with all it did.
        if (by !== null && touched > 0) {
          const made = batch === null ? [] : [batch];
          setBotEdit((was) => (was?.by === by ? { by, batches: [...was.batches, ...made], touched: was.touched + touched } : { by, batches: made, touched }));
        }
      }),
    [bridge, token, take],
  );

  const inTurn = useCallback(
    (work: () => Promise<SheetChanged>): Promise<SheetChanged> => {
      const done = turn.current.then(work).then((answer) => {
        if (answer.ok) take(answer.book);
        return answer;
      });
      turn.current = done;
      return done;
    },
    [take],
  );

  const { rev: base } = book;
  const edit = useCallback((ops: SheetOp[]) => inTurn(() => editSheet(bridge, token, base, ops)), [bridge, token, base, inTurn]);
  const undo = useCallback((what: { redo?: true; botBatch?: string } = {}) => inTurn(() => undoSheet(bridge, token, what)), [bridge, token, inTurn]);
  const resolve = useCallback((action: Resolve, cells?: { sheet: string; at: string }[]) => inTurn(() => resolveSheet(bridge, token, action, cells)), [bridge, token, inTurn]);
  const save = useCallback(
    async (as = false) => {
      setSaving(true);
      const answer = await inTurn(() => saveSheet(bridge, token, as));
      setSaving(false);
      return answer;
    },
    [bridge, token, inTurn],
  );
  const forgetBotEdit = useCallback(() => setBotEdit(null), []);
  return { book, botEdit, forgetBotEdit, saving, edit, undo, save, resolve };
}
