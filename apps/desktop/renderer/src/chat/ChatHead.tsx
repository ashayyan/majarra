import type { ReactNode } from 'react';
import type { JobView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { isJobActive } from '../jobs/api';
import type { PlanetColor } from '../planets/looks';
import { Planet } from '../planets/Planet';
import type { PlanetState } from '../planets/engine';
import { Elapsed } from '../runpanel/RunPanel';
import { TitleBarSlot } from '../shell/TitleBar';
import type { ActivityView } from './activity';
import { ChatMenu, type ChatMenuItem } from './ChatMenu';
import { runPhase, type ChatState } from './chatState';

/** How the chat stands, in one word: what the person would ask first. */
export type ChatStanding = 'idle' | 'working' | 'needsYou' | 'limit' | 'failed';

const STANDING_WORD: Record<ChatStanding, MessageKey> = {
  idle: 'botStateIdle',
  working: 'sideWorking',
  needsYou: 'chatStateNeedsYou',
  limit: 'chatStateLimit',
  failed: 'chatStateFailed',
};
const STANDING_PLANET: Record<ChatStanding, PlanetState> = {
  idle: 'idle',
  working: 'thinking',
  needsYou: 'waiting',
  limit: 'idle',
  failed: 'error',
};

export function chatStanding(state: ChatState, job: JobView | null): ChatStanding {
  const phase = runPhase(state);
  if (phase?.kind === 'waiting' || job?.status === 'blocked') return 'needsYou';
  if (phase || state.run || (job && isJobActive(job))) return 'working';
  if (state.budget || state.runError === 'RATE_LIMITED') return 'limit';
  return state.runError ? 'failed' : 'idle';
}

interface ChatHeadProps {
  headingId: string;
  title: ReactNode;
  /** The chat's bot; null in a plain chat and in a room. */
  bot: { id: string; name: string; avatar: PlanetColor } | null;
  /** The room the chat is in. */
  roomName: string | null;
  standing: ChatStanding;
  /** The run on screen, for its clock. */
  run: ActivityView | null;
  /** Opens the chat's mode and model; null where they cannot be picked. */
  picks: { label: string; open: boolean; onToggle: () => void } | null;
  menu: readonly ChatMenuItem[];
}

/** A chat's part of the title bar: whose it is, what it is called, how it stands, and its menu. */
export function ChatHead({ headingId, title, bot, roomName, standing, run, picks, menu }: ChatHeadProps) {
  const t = useT();
  const word = t(STANDING_WORD[standing]);
  const who = bot?.name ?? roomName;
  return (
    <TitleBarSlot>
      {bot && (
        <span className="chat-head-mark" aria-hidden="true">
          <Planet color={bot.avatar} id={bot.id} size={28} state={STANDING_PLANET[standing]} label={word} />
        </span>
      )}
      {roomName !== null && <LineIcon name="room" className="chat-head-mark" />}
      <h2 id={headingId} className="chat-title">
        {title}
      </h2>
      {who && (
        <span className="chat-head-who" dir="auto">
          {who}
        </span>
      )}
      <span className="chat-head-state" data-standing={standing} data-needs-you={standing === 'needsYou' || undefined}>
        {word}
        {standing === 'working' && run?.live && run.startedAt !== null && <Elapsed view={run} />}
      </span>
      {(picks || menu.length > 0) && (
        <div className="chat-head-actions">
          {picks && (
            <button type="button" className="btn btn-quiet btn-small chat-head-picks" aria-expanded={picks.open} title={t('chatHeadPicksHint')} onClick={picks.onToggle}>
              {picks.label}
            </button>
          )}
          <ChatMenu items={menu} name={t('chatMore')} label={<LineIcon name="more" />} className="btn btn-icon" />
        </div>
      )}
    </TitleBarSlot>
  );
}
