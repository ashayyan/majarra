import { useEffect, useId, useRef, useState } from 'react';
import { Popover, anchorFor } from '../boards/Popover';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { entries, menuKey } from '../states/menuKeys';
import { KIND_TEXT, TEAM_ROLE_KINDS, type TeamRoleKind } from './model';
import { PART_TEXT } from './roleWords';

/** The empty seat at the end of the line: pressing it offers the kinds of role, each with what it does. */
export function AddRole({ onAdd }: { onAdd: (kind: TeamRoleKind) => void }) {
  const t = useT();
  const id = useId();
  const anchor = `add${id.replace(/\W/g, '')}`;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) entries(list.current)[0]?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className="team-add" style={anchorFor(anchor)} aria-haspopup="menu" aria-expanded={open} data-focus="add" onClick={() => setOpen(!open)}>
        <span className="team-add-ring">
          <LineIcon name="plus" />
        </span>
        {t('teamAdd')}
      </button>
      {open && (
        <Popover anchor={anchor} label={t('teamAdd')} onClose={close}>
          <div ref={list} role="menu" aria-label={t('teamAdd')} className="team-kinds" onKeyDown={(e) => menuKey(e, close, close)}>
            {TEAM_ROLE_KINDS.filter((kind) => kind !== 'sidekick').map((kind) => (
              <button
                key={kind}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="row"
                aria-describedby={`${id}-${kind}`}
                onClick={() => {
                  setOpen(false);
                  onAdd(kind);
                }}
              >
                <span className="row-text">
                  <b>{t(KIND_TEXT[kind])}</b>
                  <small id={`${id}-${kind}`} aria-hidden="true">
                    {t(PART_TEXT[kind])}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}
