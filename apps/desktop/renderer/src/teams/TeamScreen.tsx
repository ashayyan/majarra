import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { BOT_ENGINE_CHOICES, type BotEngineChoice, type BotSummary, type MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { useCountUp } from '../motion/useCountUp';
import { PixelIcon } from '../sprites';
import { deleteTeam, estimateTeam, exportTeamPack, importTeamPack, listTeams, runTeam, saveTeam, teamRuns } from './api';
import {
  TEAM_CAP_MAX_USD,
  TEAM_GOAL_MAX,
  TEAM_NAME_MAX,
  TEAM_PACK_TEXT_MAX,
  TEAM_ROLES_MAX,
  TEAM_ROLES_MIN,
  TEAM_ROLE_KINDS,
  TEAM_ROLE_LABEL_MAX,
  draftOf,
  effortLevels,
  minutesOf,
  moneyRange,
  rolesOf,
  starterDraft,
  teamProblems,
  withEngine,
  type ModelTeamView,
  type RoleEstimateView,
  type TeamDraft,
  type TeamEffort,
  type TeamEstimateView,
  type TeamProblem,
  type TeamRoleDraft,
  type TeamRoleKind,
  type TeamRunStatus,
  type TeamRunView,
} from './model';
import { TeamOrbit } from './TeamOrbit';

/**
 * Model teams (owner, 2026-12-17): the person's own orchestrator mode. A row per role picks the
 * engine, model, effort and a cost cap; before a run the screen shows each role's estimate and the
 * team's, from the person's own past runs only ("no runs yet" otherwise). Saving and running runs
 * the team as a pipeline as the bot picked; afterwards each role's real cost and time stand beside
 * the estimate. Teams are kept as presets and shared as packs without keys.
 */

const KIND_TEXT: Readonly<Record<TeamRoleKind, MessageKey>> = {
  planner: 'teamKindPlanner',
  builder: 'teamKindBuilder',
  reviewer: 'teamKindReviewer',
  researcher: 'teamKindResearcher',
  custom: 'teamKindCustom',
};
const EFFORT_TEXT: Readonly<Record<TeamEffort, MessageKey>> = {
  low: 'teamEffortLow',
  medium: 'teamEffortMedium',
  high: 'teamEffortHigh',
  max: 'teamEffortMax',
};
const PROBLEM_TEXT: Readonly<Record<TeamProblem, MessageKey>> = {
  nameBlank: 'teamProblemName',
  botMissing: 'teamProblemBot',
  labelBlank: 'teamProblemLabel',
  modelInvalid: 'teamProblemModel',
  capInvalid: 'teamProblemCap',
};
const STATUS_TEXT: Readonly<Record<TeamRunStatus, MessageKey>> = {
  running: 'teamStatusRunning',
  done: 'teamStatusDone',
  error: 'teamStatusError',
  cancelled: 'teamStatusCancelled',
  budget: 'teamStatusBudget',
  cap: 'teamStatusCap',
  sent_back_limit: 'teamStatusSentBack',
};
const ERROR_TEXT: Readonly<Record<string, MessageKey>> = {
  NOT_FOUND: 'teamErrorGone',
  ENGINE_NOT_ALLOWED: 'teamErrorEngine',
  TEAMS_FULL: 'teamErrorFull',
  PACK_INVALID: 'teamImportInvalid',
  PACK_SECRET: 'teamImportSecret',
};
/** How long the estimate waits after the last change before it asks main. */
const ESTIMATE_DELAY_MS = 300;
/** How often a running team's progress is read again. */
const RUNS_POLL_MS = 3_000;

type T = (key: MessageKey) => string;

const range = (t: T, low: number, high: number): string => {
  const r = moneyRange(low, high);
  return r.same ? r.low : fillTemplate(t('teamRange'), { low: r.low, high: r.high });
};

/** One role's estimate in words: a cost range, the plan's list value, or "no runs yet". */
export function estimateText(t: T, e: RoleEstimateView): string {
  if (e.runs === 0) return t('teamEstNone');
  const min = String(minutesOf(e.seconds ?? 0));
  if (e.plan) {
    return e.listLowUsd !== null && e.listHighUsd !== null
      ? fillTemplate(t('teamEstPlan'), { value: range(t, e.listLowUsd, e.listHighUsd), min })
      : fillTemplate(t('teamEstPlanNoPrice'), { min });
  }
  if (e.lowUsd === null || e.highUsd === null) return fillTemplate(t('teamEstUnpriced'), { min });
  return fillTemplate(t('teamEstCost'), { cost: range(t, e.lowUsd, e.highUsd), min, runs: String(e.runs) });
}

const roleName = (t: T, kind: TeamRoleKind, label: string): string => (kind === 'custom' ? label : t(KIND_TEXT[kind]));

export function TeamScreen({
  bridge,
  bots,
  onClose,
  onStarted,
}: {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  onClose: () => void;
  /** The roles' chats in order; the owner opens the first. */
  onStarted: (threadIds: readonly string[]) => void;
}) {
  const t = useT();
  const ids = { title: useId(), name: useId(), bot: useId(), botHint: useId(), goal: useId(), note: useId(), review: useId(), pack: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const firstBot = bots[0];
  const [teams, setTeams] = useState<ModelTeamView[]>([]);
  const [draft, setDraft] = useState<TeamDraft>(() => starterDraft(firstBot?.id ?? '', firstBot?.engine ?? 'claude'));
  const [dirty, setDirty] = useState(true);
  const [goal, setGoal] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [estimate, setEstimate] = useState<TeamEstimateView | null>(null);
  const [runsOf, setRunsOf] = useState<{ teamId: string; runs: TeamRunView[] } | null>(null);
  const [pack, setPack] = useState<{ mode: 'export' | 'import'; text: string } | null>(null);

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    void listTeams(bridge).then((r) => {
      if (alive.current && r.ok) setTeams(r.value);
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  // The estimate follows the roles, a moment after the last change.
  const roles = rolesOf(draft);
  const rolesKey = JSON.stringify(roles);
  useEffect(() => {
    if (roles === null) return;
    const timer = setTimeout(() => {
      void estimateTeam(bridge, roles).then((r) => {
        if (alive.current) setEstimate(r.ok ? r.value : null);
      });
    }, ESTIMATE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rolesKey stands for roles
  }, [bridge, rolesKey]);

  // A saved team's last runs; read again while one is still running.
  const loadRuns = useCallback(
    (teamId: string) =>
      void teamRuns(bridge, teamId).then((r) => {
        if (alive.current && r.ok) setRunsOf({ teamId, runs: r.value });
      }),
    [bridge],
  );
  useEffect(() => {
    if (draft.id !== null) loadRuns(draft.id);
  }, [draft.id, loadRuns]);
  // Only the open team's runs show.
  const runs = runsOf !== null && runsOf.teamId === draft.id ? runsOf.runs : [];
  const running = runs.some((r) => r.status === 'running');
  useEffect(() => {
    if (!running || draft.id === null) return;
    const id = draft.id;
    const timer = setInterval(() => loadRuns(id), RUNS_POLL_MS);
    return () => clearInterval(timer);
  }, [running, draft.id, loadRuns]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const change = (next: (d: TeamDraft) => TeamDraft) => {
    setDraft(next);
    setDirty(true);
    setNote(null);
  };
  const changeRole = (index: number, next: (r: TeamRoleDraft) => TeamRoleDraft) =>
    change((d) => ({ ...d, roles: d.roles.map((r, i) => (i === index ? next(r) : r)) }));

  const problems = teamProblems(draft);
  const shown = tried ? problems : [];
  const fail = (code: string, fallback: MessageKey) => setNote(ERROR_TEXT[code] ?? fallback);

  const persist = async (): Promise<ModelTeamView | null> => {
    setTried(true);
    if (problems.length > 0 || roles === null) return null;
    const saved = await saveTeam(bridge, { id: draft.id, name: draft.name, botId: draft.botId, roles });
    if (!alive.current) return null;
    if (!saved.ok) {
      fail(saved.code, 'teamErrorSave');
      return null;
    }
    setTeams((list) => [saved.value, ...list.filter((x) => x.id !== saved.value.id)]);
    setDraft(draftOf(saved.value));
    setDirty(false);
    return saved.value;
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    const team = await persist();
    if (!alive.current) return;
    setBusy(false);
    if (team) setNote('teamSavedNote');
  };

  const run = async () => {
    if (busy) return;
    setTried(true);
    if (goal.trim() === '') return;
    setBusy(true);
    const team = dirty || draft.id === null ? await persist() : (teams.find((x) => x.id === draft.id) ?? null);
    if (!alive.current) return;
    if (!team) {
      setBusy(false);
      return;
    }
    const started = await runTeam(bridge, team.id, goal);
    if (!alive.current) return;
    setBusy(false);
    if (!started.ok) {
      fail(started.code, 'teamErrorRun');
      return;
    }
    onStarted(started.value.threadIds);
  };

  const remove = async () => {
    if (busy || draft.id === null) return;
    const id = draft.id;
    setBusy(true);
    const result = await deleteTeam(bridge, id);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) return fail(result.code, 'teamErrorSave');
    setTeams((list) => list.filter((x) => x.id !== id));
    setDraft(starterDraft(firstBot?.id ?? '', firstBot?.engine ?? 'claude'));
    setDirty(true);
  };

  const exportPack = async () => {
    if (draft.id === null) return;
    const result = await exportTeamPack(bridge, draft.id);
    if (!alive.current) return;
    if (!result.ok) return fail(result.code, 'teamErrorSave');
    setPack({ mode: 'export', text: result.value });
  };
  const copyPack = async () => {
    if (pack === null) return;
    try {
      const copied = typeof bridge.copyText === 'function' ? await bridge.copyText(pack.text) : (await navigator.clipboard.writeText(pack.text), true);
      if (alive.current && copied) setNote('teamCopied');
    } catch {
      // The text stays on screen to copy by hand.
    }
  };
  const importPack = async () => {
    if (pack === null || busy) return;
    setBusy(true);
    const result = await importTeamPack(bridge, pack.text, draft.botId || (firstBot?.id ?? ''));
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) return fail(result.code, 'teamImportInvalid');
    setTeams((list) => [result.value, ...list]);
    setDraft(draftOf(result.value));
    setDirty(false);
    setPack(null);
  };

  /** "Raise the cap": doubles the stopped role's cap (at most $100) and saves the team. */
  const raiseCap = async (position: number, cap: number) => {
    const raised = Math.min(TEAM_CAP_MAX_USD, Math.round(cap * 200) / 100);
    const next = { ...draft, roles: draft.roles.map((r, i) => (i === position ? { ...r, cap: String(raised) } : r)) };
    setDraft(next);
    setDirty(true);
    const nextRoles = rolesOf(next);
    if (nextRoles === null || next.id === null) return;
    const saved = await saveTeam(bridge, { id: next.id, name: next.name, botId: next.botId, roles: nextRoles });
    if (!alive.current) return;
    if (saved.ok) {
      setTeams((list) => [saved.value, ...list.filter((x) => x.id !== saved.value.id)]);
      setDirty(false);
      setNote('teamSavedNote');
    } else fail(saved.code, 'teamErrorSave');
  };

  const head = (
    <header className="connections-head">
      <div className="connections-head-words">
        <h2 id={ids.title} className="connections-title" ref={heading} tabIndex={-1}>
          {t('teamTitle')}
        </h2>
        <p className="sand small">{t('teamIntro')}</p>
      </div>
      <button type="button" className="btn btn-ghost connections-back" onClick={onClose} aria-keyshortcuts="Escape">
        <PixelIcon name="chevron" scale={2} className="connections-back-mark" />
        {t('connBack')}
      </button>
    </header>
  );

  if (bots.length === 0) {
    return (
      <section className="connections team-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        <p className="sand">{t('teamNeedBots')}</p>
      </section>
    );
  }

  return (
    <section className="connections team-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      <div className="team-layout">
        <nav className="team-list" aria-label={t('teamSaved')}>
          <h3 className="field-label">{t('teamSaved')}</h3>
          {teams.length === 0 ? (
            <p className="field-hint">{t('teamNone')}</p>
          ) : (
            <ul>
              {teams.map((team) => (
                <li key={team.id}>
                  <button
                    type="button"
                    className="btn btn-ghost team-list-item"
                    aria-current={team.id === draft.id || undefined}
                    onClick={() => {
                      setDraft(draftOf(team));
                      setDirty(false);
                      setNote(null);
                      setTried(false);
                    }}
                  >
                    <bdi>{team.name}</bdi>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setDraft(starterDraft(firstBot?.id ?? '', firstBot?.engine ?? 'claude'));
              setDirty(true);
              setTried(false);
            }}
          >
            {t('teamNew')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setPack({ mode: 'import', text: '' })}>
            {t('teamImport')}
          </button>
        </nav>

        <form
          className="team-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <div className="bot-field">
            <label htmlFor={ids.name} className="field-label">
              {t('teamName')}
            </label>
            <input
              id={ids.name}
              className="bot-input"
              dir="auto"
              maxLength={TEAM_NAME_MAX}
              value={draft.name}
              aria-invalid={shown.includes('nameBlank') || undefined}
              onChange={(e) => change((d) => ({ ...d, name: e.target.value }))}
            />
          </div>
          <div className="bot-field">
            <label htmlFor={ids.bot} className="field-label">
              {t('teamBot')}
            </label>
            <select
              id={ids.bot}
              className="bot-input"
              value={draft.botId}
              aria-describedby={ids.botHint}
              aria-invalid={shown.includes('botMissing') || undefined}
              onChange={(e) => change((d) => ({ ...d, botId: e.target.value }))}
            >
              {bots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name}
                </option>
              ))}
            </select>
            <p id={ids.botHint} className="field-hint">
              {t('teamBotHint')}
            </p>
          </div>

          <fieldset className="team-roles" aria-describedby={ids.review}>
            <legend className="field-label">{t('teamRoles')}</legend>
            <ol className="team-role-list">
              {draft.roles.map((role, index) => (
                <RoleRow
                  key={index}
                  t={t}
                  index={index}
                  role={role}
                  estimate={estimate?.roles[index] ?? null}
                  canRemove={draft.roles.length > TEAM_ROLES_MIN}
                  shown={shown}
                  onChange={(next) => changeRole(index, next)}
                  onRemove={() => change((d) => ({ ...d, roles: d.roles.filter((_, i) => i !== index) }))}
                />
              ))}
            </ol>
            {draft.roles.length < TEAM_ROLES_MAX && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() =>
                  change((d) => {
                    const last = d.roles.at(-1);
                    const engine = last?.engine ?? 'claude';
                    return { ...d, roles: [...d.roles, { kind: 'researcher', label: '', engine, model: '', effort: null, cap: '' }] };
                  })
                }
              >
                {t('teamAdd')}
              </button>
            )}
            <p id={ids.review} className="field-hint">
              {t('teamReviewNote')}
            </p>
          </fieldset>

          <TeamTotal t={t} estimate={roles === null ? null : estimate} kinds={draft.roles.map((r) => r.kind)} busy={busy || running} />

          {shown.length > 0 && (
            <ul className="field-error team-problems">
              {shown.map((p) => (
                <li key={p}>{t(PROBLEM_TEXT[p])}</li>
              ))}
            </ul>
          )}

          <div className="team-actions">
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void save()}>
              {busy ? t('teamSaving') : t('teamSave')}
            </button>
            {draft.id !== null && (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => void exportPack()}>
                  {t('teamExport')}
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void remove()}>
                  {t('teamDelete')}
                </button>
              </>
            )}
          </div>

          <div className="bot-field">
            <label htmlFor={ids.goal} className="field-label">
              {t('teamGoal')}
            </label>
            <textarea
              id={ids.goal}
              className="bot-input bot-role"
              dir="auto"
              rows={3}
              maxLength={TEAM_GOAL_MAX}
              value={goal}
              aria-invalid={(tried && goal.trim() === '') || undefined}
              onChange={(e) => {
                setGoal(e.target.value);
                setNote(null);
              }}
            />
            <p className="field-hint">{t('teamGoalHint')}</p>
            {tried && goal.trim() === '' && <p className="field-error">{t('teamProblemGoal')}</p>}
          </div>
          <div className="team-actions">
            <button type="submit" className="btn btn-primary" disabled={busy} aria-describedby={note ? ids.note : undefined}>
              {busy ? t('teamRunning') : t('teamRun')}
            </button>
          </div>
          <p id={ids.note} role="status" className="field-hint team-note">
            {note ? t(note) : ''}
          </p>

          {pack !== null && (
            <div className="bot-field team-pack">
              <label htmlFor={ids.pack} className="field-label">
                {pack.mode === 'export' ? t('teamExport') : t('teamImportText')}
              </label>
              <textarea
                id={ids.pack}
                className="bot-input team-pack-text"
                dir="ltr"
                rows={6}
                maxLength={TEAM_PACK_TEXT_MAX}
                readOnly={pack.mode === 'export'}
                value={pack.text}
                onChange={(e) => setPack({ mode: 'import', text: e.target.value })}
              />
              {pack.mode === 'export' ? (
                <>
                  <p className="field-hint">{t('teamExportHint')}</p>
                  <button type="button" className="btn btn-ghost" onClick={() => void copyPack()}>
                    {t('teamCopy')}
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-outline" disabled={busy || pack.text.trim() === ''} onClick={() => void importPack()}>
                  {t('teamImportGo')}
                </button>
              )}
            </div>
          )}

          {draft.id !== null && <RunList t={t} runs={runs} onRaise={(position, cap) => void raiseCap(position, cap)} />}
        </form>
      </div>
    </section>
  );
}

function RoleRow({
  t,
  index,
  role,
  estimate,
  canRemove,
  shown,
  onChange,
  onRemove,
}: {
  t: T;
  index: number;
  role: TeamRoleDraft;
  estimate: RoleEstimateView | null;
  canRemove: boolean;
  shown: readonly TeamProblem[];
  onChange: (next: (r: TeamRoleDraft) => TeamRoleDraft) => void;
  onRemove: () => void;
}) {
  const n = String(index + 1);
  const levels = effortLevels(role.engine);
  const id = useId();
  return (
    <li className="team-role" style={{ '--i': index } as CSSProperties}>
      <span className="team-role-n">{fillTemplate(t('teamRoleN'), { n })}</span>
      <div className="team-role-grid">
        <label className="team-cell">
          <span className="field-label">{t('teamKind')}</span>
          <select className="bot-input" value={role.kind} onChange={(e) => onChange((r) => ({ ...r, kind: e.target.value as TeamRoleKind }))}>
            {TEAM_ROLE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_TEXT[k])}
              </option>
            ))}
          </select>
        </label>
        {role.kind === 'custom' && (
          <label className="team-cell">
            <span className="field-label">{t('teamLabel')}</span>
            <input
              className="bot-input"
              dir="auto"
              maxLength={TEAM_ROLE_LABEL_MAX}
              value={role.label}
              aria-invalid={(shown.includes('labelBlank') && role.label.trim() === '') || undefined}
              onChange={(e) => onChange((r) => ({ ...r, label: e.target.value }))}
            />
          </label>
        )}
        <label className="team-cell">
          <span className="field-label">{t('teamEngine')}</span>
          <select className="bot-input" value={role.engine} onChange={(e) => onChange((r) => withEngine(r, e.target.value as BotEngineChoice))}>
            {BOT_ENGINE_CHOICES.map((engine) => (
              <option key={engine} value={engine}>
                {engineName(engine)}
              </option>
            ))}
          </select>
        </label>
        <label className="team-cell">
          <span className="field-label">{t('teamModel')}</span>
          <input
            className="bot-input"
            dir="ltr"
            placeholder={t('teamModelDefault')}
            value={role.model}
            aria-invalid={shown.includes('modelInvalid') || undefined}
            onChange={(e) => onChange((r) => ({ ...r, model: e.target.value }))}
          />
        </label>
        <label className="team-cell team-cap">
          <span className="field-label">{t('teamCap')}</span>
          <input
            className="bot-input"
            dir="ltr"
            inputMode="decimal"
            value={role.cap}
            aria-describedby={`${id}-cap`}
            aria-invalid={shown.includes('capInvalid') || undefined}
            onChange={(e) => onChange((r) => ({ ...r, cap: e.target.value }))}
          />
        </label>
      </div>
      {levels.length > 0 ? (
        <fieldset className="team-effort">
          <legend className="field-label">{t('teamEffort')}</legend>
          {[null, ...levels].map((level) => (
            <label key={level ?? 'default'} className="team-effort-option">
              <input
                type="radio"
                name={`${id}-effort`}
                checked={role.effort === level}
                onChange={() => onChange((r) => ({ ...r, effort: level }))}
              />
              <span>{level === null ? t('teamEffortDefault') : t(EFFORT_TEXT[level])}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="field-hint">{t('teamEffortNone')}</p>
      )}
      <p id={`${id}-cap`} className="field-hint">
        {t('teamCapHint')}
      </p>
      <p className="team-estimate" aria-live="polite">
        {estimate === null ? t('teamEstLoading') : estimateText(t, estimate)}
      </p>
      {canRemove && (
        <button type="button" className="btn btn-ghost team-remove" onClick={onRemove}>
          {fillTemplate(t('teamRemove'), { n })}
        </button>
      )}
    </li>
  );
}

/** The team's estimate with its small sky; the dollar figure counts up to each new value. */
function TeamTotal({ t, estimate, kinds, busy }: { t: T; estimate: TeamEstimateView | null; kinds: readonly TeamRoleKind[]; busy: boolean }) {
  const low = useCountUp(estimate?.lowUsd ?? 0);
  const high = useCountUp(estimate?.highUsd ?? 0);
  const known = estimate !== null && estimate.unknownRoles < estimate.roles.length;
  const anyPriced = estimate !== null && estimate.highUsd > 0;
  const anyPlan = estimate !== null && estimate.listHighUsd > 0;
  return (
    <section className="team-total" aria-label={t('teamTotal')}>
      <TeamOrbit roles={kinds} busy={busy} />
      <div className="team-total-words">
        <h3 className="field-label">{t('teamTotal')}</h3>
        {estimate === null ? (
          <p className="sand">{t('teamEstLoading')}</p>
        ) : !known ? (
          <p className="sand">{t('teamTotalNone')}</p>
        ) : (
          <>
            {anyPriced && (
              <p className="team-total-figure">
                <span aria-hidden="true">{fillTemplate(t('teamTotalCost'), { cost: range(t, low, high), min: String(minutesOf(estimate.seconds)) })}</span>
                <span className="sr-only">{fillTemplate(t('teamTotalCost'), { cost: range(t, estimate.lowUsd, estimate.highUsd), min: String(minutesOf(estimate.seconds)) })}</span>
              </p>
            )}
            {anyPlan && <p className="sand small">{fillTemplate(t('teamTotalPlan'), { value: range(t, estimate.listLowUsd, estimate.listHighUsd) })}</p>}
            {estimate.unknownRoles > 0 && <p className="sand small">{fillTemplate(t('teamTotalUnknown'), { n: String(estimate.unknownRoles) })}</p>}
            <p className="field-hint">{t('teamTotalSendBack')}</p>
          </>
        )}
      </div>
    </section>
  );
}

function actualText(t: T, r: TeamRunView['roles'][number]): string {
  if (r.turns === 0) return t('teamActualNone');
  const min = String(minutesOf(r.seconds ?? 0));
  if (r.costUsd !== null) return fillTemplate(t('teamActualCost'), { cost: formatCost(r.costUsd), min });
  return r.listUsd !== null ? fillTemplate(t('teamActualPlan'), { value: formatCost(r.listUsd), min }) : fillTemplate(t('teamActualPlanNoPrice'), { min });
}

/** The team's last runs: each role's estimate beside what it really took; a capped role can be raised. */
function RunList({ t, runs, onRaise }: { t: T; runs: readonly TeamRunView[]; onRaise: (position: number, cap: number) => void }) {
  return (
    <section className="team-runs">
      <h3 className="field-label">{t('teamRuns')}</h3>
      {runs.length === 0 ? (
        <p className="field-hint">{t('teamRunsNone')}</p>
      ) : (
        <ol>
          {runs.map((run, runIndex) => (
            <li key={run.id} className="team-run" data-status={run.status}>
              <p className="team-run-status">{t(STATUS_TEXT[run.status])}</p>
              <ul>
                {run.roles.map((r, i) => (
                  <li key={i} className="team-run-role" data-status={r.status}>
                    <bdi className="team-run-name">{roleName(t, r.kind, r.label)}</bdi>
                    <span className="sand small">{fillTemplate(t('teamEstShort'), { text: estimateText(t, r.estimate) })}</span>
                    <span className="small">{actualText(t, r)}</span>
                    {r.status === 'cap' && r.capUsd !== null && (
                      <span className="team-cap-stop">
                        <span className="small">{fillTemplate(t('teamCapStopped'), { role: roleName(t, r.kind, r.label), cap: formatCost(r.capUsd) })}</span>
                        {runIndex === 0 && r.capUsd < TEAM_CAP_MAX_USD && (
                          <button type="button" className="btn btn-outline" onClick={() => onRaise(i, r.capUsd ?? 0)}>
                            {fillTemplate(t('teamRaiseCap'), { cap: formatCost(Math.min(TEAM_CAP_MAX_USD, (r.capUsd ?? 0) * 2)) })}
                          </button>
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

