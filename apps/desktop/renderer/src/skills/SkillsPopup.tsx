import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { useReducedMotion } from '../motion/reducedMotion';
import { InstallSkills } from './InstallSkills';
import { LearnedSkills } from './LearnedSkills';

export type SkillsTab = 'learned' | 'install';
const TABS: readonly SkillsTab[] = ['learned', 'install'];
const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]';

interface SkillsPopupProps {
  bridge: MajarraBridge;
  /** The open chat's bot: its own skills show beside the shared ones. null: shared skills only. */
  botId: string | null;
  /** "Use in this chat": the composer gets the skill's `/name`. Left out where there is no chat. */
  onUse?: ((name: string) => void) | undefined;
  onClose: () => void;
  initialTab?: SkillsTab;
}

/**
 * The skills pop-up: one dialog opened from the composer's
 * Skills button, `/skills`, or the palette. Two tabs: Learned (skills Majarra grew from chats with
 * this person and the ones they added, with suggested ones on top) and Install (a starter, one they
 * write, or a SKILL.md they pick, shown in full before it is kept). Esc closes, Tab stays inside,
 * and focus goes back to what opened it; "Use in this chat" hands focus to the composer instead.
 */
export function SkillsPopup({ bridge, botId, onUse, onClose, initialTab = 'learned' }: SkillsPopupProps) {
  const t = useT();
  const still = useReducedMotion();
  const titleId = useId();
  const tabIds = { learned: useId(), install: useId() };
  const panelId = useId();
  const [tab, setTab] = useState<SkillsTab>(initialTab);
  const sheet = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<SkillsTab, HTMLButtonElement | null>>({ learned: null, install: null });
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    tabRefs.current[initialTab]?.focus();
    // Only on open: the opener is whatever had focus then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    opener.current?.focus();
    onClose();
  };
  const use = onUse
    ? (name: string) => {
        // The composer takes focus; the opener does not get it back.
        onUse(name);
      }
    : undefined;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      // Handled here: the app keymap must not see it too (Esc would cancel a run).
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter((el) => el.tabIndex >= 0);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !sheet.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // Tabs: arrows move and select (two tabs, so either arrow goes to the other), Home and End too.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.indexOf(tab);
    let next: SkillsTab | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length] ?? null;
    else if (e.key === 'Home') next = TABS[0] ?? null;
    else if (e.key === 'End') next = TABS.at(-1) ?? null;
    if (next === null) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return createPortal(
    <div className="sheet-layer">
      <div className="sheet-veil" data-testid="skills-scrim" data-motion={still ? 'still' : undefined} onClick={close} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="sheet skills-dialog"
        data-motion={still ? 'still' : 'ease'}
        onKeyDown={onKeyDown}
      >
        <header className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            {t('skillsPopupTitle')}
          </h2>
          <button type="button" className="btn btn-small" onClick={close}>
            {t('skillsPopupClose')}
          </button>
        </header>
        <div role="tablist" aria-label={t('skillsPopupTabs')} className="tabs skills-tabs" onKeyDown={onTabKey}>
          {TABS.map((id) => (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              id={tabIds[id]}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={panelId}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
            >
              {t(id === 'learned' ? 'skillsTabLearned' : 'skillsTabInstall')}
            </button>
          ))}
        </div>
        <div id={panelId} role="tabpanel" aria-labelledby={tabIds[tab]} className="sheet-body">
          {tab === 'learned' ? (
            <LearnedSkills
              bridge={bridge}
              botId={botId}
              onUse={use}
              onAdd={() => {
                setTab('install');
                tabRefs.current.install?.focus();
              }}
            />
          ) : (
            <InstallSkills bridge={bridge} onUse={use} />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
