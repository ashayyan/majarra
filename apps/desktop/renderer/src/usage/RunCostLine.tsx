import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import { fetchEngineUsage, type UsageEngineView } from './api';
import { runCostFor } from './runCost';

const RUNS: PluralKeys = {
  one: 'runCostRunsOne',
  two: 'runCostRunsTwo',
  few: 'runCostRunsFew',
  many: 'runCostRunsMany',
  other: 'runCostRunsOther',
};

/**
 * P3-F1: the ledger's runs per engine and model over the last 30 days, loaded once. undefined
 * while loading or with no bridge; null when main has no usable answer.
 */
export function useEngineUsage(bridge: MajarraBridge | null): readonly UsageEngineView[] | null | undefined {
  const [rows, setRows] = useState<readonly UsageEngineView[] | null | undefined>(undefined);
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void fetchEngineUsage(bridge).then((answer) => {
      if (live) setRows(answer);
    });
    return () => {
      live = false;
    };
  }, [bridge]);
  return rows;
}

/** What a run on this engine and model really cost lately, in one line; nothing when unknown. */
export function RunCostLine({
  rows,
  engine,
  model,
  id,
}: {
  rows: readonly UsageEngineView[] | null | undefined;
  engine: string;
  model: string | null;
  id?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const cost = runCostFor(rows, engine, model);
  if (cost === null) return null;
  let text: string;
  switch (cost.kind) {
    case 'free':
      text = t('runCostFree');
      break;
    case 'average': {
      const runs = fillTemplate(t(pluralKey(locale, cost.runs, RUNS)), { count: String(cost.runs) });
      text = fillTemplate(t('runCostAverage'), { cost: formatCost(cost.usd), runs });
      if (cost.estimated) text = `${text} ${t('runCostEstimated')}`;
      break;
    }
    case 'plan':
      text = fillTemplate(t('runCostPlan'), { engine: engineName(engine) });
      break;
    case 'unpriced':
      text = t('runCostUnpriced');
      break;
    case 'none':
      text = cost.api ? fillTemplate(t('runCostNoneApi'), { engine: engineName(engine) }) : t('runCostNone');
      break;
  }
  return (
    <p id={id} className="field-hint run-cost" data-testid="run-cost">
      {text}
    </p>
  );
}
