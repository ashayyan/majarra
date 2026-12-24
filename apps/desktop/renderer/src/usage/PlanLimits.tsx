import { useId, type CSSProperties, type ReactNode } from 'react';
import { listAccounts } from '../accounts/api';
import { engineName } from '../bots/engineNames';
import { listBots, type AccountSettingsView, type AccountView, type MajarraBridge } from '../bridge';
import { fillTemplate, type EnginePlanUnitsView } from '../galaxy/model';
import { useT } from '../i18n';
import { useDayCalendar } from './calendar';
import { planUnitsText } from './format';
import { limitText, planLimits, windowName, type PlanLimitView } from './limits';
import { fetchPlans } from './plans';

/** Bots named under a plan before the rest are counted. */
const BOTS_SHOWN = 3;

export interface LimitsView {
  /** When this was read, in ms: every "resets" and "full until" is said from here. */
  at: number;
  limits: readonly PlanLimitView[];
  /** Accounts that run on an API key: their caps are money, so the money section shows them. */
  keys: readonly AccountView[];
  accountCount: number;
  settings: AccountSettingsView | null;
  /** Bot names by the engine each one is set to; null when the bots could not be read. */
  bots: ReadonlyMap<string, readonly string[]> | null;
  /** What could not be read while the rest could: the accounts, or what the tools last reported. */
  missing: 'accounts' | 'plans' | null;
}

/** Accounts, what each tool last reported, and which bots run on it. Null when neither can be read. */
export async function readLimits(bridge: MajarraBridge): Promise<LimitsView | null> {
  const [accounts, plans, bots] = await Promise.all([listAccounts(bridge), fetchPlans(bridge), listBots(bridge)]);
  if (!accounts.ok && plans === null) return null;
  const list = accounts.ok ? accounts.value.accounts : [];
  const byEngine = new Map<string, string[]>();
  for (const bot of bots.ok ? bots.bots : []) {
    const names = byEngine.get(bot.engine);
    if (names) names.push(bot.name);
    else byEngine.set(bot.engine, [bot.name]);
  }
  const at = Date.now();
  return {
    at,
    limits: planLimits(list, plans ?? [], at),
    keys: list.filter((a) => a.kind === 'api_key'),
    accountCount: list.length,
    settings: accounts.ok ? accounts.value.settings : null,
    bots: bots.ok ? byEngine : null,
    missing: !accounts.ok ? 'accounts' : plans === null ? 'plans' : null,
  };
}

/** One account or cap: its name, a line about it, then its bars. */
export function LimitGroup({ name, detail, state, children }: { name: string; detail?: string | null; state?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="limit" aria-labelledby={id} data-state={state}>
      <div className="limit-name">
        <h4 id={id}>{name}</h4>
        {detail && <p>{detail}</p>}
      </div>
      <div className="limit-rows">{children}</div>
    </section>
  );
}

/** A window's name, its bar and what is used, on one line. Without a share there is no bar to draw. */
export function LimitRow({
  label,
  meterLabel,
  percent,
  near,
  text,
}: {
  label: string;
  meterLabel: string;
  percent: number | null;
  near: boolean;
  text: string;
}) {
  return (
    <div className="limit-row">
      <span aria-hidden={percent === null ? undefined : true}>{label}</span>
      {percent === null ? null : (
        <span
          role="meter"
          className="bar"
          aria-label={meterLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={text}
          data-near={near ? 'true' : undefined}
          style={{ '--used': percent / 100 } as CSSProperties}
        />
      )}
      <span className="limit-text" aria-hidden={percent === null ? undefined : true}>
        {text}
      </span>
    </div>
  );
}

/** The plans, each with the window its tool last reported and when it starts over. */
export function PlanLimits({ view, units }: { view: LimitsView; units: readonly EnginePlanUnitsView[] }) {
  const t = useT();
  const titleId = useId();
  const calendar = useDayCalendar();
  const now = view.at;
  // Units an engine counted today for a plan nothing else describes: said by its tool's name.
  const apart = [...new Set(units.map((u) => u.engine))].filter((e) => !view.limits.some((l) => l.engine === e));
  if (view.limits.length === 0 && apart.length === 0) return null;
  const usedBy = (engine: string): string | null => {
    if (view.bots === null) return null;
    const names = view.bots.get(engine) ?? [];
    if (names.length === 0) return t('usageLimitNoBots');
    const shown = names.slice(0, BOTS_SHOWN).join(', ');
    return names.length > BOTS_SHOWN ? fillTemplate(t('usageLimitBotsMore'), { names: shown, n: String(names.length - BOTS_SHOWN) }) : shown;
  };
  return (
    <div role="group" aria-labelledby={titleId} className="limits">
      <h3 id={titleId} className="sr-only">
        {t('usagePlansTitle')}
      </h3>
      {view.limits.map((limit) => {
        const label = windowName(limit.windowMins);
        const mine = units.filter((u) => u.engine === limit.engine);
        return (
          <LimitGroup
            key={limit.id}
            name={limit.name}
            detail={usedBy(limit.engine) ?? limit.planName}
            state={limit.state}
          >
            <LimitRow
              label={label}
              meterLabel={fillTemplate(t('usageLimitMeter'), { plan: limit.name, window: label })}
              percent={limit.state === 'signedOut' ? null : limit.percent}
              near={limit.state === 'near' || limit.state === 'full'}
              text={view.missing === 'plans' && limit.state === 'unknown' ? t('usageLimitUnread') : limitText(limit, now, calendar)}
            />
            {mine.length > 0 && (
              <p className="limit-units" data-plan-units>
                {fillTemplate(t('usageLimitUnits'), { units: planUnitsText(mine) })}
              </p>
            )}
          </LimitGroup>
        );
      })}
      {apart.map((engine) => (
        <LimitGroup key={engine} name={engineName(engine)} detail={usedBy(engine)} state="unknown">
          <LimitRow label={t('kpiToday')} meterLabel="" percent={null} near={false} text={planUnitsText(units.filter((u) => u.engine === engine))} />
        </LimitGroup>
      ))}
      <p className="limits-note">
        {t('usagePlansNote')}
        {view.accountCount > 1 && view.settings && <> {t(view.settings.askBeforeSwitch ? 'usageLimitSwitchAsk' : 'usageLimitSwitch')}</>}
      </p>
    </div>
  );
}
