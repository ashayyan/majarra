import { useMemo } from 'react';
import { getBridge } from '../bridge';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { readSetting, startReading, stopReading, useIsReading, useReadFailed, useVoices } from './readAloud';
import { speakable } from './speakable';
import './readAloud.css';

/** On a reply, after Copy: reads it aloud, and stops. Not there for a reply without words, or on a PC without a voice. */
export function ReadAloudButton({ text }: { text: string }) {
  const t = useT();
  const parts = useMemo(() => speakable(text), [text]);
  const voices = useVoices();
  const reading = useIsReading(text);
  const failed = useReadFailed(text);
  if (voices.length === 0 || parts.length === 0) return null;
  const name = t(reading ? 'modelReadStop' : 'modelReadAloud');
  return (
    <>
      <button
        type="button"
        className="btn btn-icon btn-small read-aloud"
        aria-label={name}
        title={name}
        aria-pressed={reading}
        onClick={(e) => (reading ? stopReading() : startReading(text, parts, readSetting(getBridge()), e.currentTarget.closest('.chat')))}
      >
        <LineIcon name={reading ? 'stop' : 'speaker'} size={16} />
      </button>
      {failed && (
        <span className="msg-actions-said" role="alert">
          {t('modelReadFailed')}
        </span>
      )}
    </>
  );
}
