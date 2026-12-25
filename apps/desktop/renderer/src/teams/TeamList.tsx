import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { LoadError } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { ViewHead } from '../states/ViewHead';
import { importTeamPack, openTeamChat } from './api';
import { TEAM_PACK_TEXT_MAX, type ModelTeamView, type TeamDraft } from './model';
import { roleName } from './roleWords';
import { PRESET_TEXT, TEAM_PRESETS, sidekickOf, stepsOf, type TeamPreset } from './teamDraft';
import { TeamLine } from './TeamLine';

const IMPORT_ERROR: Readonly<Record<string, MessageKey>> = { PACK_SECRET: 'teamImportSecret', TEAMS_FULL: 'teamErrorFull', NOT_FOUND: 'teamErrorGone' };

interface TeamListProps {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  /** null while they are read. */
  teams: readonly ModelTeamView[] | null;
  failed: boolean;
  onRetry: () => void;
  /** What was changed and not saved, by its key. */
  parked: readonly { key: string; draft: TeamDraft }[];
  onDrop: (key: string) => void;
  /** The one just thrown away, and the way to have it back. */
  dropped: TeamDraft | null;
  onBringBack: () => void;
  preset: (preset: TeamPreset) => TeamDraft;
  /** The key of what the person comes back from: its row takes the focus. */
  from: string | null;
  onOpen: (team: ModelTeamView) => void;
  onGoOn: (key: string) => void;
  onStart: (draft: TeamDraft | null) => void;
  onImported: (team: ModelTeamView) => void;
  onStarted: (threadIds: readonly string[]) => void;
  onClose: () => void;
}

/** The person's teams, each one press from a chat, then the ready-made ones to start from. */
export function TeamList({ bridge, bots, teams, failed, onRetry, parked, onDrop, dropped, onBringBack, preset, from, onOpen, onGoOn, onStart, onImported, onStarted, onClose }: TeamListProps) {
  const t = useT();
  const id = useId();
  const page = useRef<HTMLElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<MessageKey | null>(null);
  const alive = useRef(true);
  const [start] = useState(from);
  useEffect(() => {
    alive.current = true;
    const row = start === null ? null : page.current?.querySelector<HTMLElement>(`[data-focus="${start}"]`);
    (row ?? page.current?.querySelector<HTMLElement>('[data-focus="title"]'))?.focus();
    return () => {
      alive.current = false;
    };
  }, [start]);

  // The button pressed is gone with its row: the keyboard goes on from Undo, and from the row that came back.
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    page.current?.querySelector<HTMLElement>(dropped ? '[data-focus="undo"]' : '.team-parked > li:last-child > .row')?.focus();
  }, [dropped]);

  const openChat = async (team: ModelTeamView) => {
    if (busy !== null) return;
    setBusy(team.id);
    const chat = await openTeamChat(bridge, team);
    if (!alive.current) return;
    setBusy(null);
    if (chat.ok) onStarted([chat.value]);
    else setNote(chat.code === 'NOT_FOUND' ? 'teamErrorGone' : 'teamErrorRun');
  };
  const bring = async () => {
    if (text === null || text.trim() === '' || busy !== null) return;
    setBusy('pack');
    const made = await importTeamPack(bridge, text, bots[0]?.id ?? '');
    if (!alive.current) return;
    setBusy(null);
    if (made.ok) onImported(made.value);
    else setNote(IMPORT_ERROR[made.code] ?? 'teamImportInvalid');
  };
  const closePack = () => {
    setText(null);
    setNote(null);
    page.current?.querySelector<HTMLElement>('[data-focus="import"]')?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (text !== null) closePack();
    else onClose();
  };
  /** "Planner, then Builder and Writer, then Reviewer". */
  const inWords = (draft: Pick<ModelTeamView, 'roles'> | TeamDraft): string =>
    stepsOf<ModelTeamView['roles'][number] | TeamDraft['roles'][number]>(draft.roles)
      .map((step) => step.map((r) => roleName(t, r)).join(` ${t('teamLineAnd')} `))
      .join(t('teamLineThen'));
  const line = (draft: Pick<ModelTeamView, 'roles' | 'botId'> | TeamDraft): ReactNode => <TeamLine roles={draft.roles} botId={draft.botId} bots={bots} />;
  const nameOf = (draft: TeamDraft): string => draft.name.trim() || t('teamNew');
  const about = (draft: Pick<ModelTeamView, 'roles'> | TeamDraft): string => {
    const helper = sidekickOf(draft.roles as TeamDraft['roles']);
    return helper ? fillTemplate(t('teamWithSidekick'), { steps: inWords(draft), sidekick: roleName(t, helper) }) : inWords(draft);
  };

  return (
    <section ref={page} className="view team-list" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <ViewHead
        titleId={`${id}-title`}
        title={t('teamTitle')}
        intro={t('teamIntro')}
        onBack={onClose}
        actions={
          <>
            <button type="button" className="btn btn-quiet" data-focus="import" aria-expanded={text !== null} onClick={() => (text === null ? setText('') : closePack())}>
              {t('teamImport')}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onStart(null)}>
              <LineIcon name="plus" size={16} />
              {t('teamNew')}
            </button>
          </>
        }
      />
      {note !== null && (
        <SuhailNote>
          <p className="suhail-note-text">{t(note)}</p>
        </SuhailNote>
      )}
      {text !== null && (
        <div className="team-pack">
          <label htmlFor={`${id}-pack`} className="field-label">
            {t('teamImportText')}
          </label>
          <textarea
            id={`${id}-pack`}
            className="field team-pack-text"
            rows={6}
            autoFocus
            maxLength={TEAM_PACK_TEXT_MAX}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote(null);
            }}
          />
          <button type="button" className="btn btn-small" aria-disabled={busy !== null || text.trim() === '' || undefined} onClick={() => void bring()}>
            {t('teamImportGo')}
          </button>
        </div>
      )}
      {parked.length > 0 && (
        <ul className="rows team-parked" aria-label={t('teamUnsaved')}>
          {parked.map(({ key, draft }) => (
            <li key={key} className="team-parked-row">
              <button type="button" className="row" data-focus={key} onClick={() => onGoOn(key)}>
                <LineIcon name="edit" size={16} />
                <span className="row-text">{fillTemplate(t('teamGoOn'), { name: nameOf(draft) })}</span>
                <span className="row-end">{t('teamUnsaved')}</span>
              </button>
              <button
                type="button"
                className="btn btn-icon"
                aria-label={fillTemplate(t('teamDrop'), { name: nameOf(draft) })}
                title={fillTemplate(t('teamDrop'), { name: nameOf(draft) })}
                onClick={() => onDrop(key)}
              >
                <LineIcon name="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="team-say" role="status">
        {dropped && (
          <div className="team-say-bar">
            <p dir="auto">{fillTemplate(t('teamDropped'), { name: nameOf(dropped) })}</p>
            <button type="button" className="btn btn-small" data-focus="undo" onClick={onBringBack}>
              {t('teamUndo')}
            </button>
          </div>
        )}
      </div>
      {failed && <LoadError onRetry={onRetry}>{t('teamErrorList')}</LoadError>}
      {teams !== null && teams.length > 0 && (
        <section className="team-own" aria-labelledby={`${id}-own`}>
          <h3 id={`${id}-own`}>{t('teamSaved')}</h3>
          <ul>
            {teams.map((team) => (
              <li key={team.id} className="team-own-row">
                <button type="button" className="team-own-open" data-focus={team.id} aria-describedby={`${id}-${team.id}`} onClick={() => onOpen(team)}>
                  {line(team)}
                  <span className="team-own-text">
                    <b dir="auto">{team.name}</b>
                    <small id={`${id}-${team.id}`} aria-hidden="true">
                      {about(team)}
                    </small>
                  </span>
                </button>
                <button type="button" className="btn" aria-label={fillTemplate(t('teamUseNamed'), { name: team.name })} aria-disabled={busy !== null || undefined} onClick={() => void openChat(team)}>
                  <LineIcon name="chat" size={16} />
                  {t(busy === team.id ? 'teamOpening' : 'teamUseChat')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="team-ready" aria-labelledby={`${id}-ready`}>
        <h3 id={`${id}-ready`}>{t('teamReady')}</h3>
        <ul>
          {TEAM_PRESETS.map((p) => {
            const draft = preset(p);
            return (
              <li key={p}>
                <button type="button" className="team-card" aria-describedby={`${id}-${p}`} onClick={() => onStart(draft)}>
                  {line(draft)}
                  <b>{t(PRESET_TEXT[p].name)}</b>
                  <small id={`${id}-${p}`} aria-hidden="true">
                    {t(PRESET_TEXT[p].about)}
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
