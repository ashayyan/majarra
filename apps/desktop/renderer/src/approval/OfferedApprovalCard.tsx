import { useEffect, useState, type ComponentProps } from 'react';
import type { MajarraBridge } from '../bridge';
import { ApprovalCard } from './ApprovalCard';
import { addNeverRule, ALLOW_ANY, getAlwaysOffer, type AllowScopeView } from './alwaysAllow';
import { setLastNever } from './lastNever';
import { HELD } from '../godmode/HeldKey';
import { GOD_READY } from '../godmode/ready';
import { getPrivateCheck, type PrivateDataKind } from './privateCheck';

type CardProps = Omit<ComponentProps<typeof ApprovalCard>, 'alwaysScope' | 'onNever' | 'neverFailed' | 'privateData'>;

/**
 * An approval card that asks main whether Always allow may be offered for this step (P12-L2), and
 * which kinds of private data a public post holds (P12-L9).
 * Only a card still waiting on the person asks; Always allow and Never show once main answers with a
 * scope. Never saves the rule for every bot, then denies, and the chat's NeverNote can take it back: a
 * rule that was not saved denies nothing, so the person can press again.
 */
export function OfferedApprovalCard({
  bridge,
  approvalId,
  ...card
}: CardProps & {
  bridge: MajarraBridge | null;
  approvalId: string;
}) {
  const [offer, setOffer] = useState<{ approvalId: string; scope: AllowScopeView | null } | null>(null);
  /** How often Never could not be saved, each giving the person a fresh card, and whether a key was why. */
  const [unsaved, setUnsaved] = useState({ times: 0, key: false });
  const [found, setFound] = useState<{ approvalId: string; kinds: PrivateDataKind[] } | null>(null);
  const waiting = (card.decision ?? null) === null;

  useEffect(() => {
    if (!bridge || !waiting) return;
    // This question has the place of the note about the last one.
    setLastNever(null);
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
  const never = async (rule: AllowScopeView) => {
    const saved = bridge && (await addNeverRule(bridge, ALLOW_ANY, rule));
    if (!bridge || !saved?.ok || !saved.value) return setUnsaved((n) => ({ times: n.times + 1, key: saved?.ok === false && saved.code === HELD }));
    setLastNever({ bridge, rule: saved.value });
    card.onDeny();
  };
  return (
    <ApprovalCard
      key={unsaved.times}
      {...card}
      alwaysScope={scope}
      onNever={GOD_READY && scope ? () => void never(scope) : undefined}
      neverFailed={unsaved.times > 0 && (unsaved.key ? 'key' : 'other')}
      privateData={found !== null && found.approvalId === approvalId ? found.kinds : []}
    />
  );
}
