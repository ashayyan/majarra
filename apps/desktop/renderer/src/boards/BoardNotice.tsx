import { useT } from '../i18n';
import { CloseButton } from '../states/CloseButton';
import type { Notice } from './useDesk';

/** What just happened on a board, with what can be done about it. It stays until it is closed or something else happens. */
export function BoardNotice({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const t = useT();
  return (
    <div className="board-notice-place" role={notice?.bad ? 'alert' : undefined} aria-live={notice?.bad ? 'assertive' : 'polite'}>
      {notice && (
        <div className="board-notice">
          <p>{notice.words}</p>
          {notice.actions?.map(({ label, run }) => (
            <button key={label} type="button" className="btn btn-small" onClick={run}>
              {t(label)}
            </button>
          ))}
          <CloseButton onClose={onClose} />
        </div>
      )}
    </div>
  );
}
