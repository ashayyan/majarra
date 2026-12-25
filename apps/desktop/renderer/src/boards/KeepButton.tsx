import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { BridgeRequests, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { RowMenu } from '../states/RowMenu';
import { boardStep, getBoard, listBoards, type Board, type BoardListed, type BoardProblem } from './api';
import { anchorFor, Popover } from './Popover';
import { PROBLEM_KEYS } from './problems';
import { saveItems } from './saveAs';
import { TILE_NAME_MAX } from './types';
import './keep.css';

/** What one press keeps: the tiles of board.keep. */
export type KeepTiles = BridgeRequests['board.keep']['tiles'];

export interface KeepButtonProps {
  bridge: MajarraBridge;
  threadId: string | null;
  tiles: KeepTiles;
}

/** What a tile without a name of its own is called. */
const KIND_NAMES: Readonly<Record<KeepTiles[number]['content']['kind'], MessageKey>> = {
  data: 'boardKindTable',
  numbers: 'boardKindNumbers',
  diagram: 'boardKindDiagram',
  note: 'boardKindNote',
  page: 'boardKindPage',
  sheet: 'boardKindTable',
};
/** The words for what came of a copy or a save go after this long. */
const SAID_MS = 4000;

const sameTiles = (a: KeepTiles, b: KeepTiles): boolean => a.length === b.length && a.every((tile, i) => tile.content === b[i]?.content && tile.view === b[i].view);

/** On a visual in a reply: keeps it on a board, and copies or saves it as the person sees it. */
export function KeepButton({ bridge, threadId, tiles }: KeepButtonProps): ReactNode {
  const t = useT();
  const anchor = `keep${useId().replace(/\W/g, '')}`;
  const panel = useThisWorkPanel();
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<{ words: string; tiles: KeepTiles } | null>(null);
  const [said, setSaid] = useState<MessageKey | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const [first] = tiles;
  // Changed since: it can be kept again.
  const done = kept && sameTiles(kept.tiles, tiles) ? kept : null;
  useEffect(() => {
    if (done) openRef.current?.focus({ preventScroll: true });
  }, [done]);
  if (!first || !bridge.channels.includes('board.keep')) return null;
  const items = tiles.length === 1 ? saveItems(bridge, { ...first, name: first.name || t(KIND_NAMES[first.content.kind]) }, t, setSaid) : [];
  return (
    <div className="keep">
      <span className="keep-said" aria-live="polite">
        {said ? t(said) : done?.words}
      </span>
      {done ? (
        panel && (
          <button ref={openRef} type="button" className="btn btn-small" onClick={() => panel.show('board')}>
            {t('boardOpen')}
          </button>
        )
      ) : (
        <button type="button" className="btn btn-small btn-quiet" style={anchorFor(anchor)} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
          <LineIcon name="pin" size={16} />
          {t('boardKeep')}
        </button>
      )}
      <RowMenu label={t('boardSaveMenu')} items={items} />
      {open && !done && (
        <Popover anchor={anchor} label={t('boardKeepTitle')} onClose={() => setOpen(false)}>
          <KeepForm
            bridge={bridge}
            threadId={threadId}
            tiles={tiles.map((tile) => ({ ...tile, name: tile.name || t(KIND_NAMES[tile.content.kind]) }))}
            onKept={(words) => {
              setKept({ words, tiles });
              setOpen(false);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

const NEW = '';

function KeepForm({ bridge, threadId, tiles, onKept }: KeepButtonProps & { onKept: (words: string) => void }) {
  const t = useT();
  const id = useId();
  const [boards, setBoards] = useState<BoardListed[] | null>(null);
  const [boardId, setBoardId] = useState<string>(NEW);
  const [boardName, setBoardName] = useState('');
  const [name, setName] = useState(tiles[0]?.name ?? '');
  const [board, setBoard] = useState<Board | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const naming = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void listBoards(bridge).then((list) => {
      if (!live) return;
      setBoards(list?.boards ?? []);
      setBoardId(list?.boards[0]?.id ?? NEW);
      if (!list) setProblem('failed');
    });
    return () => {
      live = false;
    };
  }, [bridge]);
  useEffect(() => {
    if (boardId === NEW) return;
    let live = true;
    void getBoard(bridge, boardId).then((found) => {
      if (live) setBoard(found ?? null);
    });
    return () => {
      live = false;
    };
  }, [bridge, boardId]);
  const ready = boards !== null;
  const none = boards?.length === 0;
  // With no board to pick, its name comes first: Keep waits for it.
  useEffect(() => {
    if (ready) (none ? naming : submit).current?.focus();
  }, [ready, none]);

  const one = tiles.length === 1 ? tiles[0] : undefined;
  const listed = boards?.find((b) => b.id === boardId);
  const same = (text: string) => text.trim().toLowerCase();
  // A tile of that name and kind is brought up to date; another name adds a tile beside it.
  const over = one && listed && board?.id === listed.id ? board.tiles.find((tile) => same(tile.name) === same(name) && tile.content.kind === one.content.kind) : undefined;
  const missing = (one && name.trim() === '') || (!listed && boardName.trim() === '');

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || missing) return;
    setBusy(true);
    setProblem(null);
    const answer = await boardStep(bridge, 'board.keep', {
      board: listed ? { id: listed.id } : { name: boardName.trim() },
      threadId,
      tiles: one ? [{ ...one, name: name.trim() }] : tiles,
      ...(over && { over: over.id }),
    });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.problem);
    onKept(one ? fillTemplate(t('boardKept'), { tile: over?.name ?? name.trim(), board: answer.board.name }) : fillTemplate(t('boardKeptMany'), { n: String(tiles.length), board: answer.board.name }));
  };

  if (!boards) return <p className="field-hint">{t('boardsReading')}</p>;
  return (
    <form className="keep-form" onSubmit={(e) => void onSubmit(e)}>
      {boards.length > 0 && (
        <label className="field-group">
          <span className="field-label">{t('boardKeepTo')}</span>
          <select className="field" value={boardId} onChange={(e) => setBoardId(e.target.value)}>
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
            <option value={NEW}>{t('boardKeepNew')}</option>
          </select>
        </label>
      )}
      {!listed && (
        <label className="field-group">
          <span className="field-label">{t('boardName')}</span>
          <input ref={naming} type="text" className="field" value={boardName} maxLength={TILE_NAME_MAX} placeholder={t('boardNamePlaceholder')} dir="auto" onChange={(e) => setBoardName(e.target.value)} />
        </label>
      )}
      {one && (
        <label className="field-group">
          <span className="field-label">{t('boardTileName')}</span>
          <input type="text" className="field" value={name} maxLength={TILE_NAME_MAX} dir="auto" onChange={(e) => setName(e.target.value)} aria-describedby={over ? `${id}-over` : undefined} />
        </label>
      )}
      {over && (
        <p className="field-hint" id={`${id}-over`}>
          {t('boardKeepOverHint')}
        </p>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {t(PROBLEM_KEYS[problem])}
        </p>
      )}
      <button ref={submit} type="submit" className="btn btn-primary" aria-disabled={busy || missing || undefined}>
        {over ? fillTemplate(t('boardKeepOver'), { tile: over.name, board: listed?.name ?? '' }) : one ? t('boardKeep') : fillTemplate(t('boardKeepMany'), { n: String(tiles.length) })}
      </button>
    </form>
  );
}
