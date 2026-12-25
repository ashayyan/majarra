import { useEffect, useId, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { getThread } from '../chat/api';
import type { ChatMessage } from '../chat/chatState';
import { replyText } from '../chat/chatText';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { MarkdownBlocks } from '../messages/Message';
import { keepAnswer } from './api';
import type { LiveRole, TeamLiveView } from './live';
import { runsOn } from './roleWords';
import { stepsOf } from './teamDraft';
import { useTeamLive } from './useTeamLive';
import './teams.css';

export interface CompareReplyProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

/** The answers a comparing team gave in this very reply; null for any other reply. */
function answersOf(live: TeamLiveView | undefined, { why, at }: ChatMessage): { teamRunId: string; roles: LiveRole[]; alone: boolean } | null {
  if (live?.teamRunId == null || live.style !== 'compare' || live.status === 'running') return null;
  const steps = stepsOf(live.roles);
  const roles = steps[0] ?? [];
  const began = roles.map((r) => r.startedAt ?? '').filter(Boolean).sort()[0] ?? '';
  // An older reply came from an earlier run, whose answers are in its own words.
  if (roles.length < 2 || (at !== undefined && (why?.code !== 'team' || at < began))) return null;
  return { teamRunId: live.teamRunId, roles, alone: steps.length === 1 };
}

/** Which answer was kept, by team run, for as long as the window is open. */
const kept = new Map<string, string>();

/** Under a reply that compares: the answers side by side, with "Keep this one" on each. */
export function CompareReply({ bridge, threadId, message }: CompareReplyProps): ReactNode {
  const mine = message.role === 'assistant' && (message.why === undefined ? message.at === undefined : message.why.code === 'team');
  const found = answersOf(useTeamLive(mine ? bridge : null, threadId)?.live, message);
  return found && <Answers key={found.teamRunId} bridge={bridge} threadId={threadId} {...found} />;
}

function Answers({ bridge, threadId, teamRunId, roles, alone }: { bridge: MajarraBridge; threadId: string; teamRunId: string; roles: readonly LiveRole[]; alone: boolean }) {
  const t = useT();
  const id = useId();
  const [picked, setPicked] = useState(() => kept.get(teamRunId) ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const keep = async (roleId: string) => {
    if (busy !== null || picked !== null) return;
    setBusy(roleId);
    const answer = await keepAnswer(bridge, { threadId, teamRunId, roleId });
    setBusy(null);
    setFailed(!answer.ok);
    if (!answer.ok) return;
    kept.set(teamRunId, roleId);
    setPicked(roleId);
  };
  const on = roles.find((r) => r.roleId === picked);
  return (
    <section className="team-compare" aria-labelledby={`${id}-title`} data-alone={alone || undefined}>
      <h3 id={`${id}-title`}>{t('teamCompareTitle')}</h3>
      <ul>
        {roles.map((r) => (
          <li key={r.roleId} data-kept={r.roleId === picked || undefined}>
            <header>
              <b dir="auto">{r.label}</b>
              <small>{runsOn(t, r.used)}</small>
            </header>
            <Answer bridge={bridge} role={r} />
            {r.roleId === picked ? (
              <p className="team-kept">
                <LineIcon name="check" size={16} />
                {t('teamKept')}
              </p>
            ) : (
              picked === null &&
              r.state === 'done' && (
                <button type="button" className="btn" aria-label={fillTemplate(t('teamKeepNamed'), { name: r.label })} aria-disabled={busy !== null || undefined} onClick={() => void keep(r.roleId)}>
                  {t('teamKeep')}
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      <p role="status" className="field-hint">
        {on ? fillTemplate(t('teamKeptSay'), { name: on.label, engine: runsOn(t, on.used) }) : t('teamCompareHint')}
      </p>
      {failed && (
        <p role="alert" className="field-error">
          {t('teamKeepFailed')}
        </p>
      )}
    </section>
  );
}

/** How far back in a role's chat its answer is looked for. */
const ANSWER_PAGE = 10;

/** The last words of a role, from its own chat. */
function Answer({ bridge, role }: { bridge: MajarraBridge; role: LiveRole }) {
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  const { threadId } = role;
  useEffect(() => {
    let live = true;
    void (threadId === null ? Promise.resolve(null) : getThread(bridge, threadId, { limit: ANSWER_PAGE })).then((chat) => {
      if (live) setText(replyText((chat?.ok && chat.thread.messages.findLast((m) => m.role === 'assistant')?.text) || ''));
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId]);
  if (!text) return <p className="team-says">{t(text === null ? 'teamCompareRead' : 'teamCompareNone')}</p>;
  return (
    <div className="msg team-answer" role="group" aria-label={role.label} tabIndex={0}>
      <MarkdownBlocks text={text} />
    </div>
  );
}
