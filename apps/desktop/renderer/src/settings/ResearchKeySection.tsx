import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { hasResearchKey } from '../research/api';
import { ResearchKey } from '../research/ResearchKey';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';

/** Settings: web research, and the search key it uses. */
export function ResearchKeySection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  /** undefined: not known yet; null: it could not be read. */
  const [saved, setSaved] = useState<boolean | null>();
  useEffect(() => {
    let live = true;
    void hasResearchKey(bridge).then((now) => live && setSaved(now));
    return () => void (live = false);
  }, [bridge]);
  return (
    <section className="phone" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('modelResearchTitle')}
        </h3>
        <p className="sand small">{t('modelResearchIntro')}</p>
      </div>
      {saved === undefined ? (
        <Skeleton variant="list" />
      ) : saved === null ? (
        <LoadError
          onRetry={() => {
            setSaved(undefined);
            void hasResearchKey(bridge).then(setSaved);
          }}
        >
          {t('modelResearchLoadFailed')}
        </LoadError>
      ) : (
        <ResearchKey bridge={bridge} saved={saved} onSaved={setSaved} />
      )}
    </section>
  );
}
