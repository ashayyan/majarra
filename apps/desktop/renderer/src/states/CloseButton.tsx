import type { Ref } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SHORTCUTS } from '../keymap/keymap';

/** The one way to close a dialog or a sheet: a cross at the top end, named Close. Escape does the same. */
export function CloseButton({ onClose, ref }: { onClose: () => void; ref?: Ref<HTMLButtonElement> }) {
  const t = useT();
  return (
    <button
      ref={ref}
      type="button"
      className="btn btn-icon close-button"
      aria-label={t('memoryClose')}
      title={t('memoryClose')}
      aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
      onClick={onClose}
    >
      <LineIcon name="close" />
    </button>
  );
}
