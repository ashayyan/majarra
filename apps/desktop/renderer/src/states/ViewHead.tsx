import type { ReactNode, Ref } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

interface ViewHeadProps {
  /** The id the section is labelled by. */
  titleId: string;
  title: ReactNode;
  /** One line about the screen. */
  intro?: ReactNode;
  /** The heading takes the first focus, so a screen reader starts at the title. */
  headingRef?: Ref<HTMLHeadingElement>;
  onBack: () => void;
  /** Where Back leads, when it is not the chat. */
  back?: ReactNode;
  /** Something small beside the title, like a live mark. */
  aside?: ReactNode;
  /** What the screen itself can do, at the end of the title's line. */
  actions?: ReactNode;
}

/**
 * The top of every screen that covers the chat: the way back on a line of its own at the start, at
 * every width, then the title with the screen's own actions at the end of it. Escape goes back too.
 */
export function ViewHead({ titleId, title, intro, headingRef, onBack, back, aside, actions }: ViewHeadProps) {
  const t = useT();
  return (
    <header className="view-top">
      <button type="button" className="btn btn-quiet btn-small view-back" onClick={onBack} aria-keyshortcuts="Escape">
        <LineIcon name="back" size={16} />
        {back ?? t('connBack')}
      </button>
      <div className="view-head">
        <div>
          <div className="view-title">
            <h2 id={titleId} ref={headingRef} data-focus="title" tabIndex={-1}>
              {title}
            </h2>
            {aside}
          </div>
          {intro !== undefined && <p>{intro}</p>}
        </div>
        {actions && <div className="view-actions">{actions}</div>}
      </div>
    </header>
  );
}
