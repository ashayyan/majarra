import { useId } from 'react';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetColor } from '../planets/looks';
import { motionStyle, useReducedMotion } from '../motion/reducedMotion';

const STARTERS: readonly MessageKey[] = ['chatStarter1', 'chatStarter2', 'chatStarter3'];

/**
 * A thread with nothing in it yet (UX-6, docs/UX.md §4 "No threads"): the bot it is with,
 * if it is with one, rises into place once.
 * Starters only fill the composer; the person still sends.
 */
export function ChatEmpty({ avatar, onPick }: { avatar?: PlanetColor | undefined; onPick: (text: string) => void }) {
  const t = useT();
  const labelId = useId();
  const titleId = useId();
  const still = useReducedMotion();
  return (
    // UX-14 (axe scrollable-region-focusable): on a short window this box scrolls on its own and its
    // starters may be folded away, so the box itself takes focus to be scrolled by keyboard.
    <div className="chat-empty" role="region" aria-labelledby={titleId} tabIndex={0}>
      {avatar && (
        <div className="chat-empty-sky" aria-hidden="true">
          <div className="chat-empty-star" style={motionStyle(still)}>
            <Planet color={avatar} size={104} />
          </div>
        </div>
      )}
      <div className="chat-empty-words">
        <h3 id={titleId} className="chat-empty-title">{t('chatEmptyTitle')}</h3>
        <p className="sand chat-empty-hint">{t('chatEmptyHint')}</p>
        <div role="group" aria-labelledby={labelId} className="starters">
          <p id={labelId} className="starters-label">
            {t('chatStartersLabel')}
          </p>
          <ul className="starters-list">
            {STARTERS.map((key) => (
              <li key={key}>
                <button type="button" className="starter" onClick={() => onPick(t(key))}>
                  <LineIcon name="spark" className="starter-mark" />
                  <span>{t(key)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
