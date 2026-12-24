import { useCallback, useEffect, useId, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { BOT_ENGINE_CHOICES, type BotAvatar, type BotEngineChoice, type BotSummary, type MajarraBridge } from '../bridge';
import { AddBotButton } from '../bots/AddBotButton';
import { BotTitle } from '../bots/BotTitle';
import { capsRole } from '../bots/draft';
import { capWords, describe, EditorConfirm, KeptCap, NameField } from '../bots/editorFields';
import { Choice, ChoiceCheck, EditorPart } from '../bots/EditorSheet';
import { EngineOptions } from '../bots/engineGroups';
import { engineName } from '../bots/engineNames';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useCountUp } from '../motion/useCountUp';
import { Planet } from '../planets/Planet';
import { EmptyNote } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { ViewHead } from '../states/ViewHead';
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
  roleProblems,
  rolesOf,
  startedAtWords,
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
  type TeamRoleRunView,
  type TeamRunStatus,
  type TeamRunView,
} from './model';

/**
 * Model teams (owner, 2026-12-17): the person's own orchestrator mode, on one page. The roles stand
 * in a row in the order they work, each one the bot's planet; pressing one opens its engine, model
 * and effort under the row. What a run should take comes from the person's own past runs only ("no
 * runs yet" otherwise): minutes for a role on a plan, money for one on a key. Saving and running
 * runs the team as a pipeline as the bot picked; afterwards each role's real figures stand beside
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
/** What went well; anything else a note says is something to put right. */
const GOOD_NEWS: readonly MessageKey[] = ['teamSavedNote', 'teamCopied'];
/** How long the estimate waits after the last change before it asks main. */
const ESTIMATE_DELAY_MS = 300;
/** How often a running team's progress is read again. */
const RUNS_POLL_MS = 3_000;

type T = (key: MessageKey) => string;

const range = (t: T, low: number, high: number): string => {
  const r = moneyRange(low, high);
  return r.same ? r.low : fillTemplate(t('teamRange'), { low: r.low, high: r.high });
};

/** One role's estimate in words: minutes on a plan, a cost range on a key, or "no runs yet". */
export function estimateText(t: T, e: RoleEstimateView): string {
  if (e.runs === 0) return t('teamEstNone');
  const min = String(minutesOf(e.seconds ?? 0));
  if (e.plan) return fillTemplate(t('teamEstPlan'), { min });
  if (e.lowUsd === null || e.highUsd === null) return fillTemplate(t('teamEstUnpriced'), { min });
  return fillTemplate(t('teamEstCost'), { cost: range(t, e.lowUsd, e.highUsd), min, runs: String(e.runs) });
}

const roleName = (t: T, kind: TeamRoleKind, label: string): string => (kind === 'custom' ? label : t(KIND_TEXT[kind]));

export function TeamScreen({
  bridge,
  bots,
  onClose,
  onStarted,
  onAddBot,
}: {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  onClose: () => void;
  /** With no bots at all: the way to the first one. */
  onAddBot?: () => void;
  /** The roles' chats in order; the owner opens the first. */
  onStarted: (threadIds: readonly string[]) => void;
}) {
  const t = useT();
  const id = useId();
  const page = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>('title');
  const [, again] = useReducer((n: number) => n + 1, 0);
  const focusOn = (key: string) => {
    focusNext.current = key;
    again();
  };
  const alive = useRef(true);
  const firstBot = bots[0];
  const [teams, setTeams] = useState<ModelTeamView[]>([]);
  const [draft, setDraft] = useState<TeamDraft>(() => starterDraft(firstBot?.id ?? '', firstBot?.engine ?? 'claude'));
  const [dirty, setDirty] = useState(true);
  const [goal, setGoal] = useState('');
  const [tried, setTried] = useState(false);
  /** Run was pressed: only then is a missing goal something to put right. */
  const [ran, setRan] = useState(false);
  /** What is under way, so only its own button says so. */
  const [doing, setBusy] = useState<false | 'save' | 'run' | 'other'>(false);
  const busy = doing !== false;
  const [note, setNote] = useState<MessageKey | null>(null);
  const [estimate, setEstimate] = useState<TeamEstimateView | null>(null);
  const [runsOf, setRunsOf] = useState<{ teamId: string; runs: TeamRunView[] } | null>(null);
  const [pack, setPack] = useState<{ mode: 'export' | 'import'; text: string } | null>(null);
  /** The role whose settings are open under the row; none at first, so the page starts short. */
  const [openRole, setOpenRole] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);

  // Reading starts at the title; after that focus goes where the last action asked, once it is there.
  useEffect(() => {
    if (focusNext.current === null) return;
    const target = page.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  useEffect(() => {
    alive.current = true;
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
    if (asking) return keepIt();
    onClose();
  };
  const keepIt = () => {
    focusOn('delete');
    setAsking(false);
  };

  const change = (next: (d: TeamDraft) => TeamDraft) => {
    setDraft(next);
    setDirty(true);
    setNote(null);
  };
  const changeRole = (index: number, next: (r: TeamRoleDraft) => TeamRoleDraft) =>
    change((d) => ({ ...d, roles: d.roles.map((r, i) => (i === index ? next(r) : r)) }));

  const problems = teamProblems(draft);
  const says = (problem: TeamProblem) => (tried && problems.includes(problem) ? t(PROBLEM_TEXT[problem]) : null);
  const botError = says('botMissing');
  const goalError = ran && goal.trim() === '' ? t('teamProblemGoal') : null;
  const bot = bots.find((b) => b.id === draft.botId);

  /** Another team on the page: its roles closed, nothing said about the last one. */
  const show = (next: TeamDraft, isNew: boolean) => {
    setDraft(next);
    setDirty(isNew);
    setTried(false);
    setRan(false);
    setNote(null);
    setOpenRole(null);
    setAsking(false);
  };
  const starter = starterDraft(firstBot?.id ?? '', firstBot?.engine ?? 'claude');
  const startNew = () => show(starter, true);
  const touched = goal !== '' || JSON.stringify(draft) !== JSON.stringify(starter);

  /** Focus on the first thing to put right; a role's own problem opens that role. */
  const toProblem = () => {
    const role = draft.roles.findIndex((x) => roleProblems(x).length > 0);
    if (problems.includes('nameBlank')) focusOn('name');
    else if (role >= 0) {
      setOpenRole(role);
      focusOn(roleProblems(draft.roles[role] as TeamRoleDraft)[0] ?? 'kind');
    } else if (problems.includes('botMissing')) focusOn('bot');
  };
  const fail = (code: string, fallback: MessageKey) => setNote(ERROR_TEXT[code] ?? fallback);

  const persist = async (): Promise<ModelTeamView | null> => {
    setTried(true);
    if (problems.length > 0 || roles === null) {
      toProblem();
      return null;
    }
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
    setBusy('save');
    const team = await persist();
    if (!alive.current) return;
    setBusy(false);
    if (team) setNote('teamSavedNote');
  };

  const run = async () => {
    if (busy) return;
    setTried(true);
    setRan(true);
    if (goal.trim() === '') {
      if (problems.length > 0) toProblem();
      else focusOn('goal');
      return;
    }
    setBusy('run');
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
    setBusy('other');
    const result = await deleteTeam(bridge, id);
    if (!alive.current) return;
    setBusy(false);
    setAsking(false);
    if (!result.ok) return fail(result.code, 'teamErrorSave');
    setTeams((list) => list.filter((x) => x.id !== id));
    startNew();
    focusOn('title');
  };

  const exportPack = async () => {
    if (draft.id === null) return;
    const result = await exportTeamPack(bridge, draft.id);
    if (!alive.current) return;
    if (!result.ok) return fail(result.code, 'teamErrorSave');
    focusOn('pack');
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
    if (pack === null || busy || pack.text.trim() === '') return;
    setBusy('other');
    const result = await importTeamPack(bridge, pack.text, draft.botId || (firstBot?.id ?? ''));
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) return fail(result.code, 'teamImportInvalid');
    setTeams((list) => [result.value, ...list]);
    show(draftOf(result.value), false);
    setPack(null);
    focusOn('title');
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

  const addRole = () => {
    focusOn('kind');
    setOpenRole(draft.roles.length);
    change((d) => ({ ...d, roles: [...d.roles, { kind: 'researcher', label: '', engine: d.roles.at(-1)?.engine ?? 'claude', model: '', effort: null, cap: '' }] }));
  };
  const removeRole = (index: number) => {
    focusOn(`role-${String(Math.max(0, index - 1))}`);
    setOpenRole(null);
    change((d) => ({ ...d, roles: d.roles.filter((_, i) => i !== index) }));
  };

  const frame = (actions: ReactNode, body: ReactNode) => (
    <section ref={page} className="view team-screen" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <ViewHead titleId={`${id}-title`} title={t('teamTitle')} intro={t('teamIntro')} onBack={onClose} actions={actions} />
      {body}
    </section>
  );

  if (bots.length === 0) return frame(null, <EmptyNote icon="person" action={onAddBot && <AddBotButton onPress={onAddBot} />}>{t('teamNeedBots')}</EmptyNote>);

  const live = running ? runs.find((r) => r.status === 'running') : undefined;
  const role = openRole === null ? undefined : draft.roles[openRole];
  const packBox = pack !== null && (
    <div className="field-group">
      <label htmlFor={`${id}-pack`} className="field-label">
        {pack.mode === 'export' ? t('teamExport') : t('teamImportText')}
      </label>
      <textarea
        id={`${id}-pack`}
        className="field team-pack-text"
        rows={6}
        maxLength={TEAM_PACK_TEXT_MAX}
        readOnly={pack.mode === 'export'}
        data-focus="pack"
        value={pack.text}
        onChange={(e) => setPack({ mode: 'import', text: e.target.value })}
      />
      {pack.mode === 'export' && <p className="field-hint">{t('teamExportHint')}</p>}
      <div className="editor-actions">
        {pack.mode === 'export' ? (
          <button type="button" className="btn btn-small" onClick={() => void copyPack()}>
            {t('teamCopy')}
          </button>
        ) : (
          <button type="button" className="btn btn-small" aria-disabled={busy || pack.text.trim() === '' || undefined} onClick={() => void importPack()}>
            {t('teamImportGo')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => {
            focusOn(pack.mode);
            setPack(null);
          }}
        >
          {t(pack.mode === 'import' ? 'botCancel' : 'memoryClose')}
        </button>
      </div>
    </div>
  );

  return frame(
    <button
      type="button"
      className="btn btn-quiet"
      data-focus="import"
      onClick={() => {
        focusOn('pack');
        setPack({ mode: 'import', text: '' });
      }}
    >
      {t('teamImport')}
    </button>,
    <div className="view-body">
      {pack?.mode === 'import' && packBox}
      {teams.length > 0 && (
        <nav className="team-saved" aria-label={t('teamSaved')}>
          <ul className="chip-row">
            {teams.map((team) => (
              <li key={team.id}>
                <button type="button" className="chip team-chip" title={team.name} aria-current={team.id === draft.id || undefined} onClick={() => show(draftOf(team), false)}>
                  <bdi>{team.name}</bdi>
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="chip" aria-current={draft.id === null || undefined} onClick={startNew}>
                <LineIcon name="plus" size={16} />
                {t('teamNew')}
              </button>
            </li>
          </ul>
        </nav>
      )}

      <form
        className="team-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <NameField
          label={t('teamName')}
          placeholder={t('teamNew')}
          value={draft.name}
          max={TEAM_NAME_MAX}
          error={says('nameBlank')}
          onChange={(name) => change((d) => ({ ...d, name }))}
        />

        <section className="team-roles" aria-labelledby={`${id}-roles`}>
          <h3 id={`${id}-roles`} className="sr-only">
            {t('teamRoles')}
          </h3>
          <ol className="team-row" aria-describedby={`${id}-review`}>
            {draft.roles.map((r, index) => (
              <li key={index}>
                <RoleButton
                  t={t}
                  index={index}
                  role={r}
                  color={bot?.avatar ?? 'sky'}
                  open={openRole === index}
                  panelId={`${id}-role`}
                  wrong={tried && roleProblems(r).length > 0}
                  working={live?.roles[index]?.status === 'running'}
                  onPress={() => setOpenRole(openRole === index ? null : index)}
                />
              </li>
            ))}
            {draft.roles.length < TEAM_ROLES_MAX && (
              <li>
                <button type="button" className="team-role team-role-add" onClick={addRole}>
                  <span className="team-seat" aria-hidden="true">
                    <LineIcon name="plus" />
                  </span>
                  <span className="team-role-name">{t('teamAdd')}</span>
                </button>
              </li>
            )}
          </ol>
          {role !== undefined && openRole !== null && (
            <RolePanel
              key={openRole}
              t={t}
              id={`${id}-role`}
              index={openRole}
              role={role}
              estimate={estimate?.roles[openRole] ?? null}
              broken={roles === null}
              canRemove={draft.roles.length > TEAM_ROLES_MIN}
              tried={tried}
              onChange={(next) => changeRole(openRole, next)}
              onRemove={() => removeRole(openRole)}
            />
          )}
          <p id={`${id}-review`} className="field-hint">
            {role === undefined && `${t('teamRolesHint')} `}
            {t('teamReviewNote')}
          </p>
        </section>

        <EditorPart id={`${id}-bot`} title={t('teamBot')}>
          <div className="field-group" role="radiogroup" aria-labelledby={`${id}-bot`} aria-describedby={describe(botError !== null && `${id}-bot-error`, `${id}-bot-hint`)}>
            {botError !== null && (
              <p id={`${id}-bot-error`} className="field-error">
                {botError}
              </p>
            )}
            <p id={`${id}-bot-hint`} className="field-hint">
              {t('teamBotHint')}
            </p>
            <div className="choices">
              {bots.map((b, index) => (
                <label key={b.id} className="choice choice-bot">
                  <input
                    type="radio"
                    name={`${id}-bot`}
                    checked={draft.botId === b.id}
                    data-focus={index === 0 ? 'bot' : undefined}
                    aria-invalid={botError !== null || undefined}
                    onChange={() => change((d) => ({ ...d, botId: b.id }))}
                  />
                  <Planet color={b.avatar} size={28} reducedMotion />
                  <span className="choice-bot-name" dir="auto">
                    {b.name}
                  </span>
                  <ChoiceCheck />
                </label>
              ))}
            </div>
          </div>
        </EditorPart>

        <EditorPart id={`${id}-run`} title={t('teamGroupRun')}>
          <div className="field-group">
            <label htmlFor={`${id}-goal`} className="field-label">
              {t('teamGoal')}
            </label>
            <textarea
              id={`${id}-goal`}
              className="field"
              dir="auto"
              rows={3}
              maxLength={TEAM_GOAL_MAX}
              value={goal}
              data-focus="goal"
              aria-invalid={goalError !== null || undefined}
              aria-describedby={describe(goalError !== null && `${id}-goal-error`, `${id}-goal-hint`)}
              onChange={(e) => {
                setGoal(e.target.value);
                setNote(null);
              }}
            />
            {goalError !== null && (
              <p id={`${id}-goal-error`} className="field-error">
                {goalError}
              </p>
            )}
            <p id={`${id}-goal-hint`} className="field-hint">
              {t('teamGoalHint')}
            </p>
          </div>
          <TeamTotal t={t} estimate={roles === null ? null : estimate} broken={roles === null} />
          <div className="editor-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={busy || undefined}>
              {doing === 'run' ? t('teamRunning') : t(draft.id !== null && !dirty ? 'teamRunSaved' : 'teamRun')}
            </button>
            <button type="button" className="btn" aria-disabled={busy || undefined} onClick={() => void save()}>
              {doing === 'save' ? t('teamSaving') : t('teamSave')}
            </button>
            {/* With teams saved, New team above does this. */}
            {teams.length === 0 && draft.id === null && touched && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setGoal('');
                  startNew();
                  focusOn('name');
                }}
              >
                {t('teamStartOver')}
              </button>
            )}
          </div>
          {note !== null && !GOOD_NEWS.includes(note) ? (
            <SuhailNote>
              <p className="suhail-note-text">{t(note)}</p>
            </SuhailNote>
          ) : (
            <p role="status" className="team-says">
              {note ? t(note) : ''}
            </p>
          )}
        </EditorPart>

        {draft.id !== null && (
          <>
            <EditorPart id={`${id}-runs`} title={t('teamRuns')}>
              <RunList t={t} runs={runs} onRaise={(position, cap) => void raiseCap(position, cap)} />
            </EditorPart>
            <EditorPart id={`${id}-this`} title={t('teamGroupThis')}>
              {pack?.mode === 'export' && packBox}
              {asking ? (
                <EditorConfirm
                  title={<BotTitle template={t('botDeleteTitle')} name={teams.find((x) => x.id === draft.id)?.name ?? draft.name} />}
                  body={t('teamDeleteBody')}
                  keep={t('botDeleteKeep')}
                  confirm={t('botDeleteConfirm')}
                  busy={busy}
                  onKeep={keepIt}
                  onConfirm={() => void remove()}
                />
              ) : (
                <div className="editor-actions">
                  <button type="button" className="btn btn-small" data-focus="export" onClick={() => void exportPack()}>
                    {t('teamExport')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-bad btn-small"
                    data-focus="delete"
                    aria-disabled={busy || undefined}
                    onClick={() => {
                      if (busy) return;
                      focusOn('keep');
                      setAsking(true);
                    }}
                  >
                    {t('teamDelete')}
                  </button>
                </div>
              )}
            </EditorPart>
          </>
        )}
      </form>
    </div>,
  );
}

/** One role in the row: the bot's planet, what the role does and what it runs on. */
function RoleButton({
  t,
  index,
  role,
  color,
  open,
  panelId,
  wrong,
  working,
  onPress,
}: {
  t: T;
  index: number;
  role: TeamRoleDraft;
  color: BotAvatar;
  open: boolean;
  panelId: string;
  wrong: boolean;
  working: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="team-role"
      data-focus={`role-${String(index)}`}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onPress}
    >
      {working ? <Planet color={color} size={96} state="thinking" label={t('teamStatusRunning')} /> : <Planet color={color} size={96} />}
      <span className="sr-only">{fillTemplate(t('teamRoleN'), { n: String(index + 1) })}</span>{' '}
      <span className="team-role-name" dir="auto">
        {roleName(t, role.kind, role.label.trim()) || t(KIND_TEXT.custom)}
      </span>{' '}
      <span className="team-role-engine" data-bad={wrong || undefined}>
        {wrong ? t('teamProblemRole') : engineName(role.engine)}
      </span>
    </button>
  );
}

/** The open role's settings, under the row. */
function RolePanel({
  t,
  id,
  index,
  role,
  estimate,
  broken,
  canRemove,
  tried,
  onChange,
  onRemove,
}: {
  t: T;
  id: string;
  index: number;
  role: TeamRoleDraft;
  estimate: RoleEstimateView | null;
  /** A field has to be put right before there is anything to estimate. */
  broken: boolean;
  canRemove: boolean;
  tried: boolean;
  onChange: (next: (r: TeamRoleDraft) => TeamRoleDraft) => void;
  onRemove: () => void;
}) {
  const n = String(index + 1);
  const levels = effortLevels(role.engine);
  const wrong = tried ? roleProblems(role) : [];
  const error = (problem: 'labelBlank' | 'modelInvalid' | 'capInvalid') =>
    wrong.includes(problem) && (
      <span id={`${id}-${problem}`} className="field-error">
        {t(PROBLEM_TEXT[problem])}
      </span>
    );
  const cap = Number(role.cap.replace(',', '.'));
  return (
    <div id={id} className="team-panel" role="group" aria-label={fillTemplate(t('teamRoleN'), { n })}>
      <div className="team-fields">
        <label className="field-group">
          <span className="field-label">{t('teamKind')}</span>
          <select className="field" data-focus="kind" value={role.kind} onChange={(e) => onChange((r) => ({ ...r, kind: e.target.value as TeamRoleKind }))}>
            {TEAM_ROLE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_TEXT[k])}
              </option>
            ))}
          </select>
        </label>
        {role.kind === 'custom' && (
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-label`}>
              {t('teamLabel')}
            </label>
            <input
              id={`${id}-label`}
              className="field"
              dir="auto"
              autoComplete="off"
              maxLength={TEAM_ROLE_LABEL_MAX}
              value={role.label}
              data-focus="labelBlank"
              aria-invalid={wrong.includes('labelBlank') || undefined}
              aria-describedby={describe(wrong.includes('labelBlank') && `${id}-labelBlank`)}
              onChange={(e) => onChange((r) => ({ ...r, label: e.target.value }))}
            />
            {error('labelBlank')}
          </div>
        )}
        <label className="field-group">
          <span className="field-label">{t('teamEngine')}</span>
          <select className="field" value={role.engine} onChange={(e) => onChange((r) => withEngine(r, e.target.value as BotEngineChoice))}>
            <EngineOptions engines={BOT_ENGINE_CHOICES} />
          </select>
        </label>
        <div className="field-group">
          <label className="field-label" htmlFor={`${id}-model`}>
            {t('teamModel')}
          </label>
          <input
            id={`${id}-model`}
            className="field"
            autoComplete="off"
            spellCheck={false}
            placeholder={t('teamModelDefault')}
            value={role.model}
            data-focus="modelInvalid"
            aria-invalid={wrong.includes('modelInvalid') || undefined}
            aria-describedby={describe(wrong.includes('modelInvalid') && `${id}-modelInvalid`)}
            onChange={(e) => onChange((r) => ({ ...r, model: e.target.value }))}
          />
          {error('modelInvalid')}
        </div>
      </div>
      {levels.length > 0 ? (
        <fieldset className="field-group">
          <legend className="field-label">{t('teamEffort')}</legend>
          <div className="choices">
            {[null, ...levels].map((level) => (
              <Choice key={level ?? 'default'} name={`${id}-effort`} checked={role.effort === level} onChange={() => onChange((r) => ({ ...r, effort: level }))}>
                {level === null ? t('teamEffortDefault') : t(EFFORT_TEXT[level])}
              </Choice>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="field-hint">{t('teamEffortNone')}</p>
      )}
      {capsRole(role.engine) ? (
        <div className="field-group team-cap">
          <label className="field-label" htmlFor={`${id}-cap`}>
            {t('teamCap')}
          </label>
          <input
            id={`${id}-cap`}
            className="field num-small"
            inputMode="decimal"
            autoComplete="off"
            value={role.cap}
            data-focus="capInvalid"
            aria-invalid={wrong.includes('capInvalid') || undefined}
            aria-describedby={describe(wrong.includes('capInvalid') && `${id}-capInvalid`, `${id}-cap-hint`)}
            onChange={(e) => onChange((r) => ({ ...r, cap: e.target.value }))}
          />
          {error('capInvalid')}
          <p id={`${id}-cap-hint`} className="field-hint">
            {t('teamCapHint')}
          </p>
        </div>
      ) : (
        cap > 0 && <KeptCap text={fillTemplate(t('teamCapKept'), { amount: capWords(String(cap)) })} onRemove={() => onChange((r) => ({ ...r, cap: '' }))} />
      )}
      <div className="team-panel-end">
        <p className="team-says" aria-live="polite">
          {broken ? '' : estimate === null ? t('teamEstLoading') : estimateText(t, estimate)}
        </p>
        {canRemove && (
          <button type="button" className="btn btn-bad btn-small" onClick={onRemove}>
            {fillTemplate(t('teamRemove'), { n })}
          </button>
        )}
      </div>
    </div>
  );
}

/** What a run of the whole team should take; the dollar figure counts up to each new value. */
function TeamTotal({ t, estimate, broken }: { t: T; estimate: TeamEstimateView | null; broken: boolean }) {
  const id = useId();
  const low = useCountUp(estimate?.lowUsd ?? 0);
  const high = useCountUp(estimate?.highUsd ?? 0);
  if (broken) return null;
  const known = estimate !== null && estimate.unknownRoles < estimate.roles.length;
  const min = String(minutesOf(estimate?.seconds ?? 0));
  const cost = (a: number, b: number) => fillTemplate(t('teamTotalCost'), { cost: range(t, a, b), min });
  return (
    <section className="team-total" aria-labelledby={id}>
      <h4 id={id} className="field-label">
        {t('teamTotal')}
      </h4>
      {estimate === null ? (
        <p className="team-says">{t('teamEstLoading')}</p>
      ) : !known ? (
        <p className="team-says">{t('teamTotalNone')}</p>
      ) : (
        <>
          <p className="team-total-figure">
            {estimate.highUsd > 0 ? (
              <>
                <span aria-hidden="true">{cost(low, high)}</span>
                <span className="sr-only">{cost(estimate.lowUsd, estimate.highUsd)}</span>
              </>
            ) : (
              fillTemplate(t('teamTotalTime'), { min })
            )}
          </p>
          <p className="field-hint">
            {[
              estimate.roles.some((e) => e.plan) && t('teamTotalPlan'),
              estimate.unknownRoles > 0 && fillTemplate(t('teamTotalUnknown'), { n: String(estimate.unknownRoles) }),
              t('teamTotalSendBack'),
            ]
              .filter(Boolean)
              .map((line) => (
                <span key={String(line)}>{line} </span>
              ))}
          </p>
        </>
      )}
    </section>
  );
}

function actualText(t: T, r: TeamRoleRunView): string {
  if (r.turns === 0) return t('teamActualNone');
  const min = String(minutesOf(r.seconds ?? 0));
  if (r.costUsd !== null) return fillTemplate(t('teamActualCost'), { cost: formatCost(r.costUsd), min });
  return fillTemplate(t('teamActualPlan'), { min });
}

const STOPPED: readonly TeamRunStatus[] = ['error', 'budget', 'cap', 'sent_back_limit'];

/** The team's last runs: each role's estimate beside what it really took; a capped role can be raised. */
function RunList({ t, runs, onRaise }: { t: T; runs: readonly TeamRunView[]; onRaise: (position: number, cap: number) => void }) {
  if (runs.length === 0) return <p className="team-says">{t('teamRunsNone')}</p>;
  return (
    <ol className="team-runs">
      {runs.map((run, runIndex) => (
        <li key={run.id} data-status={run.status}>
          <p className="team-run-status" data-bad={STOPPED.includes(run.status) || undefined}>
            {STOPPED.includes(run.status) && <LineIcon name="warning" size={16} />}
            <span>{t(STATUS_TEXT[run.status])}</span>
            <time className="row-end" dateTime={run.startedAt}>
              {startedAtWords(run.startedAt)}
            </time>
          </p>
          <ul>
            {run.roles.map((r, i) => (
              <li key={i} className="team-run-role" data-status={r.status}>
                <bdi className="team-run-name">{roleName(t, r.kind, r.label)}</bdi>
                <span>{actualText(t, r)}</span>
                <span className="field-hint">{fillTemplate(t('teamEstShort'), { text: estimateText(t, r.estimate) })}</span>
                {r.status === 'cap' && r.capUsd !== null && (
                  <span className="team-cap-stop">
                    <span className="field-error">{fillTemplate(t('teamCapStopped'), { role: roleName(t, r.kind, r.label), cap: formatCost(r.capUsd) })}</span>
                    {runIndex === 0 && r.capUsd < TEAM_CAP_MAX_USD && (
                      <button type="button" className="btn btn-small" onClick={() => onRaise(i, r.capUsd ?? 0)}>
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
  );
}
