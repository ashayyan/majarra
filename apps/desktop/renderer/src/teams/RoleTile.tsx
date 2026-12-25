import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { PlanetColor } from '../planets/looks';
import { RowMenu, type RowMenuItem } from '../states/RowMenu';
import type { TeamRoleDraft } from './model';
import { RoleMark } from './RoleMark';
import { PART_TEXT, roleName, type RoleNote } from './roleWords';

interface RoleTileProps {
  role: TeamRoleDraft;
  /** The colour of the bot of its own; null without one. */
  color: PlanetColor | null;
  /** The bot of its own, when it has one. */
  worksAs?: string | undefined;
  /** This role works in a run now. */
  working: boolean;
  note: RoleNote | null;
  /** What it runs on, picked in place. */
  pick: ReactNode;
  menu: readonly RowMenuItem[];
  onOpen: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onPointerDown?: ((e: ReactPointerEvent) => void) | undefined;
  /** How far a drag took it. */
  held?: { dx: number; dy: number } | null;
}

/** One role on the line: its mark, what it is called and does, what it runs on, and the one thing to know about it now. */
export function RoleTile({ role, color, worksAs, working, note, pick, menu, onOpen, onKeyDown, onPointerDown, held }: RoleTileProps) {
  const t = useT();
  const name = roleName(t, role);
  const style: CSSProperties | undefined = held ? { transform: `translate(${String(held.dx)}px, ${String(held.dy)}px)` } : undefined;
  return (
    <div className="team-tile" data-role={role.id} data-held={held ? '' : undefined} data-grab={onPointerDown ? '' : undefined} style={style} onPointerDown={onPointerDown}>
      <span className="team-tile-planet">
        <RoleMark kind={role.kind} color={color} size={64} now={working ? { state: 'thinking', label: t('botStateThinking') } : undefined} />
      </span>
      <button
        type="button"
        className="team-tile-open"
        data-focus={`role-${role.id}`}
        aria-haspopup="dialog"
        aria-keyshortcuts={onPointerDown ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Delete' : 'Delete'}
        aria-describedby={note ? `note-${role.id}` : undefined}
        onClick={onOpen}
        onKeyDown={onKeyDown}
      >
        <span className="team-tile-name" dir="auto">
          {name}
        </span>
        <span className="team-tile-part" dir="auto">
          {role.part?.trim() || t(PART_TEXT[role.kind])}
        </span>
        {worksAs !== undefined && <span className="team-tile-bot">{fillTemplate(t('teamWorksAs'), { name: worksAs })}</span>}
      </button>
      <div className="team-tile-pick">{pick}</div>
      <div className="team-tile-menu">
        <RowMenu label={fillTemplate(t('teamMore'), { role: name })} items={menu} />
      </div>
      {note && (
        <p id={`note-${role.id}`} className="team-tile-note" data-tone={note.tone}>
          <LineIcon name={note.tone === 'hint' ? 'info' : 'warning'} size={16} />
          <span>{note.text}</span>
        </p>
      )}
    </div>
  );
}
