import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { BridgeChannel, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { GroupTabs } from '../states/GroupTabs';
import { useCalendarSetting } from '../usage/calendar';
import { setMotionStill, useMotionStill } from '../motion/motionSetting';
import { YesRulesSection } from '../approval/YesRulesSection';
import { PhoneSection } from '../connections/PhoneSection';
import { SlackSection } from '../connections/SlackSection';
import { TelegramSection } from '../connections/TelegramSection';
import { OwnServerSection } from '../connections/OwnServerSection';
import { BriefSection } from '../brief/BriefSection';
import { AskBarSection } from '../askbar/AskBarSection';
import { BotToBotSection } from '../rooms/BotToBotSection';
import { NotificationsSection } from './NotificationsSection';
import { BackgroundSection } from './BackgroundSection';
import { BotSessionsSection } from './BotSessionsSection';
import { VoiceSection } from './VoiceSection';
import { ModelApisSection } from './ModelApisSection';
import { MachinesSection } from './MachinesSection';
import { ArchivedChats } from './ArchivedChats';
import { KeysSection } from './KeysSection';
import { PictureMakerSection } from './PictureMakerSection';
import { ReadAloudSection } from './ReadAloudSection';
import { ResearchKeySection } from './ResearchKeySection';
import { SavedKeysSection } from './SavedKeysSection';
import { useShownPart, type SettingsSpot } from './shownPart';
import { StepsSection } from './StepsSection';
import { CHAT_READY } from '../chat/ready';
import { NeverRulesSection } from '../godmode/NeverRulesSection';
import { PastSessionsSection } from '../godmode/PastSessionsSection';
import { GOD_READY } from '../godmode/ready';
import { RESEARCH_READY } from '../research/ready';
import { UpdatesSection } from './UpdatesSection';
import { LearnedSection } from './LearnedSection';
import { AccountsSection } from '../accounts/AccountsSection';
import { ViewHead } from '../states/ViewHead';

export const SETTINGS_GROUPS = ['general', 'notify', 'ask', 'bots', 'learn', 'accounts', 'reach', 'machines'] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

const GROUP_NAME: Readonly<Record<SettingsGroup, MessageKey>> = {
  general: 'settingsGroupGeneral',
  notify: 'settingsGroupNotify',
  ask: 'settingsGroupAsk',
  bots: 'settingsGroupBots',
  learn: 'settingsGroupLearn',
  accounts: 'settingsGroupAccounts',
  reach: 'settingsGroupReach',
  machines: 'settingsGroupMachines',
};

/** Groups made only of parts that hide themselves where main has no such setting: without one, no name in the list. */
const NEEDS_ONE_OF: Readonly<Partial<Record<SettingsGroup, readonly BridgeChannel[]>>> = {
  notify: ['settings.getNotifications', 'brief.get'],
  ask: ['askBar.get', 'voice.status'],
  learn: ['learn.list'],
};

/**
 * P12-F3: one place for how Majarra behaves. The groups stand in a list beside the one that is open,
 * from what everybody sets to what few people do. Each part saves on its own; Esc goes back to the
 * conversation.
 */
export function SettingsScreen({
  bridge,
  onClose,
  onShowBrief,
  onOpenSkills,
  startOn,
  showAt,
}: {
  bridge: MajarraBridge;
  onClose: () => void;
  /** Open Home with today's brief once "Show today's brief" made it. */
  onShowBrief?: () => void;
  /** Dec 17 tidy-up: skills are listed in the Skills pop-up; What Majarra learned links there. */
  onOpenSkills?: () => void;
  /** The group to open on; the first without one. */
  startOn?: SettingsGroup | undefined;
  /** The part or rule of that group it was opened for. */
  showAt?: SettingsSpot | undefined;
}) {
  const t = useT();
  const titleId = useId();
  const lookId = useId();
  const hijriHintId = useId();
  const motionHintId = useId();
  const motionStill = useMotionStill();
  const [calendar, setCalendar] = useCalendarSetting();
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = useRef<HTMLElement>(null);
  const groups = SETTINGS_GROUPS.filter((g) => NEEDS_ONE_OF[g]?.some((c) => bridge.channels.includes(c)) ?? true);

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useShownPart(screen, showAt);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const panels: Readonly<Record<SettingsGroup, ReactNode>> = {
    general: (
      <>
        <section className="phone settings-look" aria-labelledby={lookId}>
          <div className="catalogue-head">
            <h3 id={lookId} className="catalogue-title">
              {t('settingsLook')}
            </h3>
          </div>
          <label className="memory-check settings-hijri">
            <input
              type="checkbox"
              role="switch"
              checked={calendar === 'hijri'}
              aria-describedby={hijriHintId}
              onChange={(e) => setCalendar(e.target.checked ? 'hijri' : 'gregory')}
            />
            <span>{t('usageHijri')}</span>
          </label>
          <p id={hijriHintId} className="field-hint">
            {t('settingsHijriHint')}
          </p>
          {/* STYLE.md §5: the in-app way to hold every animation still, as the OS setting does. */}
          <label className="memory-check settings-motion">
            <input
              type="checkbox"
              role="switch"
              checked={motionStill}
              aria-describedby={motionHintId}
              onChange={(e) => setMotionStill(e.target.checked)}
            />
            <span>{t('settingsReduceMotion')}</span>
          </label>
          <p id={motionHintId} className="field-hint">
            {t('settingsReduceMotionHint')}
          </p>
        </section>
        {CHAT_READY && <KeysSection />}
        {CHAT_READY && <StepsSection />}
        {CHAT_READY && <ArchivedChats bridge={bridge} />}
        <BackgroundSection bridge={bridge} />
        <UpdatesSection bridge={bridge} />
      </>
    ),
    notify: (
      <>
        <NotificationsSection bridge={bridge} />
        <BriefSection bridge={bridge} {...(onShowBrief ? { onShown: onShowBrief } : {})} />
      </>
    ),
    ask: (
      <>
        <AskBarSection bridge={bridge} />
        <VoiceSection bridge={bridge} />
        {RESEARCH_READY && <ReadAloudSection bridge={bridge} />}
      </>
    ),
    bots: (
      <>
        <YesRulesSection bridge={bridge} />
        {GOD_READY && <NeverRulesSection bridge={bridge} />}
        <SavedKeysSection bridge={bridge} />
        <BotToBotSection bridge={bridge} />
        <BotSessionsSection bridge={bridge} />
        {GOD_READY && <PastSessionsSection bridge={bridge} />}
      </>
    ),
    learn: <LearnedSection bridge={bridge} {...(onOpenSkills ? { onOpenSkills } : {})} />,
    // Plans sign in first (owner, 2026-12-17); keys paid by use stay folded at the end (owner, 2026-12-19).
    accounts: (
      <>
        <AccountsSection bridge={bridge} />
        {RESEARCH_READY && <ResearchKeySection bridge={bridge} />}
        {RESEARCH_READY && <PictureMakerSection bridge={bridge} />}
        <ModelApisSection bridge={bridge} />
      </>
    ),
    reach: (
      <>
        <PhoneSection bridge={bridge} />
        <SlackSection bridge={bridge} />
        <TelegramSection bridge={bridge} />
      </>
    ),
    machines: (
      <>
        <MachinesSection bridge={bridge} />
        <OwnServerSection bridge={bridge} />
      </>
    ),
  };

  return (
    <section ref={screen} className="connections settings-screen" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <ViewHead titleId={titleId} title={t('settingsTitle')} intro={t('settingsIntro')} headingRef={heading} onBack={onClose} />

      <GroupTabs
        side
        first={startOn}
        groups={groups}
        names={GROUP_NAME}
        label={t('settingsGroups')}
        panels={panels}
        // Chosen from far down a long group, the next one starts at its top.
        onSelect={() => screen.current?.scrollIntoView?.({ block: 'start' })}
      />
    </section>
  );
}
