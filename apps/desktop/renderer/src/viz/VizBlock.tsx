import { useMemo } from 'react';
import { useT, type MessageKey } from '../i18n';
import { ChangeableChart } from './DataView';
import { Dashboard } from './Dashboard';
import { HtmlVisual } from './HtmlVisual';
import { parseChart, parseDashboard, type SpecProblem } from './spec';
import './viz.css';

/** The fence languages a reply draws as visuals. */
export const VIZ_LANGS = ['majarra-chart', 'majarra-dashboard', 'html'] as const;
export const isVizLang = (lang: string): boolean => (VIZ_LANGS as readonly string[]).includes(lang.toLowerCase());

const PROBLEM_KEYS: Readonly<Record<SpecProblem, MessageKey>> = {
  json: 'vizProblemJson',
  shape: 'vizProblemShape',
  type: 'vizProblemType',
  series: 'vizProblemSeries',
  empty: 'vizProblemEmpty',
  too_large: 'vizProblemTooLarge',
};

/**
 * A finished fenced block a bot meant as a visual. A spec that does not read never breaks the
 * reply: a plain line says why, and the block's text stays below it.
 */
export function VizBlock({ lang, code }: { lang: string; code: string }) {
  const t = useT();
  const kind = lang.toLowerCase();
  const parsed = useMemo(() => (kind === 'majarra-chart' ? parseChart(code) : kind === 'majarra-dashboard' ? parseDashboard(code) : null), [kind, code]);
  if (kind === 'html') return <HtmlVisual code={code} />;
  if (!parsed) return null;
  if (parsed.ok) return 'charts' in parsed.spec ? <Dashboard spec={parsed.spec} /> : <ChangeableChart spec={parsed.spec} />;
  return (
    <div className="viz-fallback">
      <p className="viz-help" role="note">
        {t('vizCouldNotDraw')} {t(PROBLEM_KEYS[parsed.problem])}
      </p>
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
