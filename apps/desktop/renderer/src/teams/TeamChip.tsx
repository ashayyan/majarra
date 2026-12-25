import { useId, useRef } from 'react';
import type { MajarraBridge } from '../bridge';
import { anchorFor } from '../boards/Popover';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { TeamPicker } from './TeamPicker';
import type { ChatTeam } from './useChatTeam';
import './teams.css';

export interface TeamChipProps {
  bridge: MajarraBridge;
  threadId: string | null;
  botId: string | null;
  team: ChatTeam;
}

/** The team this chat works with, in the composer's row, and the way to change it. */
export function TeamChip({ bridge, botId, team }: TeamChipProps) {
  const t = useT();
  const anchor = `team${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const seat = useRef<HTMLSpanElement>(null);
  const toBox = () => seat.current?.closest('form')?.querySelector('textarea')?.focus();
  const { on } = team;
  return (
    <span ref={seat} className="team-chip-seat" style={anchorFor(anchor)}>
      {on && (
        <span className="chip team-chip">
          <button
            type="button"
            className="team-chip-open"
            aria-haspopup="dialog"
            aria-expanded={team.picking}
            aria-label={fillTemplate(t('teamChip'), { name: on.name })}
            title={t('teamDecides')}
            onClick={() => team.setPicking(!team.picking)}
          >
            <LineIcon name="orbit" size={16} />
            <span className="team-chip-name" dir="auto">
              {on.name}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-icon team-chip-off"
            aria-label={t('teamOff')}
            title={t('teamOff')}
            onClick={() =>
              void team.use(null).then((off) => {
                if (off) toBox();
                // Why it stays on is said where a team is picked.
                else team.setPicking(true);
              })
            }
          >
            <LineIcon name="close" size={14} />
          </button>
        </span>
      )}
      {team.picking && (
        <TeamPicker
          bridge={bridge}
          anchor={anchor}
          botId={botId}
          team={team}
          onUsed={() => {
            toBox();
            team.setPicking(false);
          }}
        />
      )}
    </span>
  );
}
