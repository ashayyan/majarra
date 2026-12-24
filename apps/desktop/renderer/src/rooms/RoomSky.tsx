import { Fragment } from 'react';
import type { BotAvatar } from '../bridge';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../sprites';

/** A bot as a room shows it: its name and planet. Names are user data, shown as is. */
export interface Speaker {
  id: string;
  name: string;
  avatar: BotAvatar;
}

interface RoomSkyProps {
  members: readonly Speaker[];
  leadId: string | null;
  /** hero: the editor's picture, with names. head: the chat header's strip, planets only. */
  size: 'hero' | 'head';
  className?: string;
}

/**
 * A room as a constellation (P2-F2, UX.md §2): its member planets joined by dotted pixel lines,
 * every other one lifted half a planet so they read as stars rather than a row, the lead under a
 * gold crown. Decorative: the caller says the members and the lead in words.
 */
export function RoomSky({ members, leadId, size, className }: RoomSkyProps) {
  const scale = size === 'hero' ? 3 : 2;
  return (
    <div className={['room-sky', className ?? ''].filter(Boolean).join(' ')} data-size={size} aria-hidden="true">
      {members.map((m, i) => (
        <Fragment key={m.id}>
          {i > 0 && <SkyLink rise={i % 2 === 1 ? 'up' : 'down'} />}
          <span className="room-sky-star" data-lead={m.id === leadId || undefined} data-lift={i % 2 === 1 || undefined}>
            <span className="room-sky-crown">{m.id === leadId && <LineIcon name="crown" />}</span>
            <Planet color={m.avatar} scale={scale} reducedMotion />
            {size === 'hero' && (
              <span className="room-sky-name" dir="auto">
                {m.name}
              </span>
            )}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/** A dotted pixel line between two stars: four dots stepping up or down to the next star. */
export function SkyLink({ rise }: { rise: 'up' | 'down' | 'flat' }) {
  return (
    <span className="room-sky-link" data-rise={rise}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** Who wrote a reply (P2-F2): the bot's planet colour and its name, in the name's own direction. */
export function SpeakerTag({ speaker, live = false }: { speaker: Speaker | null; live?: boolean }) {
  const t = useT();
  return (
    <p className="speaker" data-live={live || undefined}>
      <span className="speaker-planet" data-planet={speaker?.avatar ?? 'none'} aria-hidden="true" />
      <span className="speaker-name" dir="auto">
        {speaker ? speaker.name : t('roomSpeakerGone')}
      </span>
    </p>
  );
}
