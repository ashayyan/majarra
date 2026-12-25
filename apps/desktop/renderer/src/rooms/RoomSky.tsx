import type { BotAvatar } from '../bridge';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { PlanetDot } from '../planets/PlanetDot';

/** A bot as a room shows it: its name and planet. Names are user data, shown as is. */
export interface Speaker {
  id: string;
  name: string;
  avatar: BotAvatar;
}

/** Past this many the row shows planets alone: each name is in its tooltip and for a screen reader. */
const NAMES_SHOWN = 5;

/** Who is in the room, in one row: each member's planet and name, a crown at the lead, the owner of this chat in full ink. */
export function RoomMembers({ members, leadId, ownerId }: { members: readonly Speaker[]; leadId: string | null; ownerId: string | null }) {
  const t = useT();
  return (
    <ul className="room-members" aria-label={t('roomMembersLabel')} data-many={members.length > NAMES_SHOWN || undefined}>
      {members.map((m) => {
        const owns = m.id === ownerId && ownerId !== leadId;
        return (
          <li key={m.id} title={m.name} data-owner={m.id === ownerId || undefined}>
            <Planet color={m.avatar} size={22} id={m.id} reducedMotion />
            <bdi className="room-member-name">{m.name}</bdi>
            {m.id === leadId && <LineIcon name="crown" size={14} />}
            {(m.id === leadId || owns) && <span className="sr-only"> {t(owns ? 'roomIsOwner' : 'roomIsLead')}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Who wrote a reply (P2-F2): the bot's planet colour and its name, in the name's own direction. */
export function SpeakerTag({ speaker, live = false }: { speaker: Speaker | null; live?: boolean }) {
  const t = useT();
  return (
    <p className="speaker" data-live={live || undefined}>
      <PlanetDot color={speaker?.avatar} />
      <span className="speaker-name" dir="auto">
        {speaker ? speaker.name : t('roomSpeakerGone')}
      </span>
    </p>
  );
}
