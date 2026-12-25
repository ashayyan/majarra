import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { pluralKey } from '../i18n/plural';
import { LineIcon } from '../icons/LineIcon';
import { useMinute } from '../shell/useMinute';
import { EmptyNote, LoadError } from '../states/Blocks';
import { ViewHead } from '../states/ViewHead';
import { ageWords } from './age';
import { boardDone, boardStep, getBoard, listBoards, onBoardChanged, type BoardList as Listed, type BoardListed, type BoardTile } from './api';
import { BoardNotice } from './BoardNotice';
import { GRID_COLUMNS } from './grid';
import { PROBLEM_KEYS } from './problems';
import { TILE_NAME_MAX } from './types';
import type { Notice } from './useDesk';

interface BoardListProps {
  bridge: MajarraBridge;
  onBack: () => void;
  onOpen: (boardId: string, name: string) => void;
  /** Whether the form for a new board is open. */
  making: boolean;
  onMaking: (making: boolean) => void;
  notice: Notice | null;
  onNotice: (notice: Notice | null) => void;
}

/** Every board as a small picture of itself, the one used last first, and the way to a new one. */
export function BoardList({ bridge, onBack, onOpen, making, onMaking, notice, onNotice }: BoardListProps) {
  const t = useT();
  const titleId = useId();
  const now = useMinute();
  const heading = useRef<HTMLHeadingElement>(null);
  const [list, setList] = useState<Listed | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback(
    () =>
      listBoards(bridge).then((found) => {
        setFailed(found === null);
        if (found) setList(found);
      }),
    [bridge],
  );
  const onStart = useEffectEvent(() => {
    // The form for a new board takes the focus itself.
    if (!making) heading.current?.focus();
  });
  useEffect(() => onStart(), []);
  useEffect(() => {
    void read();
    return onBoardChanged(bridge, () => void read());
  }, [bridge, read]);

  const restore = async (boardId: string) => {
    onNotice(null);
    const answer = await boardDone(bridge, 'board.restore', boardId);
    if (!answer.ok) onNotice({ words: t(PROBLEM_KEYS[answer.problem]), bad: true });
    await read();
  };
  const boards = list?.boards ?? [];
  const removed = list?.removed ?? [];

  return (
    <section className="view board-list" aria-labelledby={titleId}>
      <ViewHead
        titleId={titleId}
        title={t('boardTitle')}
        intro={t('boardIntro')}
        headingRef={heading}
        onBack={onBack}
        actions={
          list && !making ? (
            <button type="button" className="btn btn-primary" onClick={() => onMaking(true)}>
              <LineIcon name="plus" size={16} />
              {t('boardNew')}
            </button>
          ) : undefined
        }
      />
      {making && <NewBoard bridge={bridge} onMade={onOpen} onCancel={() => onMaking(false)} />}
      {failed && !list && <LoadError onRetry={() => void read()}>{t('boardListFailed')}</LoadError>}
      {list && boards.length === 0 && !making && <EmptyNote icon="board">{t('boardNone')}</EmptyNote>}
      {boards.length > 0 && (
        <ul className="board-cards">
          {boards.map((board) => (
            <li key={board.id}>
              <button type="button" className="board-card" onClick={() => onOpen(board.id, board.name)}>
                <BoardPicture key={board.updatedAt} bridge={bridge} board={board} />
                <span className="board-card-name" dir="auto">
                  {board.name}
                </span>
                <span className="board-card-age">
                  {fillTemplate(t(pluralKey(board.tiles, { one: 'boardCardOne', other: 'boardCard' })), { n: String(board.tiles), when: ageWords(board.updatedAt, now, t) })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {removed.length > 0 && (
        <details className="board-removed">
          <summary>
            <LineIcon name="chevron" size={16} />
            {fillTemplate(t('boardRemovedList'), { n: String(removed.length) })}
          </summary>
          <ul>
            {removed.map((board) => (
              <li key={board.id}>
                <span dir="auto">{board.name}</span>
                <button type="button" className="btn btn-small" aria-label={fillTemplate(t('boardRestoreNamed'), { name: board.name })} onClick={() => void restore(board.id)}>
                  {t('boardRestore')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <BoardNotice notice={notice} onClose={() => onNotice(null)} />
    </section>
  );
}

function NewBoard({ bridge, onMade, onCancel }: { bridge: MajarraBridge; onMade: (boardId: string, name: string) => void; onCancel: () => void }) {
  const t = useT();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => field.current?.focus(), []);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || name.trim() === '') return;
    setBusy(true);
    setProblem(null);
    const answer = await boardStep(bridge, 'board.create', { name: name.trim() });
    setBusy(false);
    if (answer.ok) return onMade(answer.board.id, answer.board.name);
    setProblem(t(answer.problem === 'full' ? 'boardTooMany' : PROBLEM_KEYS[answer.problem]));
    field.current?.focus();
  };
  return (
    <form
      className="board-new"
      onSubmit={(e) => void onSubmit(e)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <label className="field-group">
        <span className="field-label">{t('boardName')}</span>
        <input
          ref={field}
          type="text"
          className="field"
          value={name}
          maxLength={TILE_NAME_MAX}
          placeholder={t('boardNamePlaceholder')}
          dir="auto"
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {problem && (
        <p id={`${id}-problem`} className="field-error" role="alert">
          {problem}
        </p>
      )}
      <div className="board-new-does">
        <button type="submit" className="btn btn-primary" aria-disabled={busy || name.trim() === '' || undefined}>
          {t('boardCreate')}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          {t('boardCancel')}
        </button>
      </div>
    </form>
  );
}

const PICTURE_ROWS = 14;

/** The board's tiles as they stand, too small to read: only where each is and what kind it is. */
function BoardPicture({ bridge, board }: { bridge: MajarraBridge; board: BoardListed }) {
  const [tiles, setTiles] = useState<readonly BoardTile[]>([]);
  useEffect(() => {
    let live = true;
    void getBoard(bridge, board.id).then((found) => {
      if (live && found) setTiles(found.tiles);
    });
    return () => {
      live = false;
    };
  }, [bridge, board.id]);
  return (
    <svg className="board-picture" viewBox={`0 0 ${String(GRID_COLUMNS * 20)} ${String(PICTURE_ROWS * 10)}`} aria-hidden="true" focusable="false">
      {tiles
        .filter((x) => x.place.y < PICTURE_ROWS)
        .map(({ id, content, place }) => (
          <g key={id} transform={`translate(${String(place.x * 20 + 2)} ${String(place.y * 10 + 2)})`}>
            <rect width={place.w * 20 - 4} height={place.h * 10 - 4} rx={4} />
            <path d={MARKS[content.kind]} transform={`translate(${String((place.w * 20 - 4) / 2)} ${String((place.h * 10 - 4) / 2)})`} />
          </g>
        ))}
    </svg>
  );
}

/** What kind a tile is, drawn round its middle. */
const MARKS: Readonly<Record<BoardTile['content']['kind'], string>> = {
  data: 'M-12 9v-8M-4 9v-14M4 9v-10M12 9v-18',
  numbers: 'M-22 0h10M-4 0h10M14 0h10',
  diagram: 'M-18 -4h10v8h-10zM8 -4h10v8h-10zM-8 0h16',
  note: 'M-14 -5h28M-14 0h22M-14 5h26',
  page: 'M-3 -5l8 5l-8 5z',
  sheet: 'M-14 -6h28v12h-28zM-14 0h28M-4 -6v12',
};
