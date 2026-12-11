import { useId } from 'react';
import { useT, type MessageKey } from '../i18n';
import { Dunes, PixelIcon, Starfield, Suhail, motionStyle, useReducedMotion } from '../sprites';

const STARTERS: readonly MessageKey[] = ['chatStarter1', 'chatStarter2', 'chatStarter3'];

/**
 * A thread with nothing in it yet (UX-6, docs/UX.md §4 "No threads"). Suhail sits low over a
 * pixel horizon, as Canopus does over the southern dunes, and rises into place once, in steps.
 * Starters only fill the composer; the person still sends.
 */
export function ChatEmpty({ onPick }: { onPick: (text: string) => void }) {
  const t = useT();
  const labelId = useId();
  const still = useReducedMotion();
  return (
    <div className="chat-empty">
      <div className="chat-empty-sky" aria-hidden="true">
        <Starfield scale={4} className="chat-empty-stars" />
        <div className="chat-empty-star" style={motionStyle(still)}>
          <Suhail scale={4} />
        </div>
        <Dunes scale={4} className="chat-empty-dunes" />
      </div>
      <div className="chat-empty-words">
        <h3 className="chat-empty-title">{t('chatEmptyTitle')}</h3>
        <p className="sand chat-empty-hint">{t('chatEmptyHint')}</p>
        <div role="group" aria-labelledby={labelId} className="starters">
          <p id={labelId} className="starters-label">
            {t('chatStartersLabel')}
          </p>
          <ul className="starters-list">
            {STARTERS.map((key) => (
              <li key={key}>
                <button type="button" className="starter" onClick={() => onPick(t(key))}>
                  <PixelIcon name="starter" scale={2} className="starter-mark" />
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
