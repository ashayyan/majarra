import { useId, type ReactNode } from 'react';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { MAX_BOTS } from '../bridge';
import { Constellation, Orbit, PixelIcon, Planet, SaduBand, Suhail } from '../sprites';
import type { Token } from '../sprites/art';
import { fillTemplate, roomMembers, type BotState, type BotView, type RoomView } from '../galaxy/model';

const STATE_WORD: Record<BotState, MessageKey> = {
  idle: 'botStateIdle',
  thinking: 'botStateThinking',
  waiting: 'botStateWaiting',
  error: 'botStateError',
};

const LIST_FORMAT: Record<Locale, Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction', style: 'long' }),
  en: new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }),
};

interface GalaxyRailProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  /** The thread list, shown under the galaxy. */
  children?: ReactNode;
  /** P2-F3: the Sun opens the memory panel (what Majarra remembers about you). Without it the Sun is plain. */
  onOpenMemory?: () => void;
  /** The memory panel is open (aria-expanded on the Sun). */
  memoryOpen?: boolean;
  /** P2-F2: bots can be made and edited (the app bridge is there). Without these the rows are plain. */
  botActions?: BotActions;
  /** P2-F2: rooms can be made, edited and chatted in. Without these the rows are plain. */
  roomActions?: RoomActions;
}

export interface RoomActions {
  onAdd: () => void;
  onEdit: (roomId: string) => void;
  onChat: (roomId: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** The room whose editor is open, or 'new'. */
  open?: string | null;
}

export interface BotActions {
  /** Open the editor for a new bot. Not called while the sky is full (MAX_BOTS). */
  onAdd: () => void;
  onEdit: (botId: string) => void;
  onChat: (botId: string) => void;
  /** Polite line after a create, an edit or a delete. */
  status?: string;
  /** The bot whose editor is open, or 'new'. */
  open?: string | null;
}

/**
 * Galaxy rail (UX.md §2), on the inline-start side: you as the Sun, your bots as planets on a
 * stepped orbit line, rooms as constellations, then the threads. With bot actions (P2-F2) a
 * bot row opens its editor and its speech bubble starts a new chat with it; the head counts the
 * planets ("3 of 8") and adds one. Rooms are not pickable until P2-B2.
 */
export function GalaxyRail({ bots, rooms, children, onOpenMemory, memoryOpen = false, botActions, roomActions }: GalaxyRailProps) {
  const t = useT();
  const sun = (
    <>
      <Suhail scale={3} />
      <span className="rail-sun-name">{t('galaxyYou')}</span>
    </>
  );
  return (
    <nav className="rail" aria-label={t('galaxyNav')}>
      <div className="rail-galaxy">
        {onOpenMemory ? (
          // The name starts with the visible word, so voice control finds it by "You".
          <button
            type="button"
            className="rail-sun rail-sun--button"
            aria-label={t('memoryOpenYou')}
            aria-haspopup="dialog"
            aria-expanded={memoryOpen}
            title={t('memoryOpenYou')}
            onClick={onOpenMemory}
          >
            {sun}
          </button>
        ) : (
          <div className="rail-sun">{sun}</div>
        )}
        <BotOrbit bots={bots} actions={botActions} />
        {(rooms.length > 0 || roomActions) && <RoomList rooms={rooms} bots={bots} actions={roomActions} />}
      </div>
      <div className="rail-threads">{children}</div>
    </nav>
  );
}

function BotOrbit({ bots, actions }: { bots: readonly BotView[]; actions?: BotActions | undefined }) {
  const t = useT();
  const headingId = useId();
  const fullId = useId();
  const full = bots.length >= MAX_BOTS;
  const count = { count: String(bots.length), max: String(MAX_BOTS) };
  return (
    <section className="rail-section rail-bots" aria-labelledby={headingId}>
      <div className="rail-bots-head">
        <h2 id={headingId} className="rail-heading">
          {t('botsNav')}
        </h2>
        {actions && (
          <>
            <span className="rail-bots-count num-small" aria-label={fillTemplate(t('botsCountLabel'), count)}>
              {fillTemplate(t('botsCount'), count)}
            </span>
            {bots.length > 0 && (
              // At the limit the button stays reachable and says why it does nothing.
              <button
                type="button"
                className="btn btn-ghost btn-small rail-bot-add"
                data-bot-add=""
                aria-disabled={full || undefined}
                aria-describedby={full ? fullId : undefined}
                aria-haspopup="dialog"
                aria-expanded={actions.open === 'new'}
                title={full ? t('botsFull') : t('botNew')}
                onClick={full ? undefined : actions.onAdd}
              >
                <PixelIcon name="plus" scale={2} />
                <span className="rail-bot-add-label">{t('botNew')}</span>
              </button>
            )}
          </>
        )}
      </div>
      {actions && full && (
        <p id={fullId} className="rail-bots-full">
          {t('botsFull')}
        </p>
      )}
      {bots.length === 0 ? (
        <div className="galaxy-empty">
          <Orbit className="galaxy-empty-orbit" radius={9} scale={2} reach={8} spinning={false} />
          <p className="galaxy-empty-text">{actions ? t('noBotsHint') : t('galaxyNoBots')}</p>
          {actions && (
            <button
              type="button"
              className="btn btn-primary btn-small galaxy-empty-add"
              data-bot-add=""
              aria-haspopup="dialog"
              aria-expanded={actions.open === 'new'}
              onClick={actions.onAdd}
            >
              {t('addFirstBot')}
            </button>
          )}
          <SaduBand scale={2} rows={1} />
        </div>
      ) : (
        <ul className="orbit-list" aria-labelledby={headingId}>
          {bots.map((bot) => {
            const word = t(STATE_WORD[bot.state]);
            const planet = (
              // The row says the name and state in words; the planet repeats it in pictures.
              <span className="orbit-planet" aria-hidden="true">
                {bot.state === 'idle' ? (
                  <Planet color={bot.color} scale={2} />
                ) : (
                  <Planet color={bot.color} scale={2} state={bot.state} label={word} />
                )}
              </span>
            );
            const text = (
              <span className="orbit-text">
                {/* dir=auto: a name cut short loses its own end, whatever the UI language. */}
                <span className="bot-name" dir="auto">
                  {bot.name}
                </span>
                <span className="bot-state">
                  <span className="state-dot" aria-hidden="true" />
                  {word}
                </span>
              </span>
            );
            const title = fillTemplate(t('botTitle'), { name: bot.name, state: word });
            return (
              <li
                key={bot.id}
                className={actions ? 'orbit-bot orbit-bot--actions' : 'orbit-bot'}
                data-state={bot.state}
                // Compact rail shows planets only: the tooltip still says name and state in words.
                title={actions ? undefined : title}
              >
                {actions ? (
                  <>
                    {/* The name starts the label, so voice control finds the row by what it shows. */}
                    <button
                      type="button"
                      className="orbit-pick"
                      aria-label={fillTemplate(t('botRowLabel'), { name: bot.name, state: word })}
                      aria-haspopup="dialog"
                      aria-expanded={actions.open === bot.id}
                      title={title}
                      onClick={() => actions.onEdit(bot.id)}
                    >
                      {planet}
                      {text}
                    </button>
                    <button
                      type="button"
                      className="orbit-chat"
                      aria-label={fillTemplate(t('botChatWith'), { name: bot.name })}
                      title={fillTemplate(t('botChatWith'), { name: bot.name })}
                      onClick={() => actions.onChat(bot.id)}
                    >
                      <PixelIcon name="chat" scale={2} />
                    </button>
                  </>
                ) : (
                  <>
                    {planet}
                    {text}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {actions && (
        <p role="status" className="rail-bots-status">
          {actions.status}
        </p>
      )}
    </section>
  );
}

function RoomList({
  rooms,
  bots,
  actions,
}: {
  rooms: readonly RoomView[];
  bots: readonly BotView[];
  actions?: RoomActions | undefined;
}) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  return (
    <section className="rail-section rail-rooms" aria-labelledby={headingId}>
      <div className="rail-bots-head rail-rooms-head">
        <h2 id={headingId} className="rail-heading">
          {t('roomsNav')}
        </h2>
        {actions && (
          <button
            type="button"
            className="btn btn-ghost btn-small rail-bot-add rail-room-add"
            data-room-add=""
            aria-haspopup="dialog"
            aria-expanded={actions.open === 'new'}
            title={t('roomNew')}
            onClick={actions.onAdd}
          >
            <PixelIcon name="plus" scale={2} />
            <span className="rail-bot-add-label">{t('roomNew')}</span>
          </button>
        )}
      </div>
      {rooms.length === 0 ? (
        actions && <p className="rail-rooms-empty">{t('roomsEmpty')}</p>
      ) : (
        <ul className="room-list" aria-labelledby={headingId}>
          {rooms.map((room) => {
            const members = roomMembers(room, bots);
            const stars = members.map((b): Token => `var(--art-${b.color})`);
            const body = (
              <>
                <Constellation stars={stars} scale={2} />
                <span className="room-text">
                  <span className="room-name" dir="auto">
                    {room.name}
                  </span>
                  <span className="room-members">
                    {/* Each name keeps its own direction inside the UI's list words. */}
                    {LIST_FORMAT[locale]
                      .formatToParts(members.map((b) => b.name))
                      .map((part, i) => (part.type === 'element' ? <bdi key={i}>{part.value}</bdi> : part.value))}
                  </span>
                </span>
              </>
            );
            return (
              <li
                key={room.id}
                className={actions ? 'room room--actions' : 'room'}
                title={actions ? undefined : room.name}
              >
                {actions ? (
                  <>
                    <button
                      type="button"
                      className="room-pick"
                      aria-label={fillTemplate(t('roomRowLabel'), { name: room.name })}
                      aria-haspopup="dialog"
                      aria-expanded={actions.open === room.id}
                      title={room.name}
                      onClick={() => actions.onEdit(room.id)}
                    >
                      {body}
                    </button>
                    {members.length > 0 && (
                      <button
                        type="button"
                        className="orbit-chat room-chat"
                        aria-label={fillTemplate(t('roomChatIn'), { name: room.name })}
                        title={fillTemplate(t('roomChatIn'), { name: room.name })}
                        onClick={() => actions.onChat(room.id)}
                      >
                        <PixelIcon name="chat" scale={2} />
                      </button>
                    )}
                  </>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      )}
      {actions && (
        <p role="status" className="rail-bots-status">
          {actions.status}
        </p>
      )}
    </section>
  );
}
