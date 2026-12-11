import { useId, type ReactNode } from 'react';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { Constellation, Orbit, Planet, SaduBand, Suhail } from '../sprites';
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
}

/**
 * Galaxy rail (UX.md §2), on the inline-start side: you as the Sun, your bots as planets on a
 * stepped orbit line, rooms as constellations, then the threads. Bots and rooms are not
 * pickable yet: threads have no bot until Phase 2, so the rows are not buttons that do nothing.
 */
export function GalaxyRail({ bots, rooms, children, onOpenMemory, memoryOpen = false }: GalaxyRailProps) {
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
        <BotOrbit bots={bots} />
        {rooms.length > 0 && <RoomList rooms={rooms} bots={bots} />}
      </div>
      <div className="rail-threads">{children}</div>
    </nav>
  );
}

function BotOrbit({ bots }: { bots: readonly BotView[] }) {
  const t = useT();
  const headingId = useId();
  return (
    <section className="rail-section rail-bots" aria-labelledby={headingId}>
      <h2 id={headingId} className="rail-heading">
        {t('botsNav')}
      </h2>
      {bots.length === 0 ? (
        <div className="galaxy-empty">
          <Orbit className="galaxy-empty-orbit" radius={9} scale={2} reach={8} spinning={false} />
          <p className="galaxy-empty-text">{t('galaxyNoBots')}</p>
          <SaduBand scale={2} rows={1} />
        </div>
      ) : (
        <ul className="orbit-list" aria-labelledby={headingId}>
          {bots.map((bot) => {
            const word = t(STATE_WORD[bot.state]);
            return (
              <li
                key={bot.id}
                className="orbit-bot"
                data-state={bot.state}
                // Compact rail shows planets only: the tooltip still says name and state in words.
                title={fillTemplate(t('botTitle'), { name: bot.name, state: word })}
              >
                {/* The row says the name and state in words; the planet repeats it in pictures. */}
                <span className="orbit-planet" aria-hidden="true">
                  {bot.state === 'idle' ? (
                    <Planet color={bot.color} scale={2} />
                  ) : (
                    <Planet color={bot.color} scale={2} state={bot.state} label={word} />
                  )}
                </span>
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
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RoomList({ rooms, bots }: { rooms: readonly RoomView[]; bots: readonly BotView[] }) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  return (
    <section className="rail-section rail-rooms" aria-labelledby={headingId}>
      <h2 id={headingId} className="rail-heading">
        {t('roomsNav')}
      </h2>
      <ul className="room-list" aria-labelledby={headingId}>
        {rooms.map((room) => {
          const members = roomMembers(room, bots);
          const stars = members.map((b): Token => `var(--art-${b.color})`);
          return (
            <li key={room.id} className="room" title={room.name}>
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
            </li>
          );
        })}
      </ul>
    </section>
  );
}
