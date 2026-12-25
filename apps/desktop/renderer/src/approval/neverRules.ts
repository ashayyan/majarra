import { createContext, use, useCallback, useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { listAllowRules, onRulesChanged } from './alwaysAllow';

/** How a step stopped by a Never rule leads to that rule; null where there is no way there. */
export interface NeverRuleDoor {
  readonly bridge: MajarraBridge;
  readonly open: (ruleId: string) => void;
}
export const NeverRuleContext = createContext<NeverRuleDoor | null>(null);

interface Kept {
  ids: ReadonlySet<string>;
  readonly listeners: Set<() => void>;
  off: (() => void) | undefined;
}
const kept = new WeakMap<MajarraBridge, Kept>();
const NONE: ReadonlySet<string> = new Set();

function keptOf(bridge: MajarraBridge): Kept {
  let known = kept.get(bridge);
  if (!known) kept.set(bridge, (known = { ids: NONE, listeners: new Set(), off: undefined }));
  return known;
}

/** Opens this Never rule in Settings; null once the rule is gone, or when it is not known which it was. */
export function useNeverRule(ruleId: string | null): (() => void) | null {
  const door = use(NeverRuleContext);
  const bridge = door?.bridge;
  // Asked of main once for every such step on screen, and again when a rule is made or taken away.
  const subscribe = useCallback(
    (tell: () => void) => {
      if (!bridge) return () => undefined;
      const known = keptOf(bridge);
      known.listeners.add(tell);
      if (known.listeners.size === 1) {
        const look = () =>
          void listAllowRules(bridge).then((r) => {
            if (!r.ok) return;
            known.ids = new Set(r.value.flatMap((rule) => (rule.effect === 'never' ? [rule.id] : [])));
            for (const listener of known.listeners) listener();
          });
        look();
        known.off = onRulesChanged(look);
      }
      return () => {
        known.listeners.delete(tell);
        if (known.listeners.size === 0) known.off?.();
      };
    },
    [bridge],
  );
  const there = useSyncExternalStore(subscribe, () => ruleId !== null && bridge !== undefined && keptOf(bridge).ids.has(ruleId));
  return door && there && ruleId !== null ? () => door.open(ruleId) : null;
}
