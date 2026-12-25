import { useEffect, useId, useRef, useState } from 'react';
import type { BotSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { clockOf } from '../i18n/clock';
import { LineIcon } from '../icons/LineIcon';
import { formatDay } from '../documents/day';
import { PlanetDot } from '../planets/PlanetDot';
import { RowMenu, type RowMenuItem } from '../states/RowMenu';
import type { LibraryAction, LibraryItem } from './api';
import { kindOf } from './kinds';

interface LibraryRowProps {
  item: LibraryItem;
  bot: BotSummary | undefined;
  /** What the chat it was made in is called; undefined when that chat is gone. */
  chat: string | undefined;
  onOpen: () => void;
  onAct: (action: LibraryAction) => void;
  onOpenThread: (threadId: string) => void;
}

/** What it is called in the list: a file by its name, anything else by its title. */
export const nameOf = (item: LibraryItem): string => (item.source === 'file' ? item.name : item.title);

/** One thing made here: what it is, who made it and in which chat. A board that came from no chat is the person's own. Pressing it opens it; the rest is in its menu. */
export function LibraryRow({ item, bot, chat, onOpen, onAct, onOpenThread }: LibraryRowProps) {
  const t = useT();
  const id = useId();
  const [asking, setAsking] = useState<'missing' | 'trash' | null>(null);
  const answer = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking === 'trash') answer.current?.focus();
  }, [asking]);
  const name = nameOf(item);
  const kind = kindOf(item.kind);
  const file = item.source === 'file' && !item.missing;
  const { threadId } = item;
  const toChat = threadId !== null && chat !== undefined ? () => onOpenThread(threadId) : null;
  const items: RowMenuItem[] = [
    ...(toChat ? [{ id: 'chat', icon: 'chat' as const, label: t('libraryToChat'), run: toChat }] : []),
    ...(file ? [{ id: 'reveal', icon: 'folder' as const, label: t('libraryReveal'), run: () => onAct('reveal') }] : []),
    ...(file && item.words && !item.kept ? [{ id: 'keep', icon: 'check' as const, label: t('libraryKeep'), run: () => onAct('keep') }] : []),
    { id: 'forget', icon: 'close', label: t('libraryForget'), run: () => onAct('forget') },
    ...(file ? [{ id: 'trash', icon: 'trash' as const, label: t('libraryTrash'), bad: true, run: () => setAsking('trash') }] : []),
  ];
  const back = () => {
    setAsking(null);
    row.current?.focus();
  };
  return (
    <li className="library-item" data-missing={item.missing || undefined}>
      <div className="library-line">
        <button ref={row} type="button" className="row" data-library={item.id} aria-expanded={item.missing ? asking === 'missing' : undefined} aria-controls={asking ? id : undefined} onClick={item.missing ? () => setAsking(asking ? null : 'missing') : onOpen}>
          <LineIcon name={kind.icon} />
          <span className="row-text">
            <bdi>{name}</bdi>{' '}
            <small>
              <span>{t(kind.one)}</span>{' '}
              {item.botId !== null ? (
                <span className="library-by">
                  <PlanetDot color={bot?.avatar} />
                  <bdi>{bot?.name ?? t('libraryBotGone')}</bdi>
                </span>
              ) : (
                item.source === 'board' && item.threadId === null && <span>{t('boardYou')}</span>
              )}{' '}
              {item.missing ? <span className="library-missing">{t('libraryMissing')}</span> : item.words && !item.kept ? <span>{t('libraryNew')}</span> : chat !== undefined && <bdi className="library-chat">{chat}</bdi>}
            </small>
          </span>{' '}
          <time className="row-end" dateTime={item.at}>
            {clockOf(item.at)}
          </time>
        </button>
        <RowMenu label={fillTemplate(t('libraryMore'), { name })} items={items} />
      </div>
      {asking && (
        <div id={id} className="library-ask" role={asking === 'trash' ? 'alertdialog' : 'group'} aria-label={asking === 'trash' ? fillTemplate(t('libraryTrashAsk'), { name }) : t('libraryMissing')}>
          <p>
            {asking === 'trash'
              ? fillTemplate(t('libraryTrashAsk'), { name })
              : fillTemplate(t(chat === undefined ? 'libraryMadeAlone' : 'libraryMadeIn'), { name, chat: chat ?? '', bot: bot?.name ?? t('libraryNoBot'), day: formatDay(item.at) })}
          </p>
          <div className="library-answers">
            {asking === 'trash' ? (
              <button
                ref={answer}
                type="button"
                className="btn btn-bad-fill btn-small"
                onClick={() => {
                  back();
                  onAct('trash');
                }}
              >
                {t('libraryTrash')}
              </button>
            ) : (
              <button type="button" className="btn btn-small" onClick={() => onAct('forget')}>
                {t('libraryForget')}
              </button>
            )}
            {asking === 'missing' && toChat && (
              <button type="button" className="btn btn-quiet btn-small" onClick={toChat}>
                {t('libraryToChat')}
              </button>
            )}
            {asking === 'trash' && (
              <button type="button" className="btn btn-quiet btn-small" onClick={back}>
                {t('libraryNo')}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
