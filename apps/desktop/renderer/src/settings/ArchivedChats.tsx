import { useEffect, useId, useRef, useState } from 'react';
import { listThreads, type MajarraBridge, type ThreadSummary } from '../bridge';
import { archiveChat } from '../chat/essentialsApi';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { shortWhen } from '../shell/shortWhen';
import { useMinute } from '../shell/useMinute';
import { LoadError } from '../states/Blocks';
import '../chat/essentials.css';

/** From this many on there is a box to find one by its name. */
const FIND_FROM = 8;

/** Settings: the archived chats, the last one put away on top, each of which can come back. */
export function ArchivedChats({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const id = useId();
  const now = useMinute();
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [chats, setChats] = useState<readonly ThreadSummary[] | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [back, setBack] = useState<{ title: string; ok: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void listThreads(bridge, { archived: true }).then((r) => {
      if (live) setChats(r.ok ? r.threads : 'failed');
    });
    return () => {
      live = false;
    };
  }, [bridge, attempt]);

  const all = Array.isArray(chats) ? (chats as readonly ThreadSummary[]) : [];
  const words = query.trim().toLowerCase();
  const shown = all.filter((c) => c.title.toLowerCase().includes(words));
  const bring = async (chat: ThreadSummary, at: number) => {
    const r = await archiveChat(bridge, chat.id, false);
    setBack({ title: chat.title, ok: r.ok });
    if (!r.ok) return;
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    (buttons[at + 1] ?? buttons[at - 1] ?? heading.current)?.focus();
    setChats(all.filter((c) => c.id !== chat.id));
  };

  return (
    <section className="phone" aria-labelledby={`${id}-title`}>
      <div className="catalogue-head">
        <h3 ref={heading} id={`${id}-title`} className="catalogue-title" tabIndex={-1}>
          {t('chatArchivedTitle')}
        </h3>
      </div>
      <p className="field-hint">{t('chatArchivedHint')}</p>
      {chats === 'failed' && (
        <LoadError
          onRetry={() => {
            setChats(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t('chatArchivedFailed')}
        </LoadError>
      )}
      {all.length >= FIND_FROM && (
        <input type="search" className="field" aria-label={t('chatArchivedSearch')} placeholder={t('chatArchivedSearch')} value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <div role="status">
        {chats !== null && all.length === 0 && chats !== 'failed' && !back?.ok && <p className="field-hint">{t('chatArchivedEmpty')}</p>}
        {all.length > 0 && shown.length === 0 && <p className="field-hint">{fillTemplate(t('chatArchivedNone'), { query: `\u2068${query.trim()}\u2069` })}</p>}
        {back && <p className="field-hint">{fillTemplate(t(back.ok ? 'chatArchivedDone' : 'chatChangeFailed'), { name: `\u2068${back.title}\u2069` })}</p>}
      </div>
      {shown.length > 0 && (
        <ul ref={list} className="rows chat-archived" aria-labelledby={`${id}-title`}>
          {shown.map((chat, i) => (
            <li key={chat.id} className="chat-archived-row">
              <bdi className="chat-archived-name" title={chat.title}>
                {chat.title}
              </bdi>
              <time className="chat-archived-when" dateTime={chat.archivedAt}>
                {shortWhen(chat.archivedAt ?? chat.updatedAt, now)}
              </time>
              <button type="button" className="btn btn-small" aria-label={fillTemplate(t('chatArchivedBackOne'), { name: chat.title })} onClick={() => void bring(chat, i)}>
                {t('chatArchivedBack')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
