import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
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

/**
 * P12-F3: one place for how Majarra behaves: language, notifications, working in the background
 * (P5-B6), what needs a yes, the phone, the morning brief, the ask bar, bots talking to each
 * other, the sites the bots stay signed in to and checking for a new version. Each section saves on its own; Esc goes back to the
 * conversation.
 */
export function SettingsScreen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const t = useT();
  const titleId = useId();
  const languageId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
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

      <LearnedSection bridge={bridge} />

      <YesRulesSection bridge={bridge} />

      <PhoneSection bridge={bridge} />

      <SlackSection bridge={bridge} />

      <TelegramSection bridge={bridge} />

      <OwnServerSection bridge={bridge} />

      <BriefSection bridge={bridge} />

      <AskBarSection bridge={bridge} />

      <VoiceSection bridge={bridge} />

      <ModelApisSection bridge={bridge} />

      <BotToBotSection bridge={bridge} />

      <BotSessionsSection bridge={bridge} />

      <UpdatesSection bridge={bridge} />
    </section>
  );
}
