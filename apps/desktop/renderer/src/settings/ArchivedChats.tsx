import { useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { archiveChat } from '../chat/essentialsApi';
import { Snippet } from '../chat/Snippet';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { useChatSearch } from '../palette/useChatSearch';
import '../chat/essentials.css';

/** Settings: the archived chats, found by a word in them, each of which can come back. */
export function ArchivedChats({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState('');
  const [back, setBack] = useState<{ threadId: string; title: string; ok: boolean } | null>(null);
  const search = useChatSearch(bridge, query, true);
  const chats = [...new Map(search.hits.filter((h) => h.archived && !(back?.ok && h.threadId === back.threadId)).map((h) => [h.threadId, h])).values()];
  const bring = async (threadId: string, title: string) => {
    const r = await archiveChat(bridge, threadId, false);
    setBack({ threadId, title, ok: r.ok });
    if (r.ok) document.getElementById(`${id}-find`)?.focus();
  };
  return (
    <section className="phone" aria-labelledby={`${id}-title`}>
      <div className="catalogue-head">
        <h3 id={`${id}-title`} className="catalogue-title">
          {t('chatArchivedTitle')}
        </h3>
      </div>
      <p className="field-hint">{t('chatArchivedHint')}</p>
      <label htmlFor={`${id}-find`} className="field-label">
        {t('chatArchivedSearch')}
      </label>
      <input id={`${id}-find`} type="search" className="field" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div role="status">
        {search.state === 'failed' && <p className="field-hint">{t('chatFoundFailed')}</p>}
        {search.state === 'looking' && chats.length === 0 && <p className="field-hint">{t('chatFoundLooking')}</p>}
        {search.state === 'ready' && chats.length === 0 && !back?.ok && <p className="field-hint">{fillTemplate(t('chatArchivedNone'), { query: `\u2068${query.trim()}\u2069` })}</p>}
        {back && <p className="field-hint">{fillTemplate(t(back.ok ? 'chatArchivedDone' : 'chatChangeFailed'), { name: `\u2068${back.title}\u2069` })}</p>}
      </div>
      {chats.length > 0 && (
        <ul className="rows chat-archived" aria-labelledby={`${id}-title`}>
          {chats.map((chat) => (
            <li key={chat.threadId} className="chat-archived-row">
              <span className="row-text">
                <bdi>{chat.title}</bdi>
                {chat.messageId !== null && (
                  <span className="chat-archived-words" dir="auto">
                    <Snippet text={chat.snippet} words={query} />
                  </span>
                )}
              </span>
              <button type="button" className="btn btn-small" aria-label={fillTemplate(t('chatArchivedBackOne'), { name: chat.title })} onClick={() => void bring(chat.threadId, chat.title)}>
                {t('chatArchivedBack')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
