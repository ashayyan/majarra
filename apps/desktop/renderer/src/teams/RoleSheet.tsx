import { useId } from 'react';
import type { BotSummary } from '../bridge';
import { capsRole } from '../bots/draft';
import { capWords, describe, KeptCap, NameField } from '../bots/editorFields';
import { Choice, ChoiceCheck, EditorPart, EditorSheet, FieldCount, useSheetFocus } from '../bots/EditorSheet';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { readyEngines, type EngineFacts } from './engineFacts';
import { EnginePick } from './EnginePick';
import { KIND_TEXT, TEAM_MINUTES_MAX, TEAM_PART_MAX, TEAM_ROLE_KINDS, TEAM_ROLE_LABEL_MAX, roleProblems, withEngine, withKind, type TeamRoleDraft, type TeamRoleKind } from './model';
import { PART_TEXT, PROBLEM_TEXT, roleName, type RoleNote } from './roleWords';

const BACKUPS_MAX = 2;
const SEND_BACKS = [1, 2, 3, 4, 5] as const;

interface RoleSheetProps {
  role: TeamRoleDraft;
  /** The bot the whole team works as. */
  teamBot: BotSummary | undefined;
  bots: readonly BotSummary[];
  facts: EngineFacts;
  note: RoleNote | null;
  /** The field to start in. */
  start: string;
  tried: boolean;
  estimate: string | undefined;
  /** Changes of the same field, one after another, are one step to undo. */
  onChange: (next: (r: TeamRoleDraft) => TeamRoleDraft, field: string) => void;
  onRemove: (() => void) | undefined;
  onClose: () => void;
}

/** Everything about one role. It changes the team as it is typed; Undo on the team's page takes it back. */
export function RoleSheet({ role, teamBot, bots, facts, note, start, tried, estimate, onChange, onRemove, onClose }: RoleSheetProps) {
  const t = useT();
  const id = useId();
  const { sheet, giveBack, focusOn } = useSheetFocus(start, '[data-focus="add"]');
  const name = roleName(t, role);
  const wrong = tried ? roleProblems(role) : [];
  const own = bots.find((b) => b.id === role.botId);
  const cap = Number(role.cap.replace(',', '.'));
  const close = () => {
    onClose();
    giveBack();
  };
  const setBackup = (at: number, next: Partial<TeamRoleDraft['backups'][number]>) =>
    onChange((r) => ({ ...r, backups: r.backups.map((b, i) => (i === at ? { ...b, ...next } : b)) }), `backup-${String(at)}`);
  /** The first ready engine the role does not use yet. */
  const spare = readyEngines(facts).find((e) => e !== role.engine && !role.backups.some((b) => b.engine === e));
  return (
    <EditorSheet
      sheet={sheet}
      titleId={`${id}-title`}
      title={<bdi>{name}</bdi>}
      veilId="role-veil"
      color={(own ?? teamBot)?.avatar ?? null}
      onSave={close}
      onClose={close}
      foot={
        <div className="editor-actions">
          <button type="submit" className="btn btn-primary">
            {t('teamRoleDone')}
          </button>
          {onRemove && (
            <button type="button" className="btn btn-bad" onClick={onRemove}>
              {t('teamRemove')}
            </button>
          )}
        </div>
      }
    >
      <NameField
        label={t('teamLabel')}
        placeholder={t(KIND_TEXT[role.kind])}
        value={role.label}
        max={TEAM_ROLE_LABEL_MAX}
        error={wrong.includes('labelBlank') ? t(PROBLEM_TEXT.labelBlank) : null}
        onChange={(label) => onChange((r) => ({ ...r, label }), 'label')}
      />
      <EditorPart id={`${id}-does`} title={t('teamPartTitle')}>
        {role.kind !== 'sidekick' && (
          <label className="field-group">
            <span className="field-label">{t('teamKind')}</span>
            <select className="field" value={role.kind} onChange={(e) => onChange((r) => withKind(r, e.target.value as TeamRoleKind), 'kind')}>
              {TEAM_ROLE_KINDS.filter((k) => k !== 'sidekick').map((k) => (
                <option key={k} value={k}>
                  {t(KIND_TEXT[k])}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="field-group">
          <label className="field-label" htmlFor={`${id}-part`}>
            {t('teamPart')}
          </label>
          <textarea
            id={`${id}-part`}
            className="field"
            dir="auto"
            rows={3}
            maxLength={TEAM_PART_MAX}
            placeholder={t(PART_TEXT[role.kind])}
            value={role.part ?? ''}
            aria-describedby={`${id}-part-hint ${id}-part-count`}
            onChange={(e) => onChange((r) => ({ ...r, part: e.target.value === '' ? null : e.target.value }), 'part')}
          />
          <div className="editor-under">
            <p id={`${id}-part-hint`} className="field-hint">
              {t('teamPartHint')}
            </p>
            <FieldCount id={`${id}-part-count`} text={fillTemplate(t('fieldCount'), { count: String(role.part?.length ?? 0), max: String(TEAM_PART_MAX) })} used={role.part?.length ?? 0} max={TEAM_PART_MAX} />
          </div>
        </div>
        {role.kind === 'reviewer' && role.stage !== 0 && (
          <fieldset className="field-group">
            <legend className="field-label">{t('teamSendBacks')}</legend>
            <div className="choices">
              {[null, ...SEND_BACKS].map((n) => (
                <Choice key={n ?? 0} name={`${id}-backs`} checked={(role.reviews?.sendBacks ?? null) === n} onChange={() => onChange((r) => ({ ...r, reviews: n === null ? null : { sendBacks: n } }), 'reviews')}>
                  {n === null ? t('teamSendBacksNever') : String(n)}
                </Choice>
              ))}
            </div>
          </fieldset>
        )}
      </EditorPart>

      <EditorPart id={`${id}-runs`} title={t('teamRunsOn')}>
        <div className="field-group team-sheet-pick">
          <EnginePick
            name={name}
            value={role}
            facts={facts}
            estimate={estimate}
            onEngine={(engine) => onChange((r) => withEngine(r, engine), 'engine')}
            onModel={(model) => onChange((r) => ({ ...r, model }), 'model')}
            onEffort={(effort) => onChange((r) => ({ ...r, effort }), 'effort')}
          />
          {note && (
            <p className="team-tile-note" data-tone={note.tone}>
              <LineIcon name={note.tone === 'hint' ? 'info' : 'warning'} size={16} />
              <span>{note.text}</span>
            </p>
          )}
        </div>
        <div className="field-group team-backups">
          <p className="field-label">{t('teamBackups')}</p>
          <p className="field-hint">{t('teamBackupsHint')}</p>
          {role.backups.map((b, i) => (
            <div key={i} className="team-backup">
              <EnginePick
                name={fillTemplate(t('teamBackupN'), { n: String(i + 1), role: name })}
                value={{ engine: b.engine, model: b.model ?? '', effort: null }}
                facts={facts}
                focusKey={`backup-${String(i)}`}
                onEngine={(engine) => setBackup(i, { engine, model: null })}
                onModel={(model) => setBackup(i, { model: model === '' ? null : model })}
              />
              <button
                type="button"
                className="btn btn-icon"
                aria-label={fillTemplate(t('botFallbackRemove'), { n: String(i + 1) })}
                title={fillTemplate(t('botFallbackRemove'), { n: String(i + 1) })}
                onClick={() => {
                  focusOn('backup-add');
                  onChange((r) => ({ ...r, backups: r.backups.filter((_, at) => at !== i) }), 'backups');
                }}
              >
                <LineIcon name="close" size={16} />
              </button>
            </div>
          ))}
          {role.backups.length < BACKUPS_MAX && (
            <button
              type="button"
              className="btn btn-small editor-add"
              data-focus="backup-add"
              onClick={() => {
                focusOn(`backup-${String(role.backups.length)}`);
                onChange((r) => ({ ...r, backups: [...r.backups, { engine: spare ?? (r.engine === 'claude' ? 'codex' : 'claude'), model: null }] }), 'backups');
              }}
            >
              <LineIcon name="plus" size={16} />
              {t('botFallbackAdd')}
            </button>
          )}
        </div>
      </EditorPart>

      <EditorPart id={`${id}-bot`} title={t('teamBot')}>
        <div className="field-group" role="radiogroup" aria-labelledby={`${id}-bot`} aria-describedby={`${id}-bot-hint`}>
          <div className="choices">
            <Choice name={`${id}-bot`} checked={role.botId === null} onChange={() => onChange((r) => ({ ...r, botId: null }), 'bot')}>
              {t('teamBotOwn')}
            </Choice>
            {bots.map((b) => (
              <label key={b.id} className="choice choice-bot">
                <input type="radio" name={`${id}-bot`} checked={role.botId === b.id} onChange={() => onChange((r) => ({ ...r, botId: b.id }), 'bot')} />
                <Planet color={b.avatar} size={28} reducedMotion />
                <span className="choice-bot-name" dir="auto">
                  {b.name}
                </span>
                <ChoiceCheck />
              </label>
            ))}
          </div>
          <p id={`${id}-bot-hint`} className="field-hint">
            {t('teamBotHint')}
          </p>
        </div>
      </EditorPart>

      <EditorPart id={`${id}-limits`} title={t('teamLimits')}>
        <div className="field-group team-number">
          <label className="field-label" htmlFor={`${id}-minutes`}>
            {t('teamMinutes')}
          </label>
          <input
            id={`${id}-minutes`}
            className="field"
            inputMode="numeric"
            autoComplete="off"
            value={role.minutes ?? ''}
            aria-describedby={`${id}-minutes-hint`}
            onChange={(e) => {
              const n = Number(e.target.value.replace(/\D/g, ''));
              onChange((r) => ({ ...r, minutes: n === 0 ? null : Math.min(TEAM_MINUTES_MAX, n) }), 'minutes');
            }}
          />
          <p id={`${id}-minutes-hint`} className="field-hint">
            {t('teamMinutesHint')}
          </p>
        </div>
        {capsRole(role.engine) ? (
          <div className="field-group team-number">
            <label className="field-label" htmlFor={`${id}-cap`}>
              {t('teamCap')}
            </label>
            <input
              id={`${id}-cap`}
              className="field"
              inputMode="decimal"
              autoComplete="off"
              value={role.cap}
              data-focus="capInvalid"
              aria-invalid={wrong.includes('capInvalid') || undefined}
              aria-describedby={describe(wrong.includes('capInvalid') && `${id}-cap-bad`, `${id}-cap-hint`)}
              onChange={(e) => onChange((r) => ({ ...r, cap: e.target.value }), 'cap')}
            />
            {wrong.includes('capInvalid') && (
              <p id={`${id}-cap-bad`} className="field-error">
                {t(PROBLEM_TEXT.capInvalid)}
              </p>
            )}
            <p id={`${id}-cap-hint`} className="field-hint">
              {t('teamCapHint')}
            </p>
          </div>
        ) : (
          cap > 0 && <KeptCap text={fillTemplate(t('teamCapKept'), { amount: capWords(String(cap)) })} onRemove={() => onChange((r) => ({ ...r, cap: '' }), 'cap')} />
        )}
      </EditorPart>
    </EditorSheet>
  );
}
