import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { PixelIcon } from '../sprites';
import { GroupTabs } from '../states/GroupTabs';
import { LanguageSwitch } from '../LanguageSwitch';
import type { Theme } from '../theme';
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
import { DevinSection } from './DevinSection';
import { MachinesSection } from './MachinesSection';
import { UpdatesSection } from './UpdatesSection';
import { LearnedSection } from './LearnedSection';
import { AccountsSection } from '../accounts/AccountsSection';

export const SETTINGS_GROUPS = ['general', 'bots', 'accounts', 'reach', 'advanced'] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

const GROUP_NAME: Readonly<Record<SettingsGroup, MessageKey>> = {
  general: 'settingsGroupGeneral',
  bots: 'settingsGroupBots',
  accounts: 'settingsGroupAccounts',
  reach: 'settingsGroupReach',
  advanced: 'settingsGroupAdvanced',
};

/**
 * P12-F3: one place for how Majarra behaves, in five groups so personal and technical settings
 * do not mix: General (language, notifications, background, brief, ask bar, voice), Bots and
 * safety (what needs a yes, what they learned, bots talking to each other, sites they stay signed
 * in to), Accounts (the AI accounts in order, their limits and switching), Phone and chat apps
 * (phone, Slack, Telegram) and Advanced (model APIs, machines, your own server, updates). Each
 * section saves on its own; Esc goes back to the conversation.
 */
export function SettingsScreen({
  bridge,
  onClose,
  theme,
  onToggleTheme,
  onShowBrief,
  onOpenSkills,
}: {
  bridge: MajarraBridge;
  onClose: () => void;
  /** The app's theme; without it (the screen on its own) the switch is left out. */
  theme?: Theme;
  onToggleTheme?: () => void;
  /** Open Home with today's brief once "Show today's brief" made it. */
  onShowBrief?: () => void;
  /** Dec 17 tidy-up: skills are listed in the Skills pop-up; What Majarra learned links there. */
  onOpenSkills?: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const languageId = useId();
  const hijriHintId = useId();
  const motionHintId = useId();
  const motionStill = useMotionStill();
  const [calendar, setCalendar] = useCalendarSetting();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const panels: Readonly<Record<SettingsGroup, ReactNode>> = {
    general: (
      <>
        <section className="phone settings-language" aria-labelledby={languageId}>
          <div className="catalogue-head">
            <h3 id={languageId} className="catalogue-title">
              {t('settingsLanguageDates')}
            </h3>
          </div>
          <LanguageSwitch />
          {theme !== undefined && onToggleTheme && (
            <label className="memory-check settings-theme">
              <input type="checkbox" role="switch" checked={theme === 'light'} onChange={() => onToggleTheme()} />
              <span>{t('lightMode')}</span>
            </label>
          )}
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
        <NotificationsSection bridge={bridge} />
        <BackgroundSection bridge={bridge} />
        <BriefSection bridge={bridge} {...(onShowBrief ? { onShown: onShowBrief } : {})} />
        <AskBarSection bridge={bridge} />
        <VoiceSection bridge={bridge} />
      </>
    ),
    bots: (
      <>
        <YesRulesSection bridge={bridge} />
        <LearnedSection bridge={bridge} {...(onOpenSkills ? { onOpenSkills } : {})} />
        <BotToBotSection bridge={bridge} />
        <BotSessionsSection bridge={bridge} />
      </>
    ),
    // Accounts and handover (owner, 2026-12-17): the order, limits and switches.
    accounts: <AccountsSection bridge={bridge} />,
    reach: (
      <>
        <PhoneSection bridge={bridge} />
        <SlackSection bridge={bridge} />
        <TelegramSection bridge={bridge} />
      </>
    ),
    advanced: (
      <>
        <ModelApisSection bridge={bridge} />
        <DevinSection bridge={bridge} />
        <MachinesSection bridge={bridge} />
        <OwnServerSection bridge={bridge} />
        <UpdatesSection bridge={bridge} />
      </>
    ),
  };

  return (
    <section className="connections settings-screen" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="connections-head">
        <div className="connections-head-words">
          <h2 id={titleId} className="connections-title" ref={heading} tabIndex={-1}>
            {t('settingsTitle')}
          </h2>
          <p className="sand small">{t('settingsIntro')}</p>
        </div>
        <button type="button" className="btn btn-ghost connections-back" onClick={onClose} aria-keyshortcuts="Escape">
          <PixelIcon name="chevron" scale={2} className="connections-back-mark" />
          {t('connBack')}
        </button>
      </header>

      <GroupTabs groups={SETTINGS_GROUPS} names={GROUP_NAME} label={t('settingsGroups')} panels={panels} />
    </section>
  );
}
