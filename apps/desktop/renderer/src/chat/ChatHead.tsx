import type { ReactNode } from 'react';
import type { JobView } from '../bridge';
import { useT } from '../i18n';
import { helperWords, STATE_WORD, type BotState } from '../galaxy/model';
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
 * `asks`: something else here waits for the person, a plan to read or a step only they can do.
 */
export function chatStanding(state: ChatState, job: JobView | null, unseen: LiveRun | null, asks: boolean): BotState {
  const phase = runPhase(state);
  // The chat's own run says more, and sooner, than what the sidebar knows of it.
  const live = state.run ? null : unseen;
  if (phase?.kind === 'waiting' || job?.status === 'blocked' || live?.doing === 'waiting' || asks) return 'waiting';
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
  /** Helpers at work for the bot now: moons around its planet. */
  helpers?: number;
  menu: readonly ChatMenuItem[];
}

const menuButton = (items: readonly ChatMenuItem[], name: string) => <ChatMenu items={items} name={name} label={<LineIcon name="more" />} className="btn btn-icon" />;

/** The menu of a chat that has nothing in it yet, over Home. */
export function HomeMenu({ items }: { items: readonly ChatMenuItem[] }) {
  return <TitleBarSlot actions={menuButton(items, useT()('chatMore'))}>{null}</TitleBarSlot>;
}

/** A chat's part of the title bar: whose it is, what it is called, how it stands, and its menu. */
export function ChatHead({ headingId, title, name, bot, roomName, standing, run, helpers = 0, menu }: ChatHeadProps) {
  const t = useT();
  const word = t(STATE_WORD[standing]);
  const who = bot?.name ?? roomName;
  const moons = helperWords({ helpers }, t);
  return (
    <TitleBarSlot
      actions={
        menu.length > 0 && menuButton(menu, t('chatMore'))
      }
    >
      {bot && (
        <span className="chat-head-mark" aria-hidden="true">
          <Planet color={bot.avatar} id={bot.id} size={28} moons={helpers} state={botPlanetState(standing)} label={word} />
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
          {moons && <span className="sr-only">, {moons}</span>}
          {standing === 'thinking' && run?.live && run.startedAt !== null && <Elapsed view={run} />}
        </span>
      </div>
    </TitleBarSlot>
  );
}
