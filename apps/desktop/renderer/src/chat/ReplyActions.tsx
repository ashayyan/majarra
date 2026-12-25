import { useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { forkThread, getThread } from './api';
import type { ChatMessage } from './chatState';
import { botTurn, replyText } from './chatText';
import { forkAt } from './essentialsApi';
import { HeldKey } from '../godmode/HeldKey';
import { Sheet } from '../states/Sheet';
import { toolAct } from './tools';

export interface ReplyActionsProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
  onOpenThread?: ((threadId: string) => void) | undefined;
}

/** How many stored messages are read at a time to find a reply. */
const PAGE = 200;

/**
 * The reply as main keeps it, and the question it answered. One written while the chat is open goes by
 * its run here, so it is known by its words, the newest first.
 */
async function find(bridge: MajarraBridge, threadId: string, message: ChatMessage): Promise<{ reply: ChatMessage; question: ChatMessage | null } | null> {
  let messages: readonly ChatMessage[] = [];
  for (;;) {
    const before = messages[0]?.id;
    const r = await getThread(bridge, threadId, { limit: PAGE, ...(before !== undefined && { before }) });
    if (!r.ok) return null;
    messages = [...r.thread.messages, ...messages];
    const known = messages.findIndex((m) => m.id === message.id);
    const reply = known >= 0 ? known : messages.findLastIndex((m) => m.role === 'assistant' && replyText(m.text).trim() === replyText(message.text).trim());
    const question = reply < 0 ? undefined : messages.slice(0, reply).findLast((m) => m.role === 'user' && !m.steering);
    if (reply >= 0 && (question || !r.thread.hasMore)) return { reply: messages[reply] as ChatMessage, question: question ?? null };
    if (!r.thread.hasMore || r.thread.messages.length === 0) return null;
  }
}

/** What it did outside the chat is not undone by a new try. */
const leftTraces = (message: ChatMessage): boolean =>
  (message.tools ?? []).some((tool) => {
    const act = toolAct(tool.name);
    return act === 'editing' || act === 'running';
  });

/** On a reply, after Copy: ask for it once more, or go on from here in a new chat. */
export function ReplyActions({ bridge, threadId, message, onOpenThread }: ReplyActionsProps) {
  const t = useT();
  const [asking, setAsking] = useState<'changed' | 'secret' | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  if (!onOpenThread) return null;

  const run = async (make: () => Promise<{ threadId: string } | MessageKey | 'held'>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const made = await make();
    setBusy(false);
    if (typeof made !== 'string') onOpenThread(made.threadId);
    else if (made === 'held') setAsking('secret');
    else setProblem(made);
  };
  const retry = (secretOk: boolean) =>
    run(async () => {
      const at = await find(bridge, threadId, message);
      if (!at) return 'chatForkFailed';
      if (!at.question || at.question.fromBot || botTurn(at.question.text) !== null) return 'chatRetryNone';
      const r = await forkThread(bridge, threadId, at.question.id, at.question.text, secretOk);
      return r.ok ? { threadId: r.threadId } : r.code === 'SECRET_IN_TEXT' ? 'held' : 'chatForkFailed';
    });
  const fork = () =>
    run(async () => {
      const at = await find(bridge, threadId, message);
      const r = at && (await forkAt(bridge, threadId, at.reply.id));
      return r?.ok ? { threadId: r.data } : 'chatForkFailed';
    });

  return (
    <>
      <button type="button" className="btn btn-icon btn-small" aria-label={t('chatRetry')} title={t('chatRetryHint')} aria-disabled={busy} onClick={() => (leftTraces(message) ? setAsking('changed') : void retry(false))}>
        <LineIcon name="refresh" size={16} />
      </button>
      <button type="button" className="btn btn-icon btn-small" aria-label={t('chatFork')} title={t('chatForkHint')} aria-disabled={busy} onClick={() => void fork()}>
        <LineIcon name="branch" size={16} />
      </button>
      {problem && (
        <span role="alert" className="chat-fork-failed">
          {t(problem)}
        </span>
      )}
      {asking && (
        <Sheet
          small
          title={t('chatRetry')}
          onClose={() => setAsking(null)}
          foot={
            asking === 'changed' && (
              <>
                <button type="button" className="btn" onClick={() => setAsking(null)}>
                  {t('chatPlanCancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-first=""
                  onClick={() => {
                    setAsking(null);
                    void retry(false);
                  }}
                >
                  {t('chatRetry')}
                </button>
              </>
            )
          }
        >
          {asking === 'changed' ? (
            <p>{t('chatRetryChanged')}</p>
          ) : (
            <HeldKey
              onSendAsIs={() => {
                setAsking(null);
                void retry(true);
              }}
            />
          )}
        </Sheet>
      )}
    </>
  );
}
