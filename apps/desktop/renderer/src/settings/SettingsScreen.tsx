import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { LOCALE_DIR, useLocale, useT, type MessageKey } from '../i18n';
import { PixelIcon } from '../sprites';
import { LanguageSwitch } from '../LanguageSwitch';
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
import { UpdatesSection } from './UpdatesSection';
import { LearnedSection } from './LearnedSection';

export const SETTINGS_GROUPS = ['general', 'bots', 'reach', 'advanced'] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

const GROUP_NAME: Readonly<Record<SettingsGroup, MessageKey>> = {
  general: 'settingsGroupGeneral',
  bots: 'settingsGroupBots',
  reach: 'settingsGroupReach',
  advanced: 'settingsGroupAdvanced',
};

/**
 * P12-F3: one place for how Majarra behaves, in four groups so personal and technical settings
 * do not mix: General (language, notifications, background, brief, ask bar, voice), Bots and
 * safety (what needs a yes, what they learned, bots talking to each other, sites they stay signed
 * in to), Phone and chat apps (phone, Slack, Telegram) and Advanced (model APIs, updates). Each
 * section saves on its own; Esc goes back to the conversation.
 */
export function SettingsScreen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const languageId = useId();
  const panelId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const tabs = useRef(new Map<SettingsGroup, HTMLButtonElement>());
  const [group, setGroup] = useState<SettingsGroup>('general');

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = LOCALE_DIR[locale] === 'rtl';
    const at = SETTINGS_GROUPS.indexOf(group);
    const count = SETTINGS_GROUPS.length;
    const to: Record<string, number> = {
      [rtl ? 'ArrowLeft' : 'ArrowRight']: (at + 1) % count,
      [rtl ? 'ArrowRight' : 'ArrowLeft']: (at - 1 + count) % count,
      Home: 0,
      End: count - 1,
    };
    const index = to[e.key];
    const next = index === undefined ? undefined : SETTINGS_GROUPS[index];
    if (next === undefined) return;
    e.preventDefault();
    setGroup(next);
    tabs.current.get(next)?.focus();
  };

  const panels: Readonly<Record<SettingsGroup, ReactNode>> = {
    general: (
      <>
        <section className="phone settings-language" aria-labelledby={languageId}>
          <div className="catalogue-head">
            <h3 id={languageId} className="catalogue-title">
              {t('language')}
            </h3>
          </div>
          <LanguageSwitch />
        </section>
        <NotificationsSection bridge={bridge} />
        <BackgroundSection bridge={bridge} />
        <BriefSection bridge={bridge} />
        <AskBarSection bridge={bridge} />
        <VoiceSection bridge={bridge} />
      </>
    ),
    bots: (
      <>
        <YesRulesSection bridge={bridge} />
        <LearnedSection bridge={bridge} />
        <BotToBotSection bridge={bridge} />
        <BotSessionsSection bridge={bridge} />
      </>
    ),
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

      <div role="tablist" aria-label={t('settingsGroups')} className="settings-tabs" onKeyDown={onTabKey}>
        {SETTINGS_GROUPS.map((g) => (
          <button
            key={g}
            ref={(node) => {
              if (node) tabs.current.set(g, node);
              else tabs.current.delete(g);
            }}
            type="button"
            role="tab"
            id={`${panelId}-tab-${g}`}
            className="settings-tab"
            aria-selected={group === g}
            aria-controls={`${panelId}-${g}`}
            tabIndex={group === g ? 0 : -1}
            onClick={() => setGroup(g)}
          >
            {t(GROUP_NAME[g])}
          </button>
        ))}
      </div>

      {/* Every group stays mounted, so a draft in one survives a visit to another. */}
      {SETTINGS_GROUPS.map((g) => (
        <div
          key={g}
          id={`${panelId}-${g}`}
          role="tabpanel"
          aria-labelledby={`${panelId}-tab-${g}`}
          className="settings-panel"
          data-settings-group={g}
          hidden={group !== g}
        >
          {panels[g]}
        </div>
      ))}
    </section>
  );
}
