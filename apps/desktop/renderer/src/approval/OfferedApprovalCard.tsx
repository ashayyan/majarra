import { useEffect, useState, type ComponentProps } from 'react';
import type { MajarraBridge } from '../bridge';
import { ApprovalCard } from './ApprovalCard';
import { getAlwaysOffer, type AllowScopeView } from './alwaysAllow';
import { getPrivateCheck, type PrivateDataKind } from './privateCheck';

type CardProps = Omit<ComponentProps<typeof ApprovalCard>, 'alwaysScope' | 'onAlwaysAllow' | 'alwaysNotSaved' | 'privateData'>;

/**
 * An approval card that asks main whether Always allow may be offered for this step (P12-L2), and
 * which kinds of private data a public post holds (P12-L9).
 * Only a card still waiting on the person asks; the third button shows once main answers with a
 * scope. onAlwaysAllow resolves to whether a rule was saved.
 */
export function OfferedApprovalCard({
  bridge,
  approvalId,
  onAlwaysAllow,
  ...card
}: CardProps & {
  bridge: MajarraBridge | null;
  approvalId: string;
  onAlwaysAllow: () => Promise<boolean | undefined>;
}) {
  const [offer, setOffer] = useState<{ approvalId: string; scope: AllowScopeView | null } | null>(null);
  const [found, setFound] = useState<{ approvalId: string; kinds: PrivateDataKind[] } | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const waiting = (card.decision ?? null) === null;

  useEffect(() => {
    if (!bridge || !waiting) return;
    let live = true;
    void getAlwaysOffer(bridge, approvalId).then((scope) => {
      if (live) setOffer({ approvalId, scope });
    });
    void getPrivateCheck(bridge, approvalId).then((kinds) => {
      if (live) setFound({ approvalId, kinds });
    });
    return () => {
      live = false;
    };
  }, [bridge, approvalId, waiting]);

  const scope = offer !== null && offer.approvalId === approvalId ? offer.scope : null;
  return (
    <ApprovalCard
      {...card}
      alwaysScope={scope}
      onAlwaysAllow={() => {
        void onAlwaysAllow().then((saved) => {
          if (saved === false) setNotSaved(true);
        });
      }}
      alwaysNotSaved={notSaved}
      privateData={found !== null && found.approvalId === approvalId ? found.kinds : []}
    />
  );
}
