import type { ReactNode } from 'react';
import type { JobView } from '../bridge';
import { useT } from '../i18n';
import { STATE_WORD, type BotState } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { isJobActive } from '../jobs/api';
import type { PlanetColor } from '../planets/looks';
import { Planet } from '../planets/Planet';
import { botPlanetState } from '../planets/state';
import { Elapsed } from '../runpanel/RunPanel';
import type { LiveRun } from '../shell/liveRuns';
import { TitleBarSlot } from '../shell/TitleBar';
import type { ActivityView } from './activity';
import { ChatMenu, type ChatMenuItem } from './ChatMenu';
import { runPhase, type ChatState } from './chatState';

/**
 * How the chat stands: the same states, words and planets as its bot has in the sidebar.
 * `unseen` is a run in this chat that began before it was opened, so the chat itself never saw it start.
 */
export function chatStanding(state: ChatState, job: JobView | null, unseen: LiveRun | null): BotState {
  const phase = runPhase(state);
  // The chat's own run says more, and sooner, than what the sidebar knows of it.
  const live = state.run ? null : unseen;
  if (phase?.kind === 'waiting' || job?.status === 'blocked' || live?.doing === 'waiting') return 'waiting';
  if (phase || state.run || live || (job && isJobActive(job))) return 'thinking';
  if (state.budget || state.runError === 'RATE_LIMITED') return 'limit';
  return state.runError ? 'error' : 'idle';
}

interface ChatHeadProps {
  headingId: string;
  title: ReactNode;
  /** The same in plain text, read in full where the bar cuts it. */
  name: string;
  /** The chat's bot; null in a plain chat and in a room. */
  bot: { id: string; name: string; avatar: PlanetColor } | null;
  /** The room the chat is in. */
  roomName: string | null;
  standing: BotState;
  /** The run on screen, for its clock. */
  run: ActivityView | null;
  /** Opens the chat's mode and model; null where they cannot be picked. */
  picks: { label: string; open: boolean; onToggle: () => void } | null;
  menu: readonly ChatMenuItem[];
}

/** A chat's part of the title bar: whose it is, what it is called, how it stands, and its menu. */
export function ChatHead({ headingId, title, name, bot, roomName, standing, run, picks, menu }: ChatHeadProps) {
  const t = useT();
  const word = t(STATE_WORD[standing]);
  const who = bot?.name ?? roomName;
  return (
    <TitleBarSlot
      actions={
        (picks || menu.length > 0) && (
          <>
            {picks && (
              <button type="button" className="btn btn-quiet btn-small chat-head-picks" aria-expanded={picks.open} title={t('chatHeadPicksHint')} onClick={picks.onToggle}>
                {picks.label}
              </button>
            )}
            <ChatMenu items={menu} name={t('chatMore')} label={<LineIcon name="more" />} className="btn btn-icon" />
          </>
        )
      }
    >
      {bot && (
        <span className="chat-head-mark" aria-hidden="true">
          <Planet color={bot.avatar} id={bot.id} size={28} state={botPlanetState(standing)} label={word} />
        </span>
      )}
      {roomName !== null && <LineIcon name="room" className="chat-head-mark" />}
      <div className="chat-head-words">
        <h2 id={headingId} className="chat-title" title={name}>
          {title}
        </h2>
        {who && (
          <span className="chat-head-who" dir="auto" title={who}>
            {who}
          </span>
        )}
        <span className="chat-head-state" data-standing={standing} data-needs-you={standing === 'waiting' || undefined}>
          {word}
          {standing === 'thinking' && run?.live && run.startedAt !== null && <Elapsed view={run} />}
        </span>
      </div>
    </TitleBarSlot>
  );
}
