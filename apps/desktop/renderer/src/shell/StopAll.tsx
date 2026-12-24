import { useT } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';

/**
 * The kill switch: one press, or Ctrl+Shift+. from anywhere, whether or not this shows. It is on
 * screen only while something runs, in the title bar and on whatever covers the title bar. `icon`
 * leaves the word out where there is no room; it stays in the button's name.
 */
export function StopAll({ onStopAll, icon = false }: { onStopAll: () => void; icon?: boolean }) {
  const t = useT();
  const word = t('stopAll');
  return (
    <button
      type="button"
      className={icon ? 'btn btn-icon btn-stop' : 'btn btn-quiet btn-stop'}
      // Pressed in the drawer, the drawer stays.
      data-keeps-drawer=""
      aria-keyshortcuts={SHORTCUTS.stopAll.aria}
      title={`${word} (${SHORTCUTS.stopAll.keys.join('+')})`}
      onClick={() => onStopAll()}
    >
      <span className="stop-glyph" aria-hidden="true" />
      <span className={icon ? 'sr-only' : 'btn-stop-words'}>{word}</span>
    </button>
  );
}
