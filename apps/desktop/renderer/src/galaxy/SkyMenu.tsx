import { use, useId, useRef, useState } from 'react';
import { GodDoorContext } from '../godmode/door';
import { APP_LANG, useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { TitleBarSlot } from '../shell/TitleBar';
import { MenuList, type MenuEntry } from './MenuList';
import { fillTemplate, roomMembers, type BotView, type RoomView } from './model';

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

interface SkyMenuProps {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  onAddBot?: (() => void) | undefined;
  onChatRoom: (roomId: string) => void;
  /** The room whose line shows in the sky, while its item has the pointer or the focus. */
  onPointRoom: (roomId: string | null) => void;
  /** The person keeps the planets still. Left out where nothing moves anyway. */
  hold?: { on: boolean; onChange: (on: boolean) => void } | undefined;
}

/** What else Home can do, behind one quiet button in the title bar: a new bot, God mode for the chat to be started here, a chat in a room, and still planets. */
export function SkyMenu({ bots, rooms, onAddBot, onChatRoom, onPointRoom, hold }: SkyMenuProps) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const openGod = use(GodDoorContext);
  const items: MenuEntry[] = [
    ...(onAddBot ? [{ id: 'bot', icon: 'plus' as const, label: t('botNew'), run: onAddBot }] : []),
    ...(openGod ? [{ id: 'god', icon: 'shield' as const, label: t('godOpen'), run: openGod }] : []),
    ...rooms.map((room) => ({
      id: `room:${room.id}`,
      icon: 'room' as const,
      label: fillTemplate(t('galaxyRoomName'), { name: room.name, members: LIST.format(roomMembers(room, bots).map((b) => b.name)) }),
      own: true,
      onPoint: (on: boolean) => onPointRoom(on ? room.id : null),
      run: () => onChatRoom(room.id),
    })),
    ...(hold ? [{ id: 'hold', icon: 'orbit' as const, label: t('galaxyHold'), checked: hold.on, run: () => hold.onChange(!hold.on) }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <TitleBarSlot
      actions={
        <span className="galaxy-more">
          <button
            ref={button}
            type="button"
            id={`${id}-more`}
            className="btn btn-icon"
            aria-label={t('galaxyMore')}
            title={t('galaxyMore')}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((was) => !was)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' || open) return;
              e.preventDefault();
              setOpen(true);
            }}
          >
            <LineIcon name="more" />
          </button>
          {open && (
            <div className="menu galaxy-more-menu">
              <MenuList
                labelledBy={`${id}-more`}
                items={items}
                opener={() => button.current}
                onClose={() => {
                  setOpen(false);
                  onPointRoom(null);
                }}
              />
            </div>
          )}
        </span>
      }
    />
  );
}
