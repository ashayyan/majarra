import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import type { TodayUsage } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { GroupTabs } from '../states/GroupTabs';
import { Skeleton } from '../states/Skeleton';
import { ActivityBlock, readRuns } from './ActivityBlock';
import { fetchUsageSeries, USAGE_RANGE_DEFAULT, type UsageRange, type UsageSeriesDayView } from './api';
import { BotUsage } from './BotUsage';
import { CalendarContext, useCalendarSetting } from './calendar';
import { todayKey } from './format';
import { limitLead } from './limits';
import { MoneyBlock } from './MoneyBlock';
import { PlanLimits, readLimits } from './PlanLimits';
import { PlanValueBlock } from './PlanValueBlock';
import { TokenSavingsBlock } from './TokenSavingsBlock';
import { useLedger } from './useLedger';

interface UsageScreenProps {
  bridge: MajarraBridge;
  /** Today's live totals, the same numbers the header shows. */
  today: TodayUsage;
  /** Back to the chat (the button, or Esc anywhere in the screen). */
  onClose: () => void;
}

export const USAGE_GROUPS = ['activity', 'bots', 'savings'] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

const GROUP_NAME: Readonly<Record<UsageGroup, MessageKey>> = {
  activity: 'usageGroupActivity',
  bots: 'usageGroupBots',
  savings: 'usageGroupSavings',
};

/**
 * How much room is left: one sentence, then each plan's window with its bar and when it starts
 * over. Money comes after it, in a section of its own, and only for engines that run on an API key.
 * What the bots did, bot by bot figures, and ways to spare a plan are one tab each below.
 */
export function UsageScreen({ bridge, today, onClose }: UsageScreenProps) {
  const t = useT();
  const titleId = useId();
  const [calendar] = useCalendarSetting();
  const limits = useLedger(bridge, readLimits);
  const recent = useLedger(bridge, readRecent);
  // One read of the runs, for the day's list and for each bot's share of a key's cost.
  const runs = useLedger(bridge, readRuns);
  const [range, setRange] = useState<UsageRange>(USAGE_RANGE_DEFAULT);
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from the header or the palette: start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      onClose();
    }
  };

  const view = limits.state.status === 'ready' ? limits.state.value : null;
  const failed = limits.state.status === 'error' || (view !== null && view.missing !== null);
  // With a part unread, "no plans yet" or "nothing reported" would be a guess.
  const known = view !== null && (view.missing === null || view.limits.some((l) => l.percent !== null));
  const lead = known ? limitLead(view.limits, view.at, calendar) : null;
  const days = recent.state.status === 'ready' ? recent.state.value : null;
  const quiet = days !== null && days.every((d) => d.runs === 0 && d.tokens === 0);

  const panels: Readonly<Record<UsageGroup, ReactNode>> = {
    activity: <ActivityBlock bridge={bridge} range={range} onRange={setRange} runs={runs} />,
    bots: <BotUsage bridge={bridge} days={range} />,
    savings: (
      <>
        <TokenSavingsBlock bridge={bridge} />
        <PlanValueBlock bridge={bridge} today={today} />
      </>
    ),
  };

  return (
    <CalendarContext.Provider value={calendar}>
      <section className="view usage" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="sr-only" ref={heading} tabIndex={-1}>
          {t('usageTitle')}
        </h2>
        <header className="view-head usage-head">
          <div className="usage-lead" aria-live="polite">
            <p className="usage-lead-title">
              {lead?.title ?? t(failed ? 'usagePlansError' : 'usageLeadLoading')}
            </p>
            {lead && <p>{lead.line}</p>}
            {failed && (
              <div className="usage-retry">
                {lead && <p>{t(view?.missing === 'accounts' ? 'usageAccountsUnread' : 'usagePlansUnread')}</p>}
                <button type="button" className="btn" onClick={limits.reload}>
                  {t('usageRetry')}
                </button>
              </div>
            )}
          </div>
          <button type="button" className="btn btn-quiet usage-back" onClick={onClose} aria-keyshortcuts="Escape">
            <LineIcon name="chevron" className="usage-back-mark" />
            {t('usageBack')}
          </button>
        </header>

        {limits.state.status === 'loading' && <Skeleton variant="list" />}
        {view && <PlanLimits view={view} units={today.planUnits ?? []} />}

        <MoneyBlock bridge={bridge} keys={view?.keys ?? []} today={today} todayDay={days?.at(-1)?.day ?? todayKey()} runs={runs} />

        {quiet ? (
          <>
            <section className="view-part usage-empty">
              <h3>{t('usageEmptyTitle')}</h3>
              <p className="usage-part-line">{t('usageEmptyHint')}</p>
            </section>
            <TokenSavingsBlock bridge={bridge} />
          </>
        ) : (
          <div className="usage-groups">
            <GroupTabs groups={USAGE_GROUPS} names={GROUP_NAME} label={t('usageGroups')} panels={panels} />
          </div>
        )}
      </section>
    </CalendarContext.Provider>
  );
}

/** Whether anything ran lately, and which day main calls today. */
const readRecent = (bridge: MajarraBridge): Promise<readonly UsageSeriesDayView[] | null> => fetchUsageSeries(bridge, 90);
