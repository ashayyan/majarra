import { useCallback, useEffect, useEffectEvent, useId, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { describe, EditorConfirm } from '../bots/editorFields';
import { BotTitle } from '../bots/BotTitle';
import { Choice, EditorPart } from '../bots/EditorSheet';
import { PickMenu } from '../chat/PickMenu';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { CloseButton } from '../states/CloseButton';
import { RowMenu, type RowMenuItem } from '../states/RowMenu';
import { SuhailNote } from '../states/SuhailNote';
import { ViewHead } from '../states/ViewHead';
import { deleteTeam, estimateTeam, exportTeamPack, openTeamChat, runTeam, saveTeam, startTeamGoal, teamRuns } from './api';
import { useEngineFacts } from './engineFacts';
import { EnginePick } from './EnginePick';
import {
  TEAM_CAP_MAX_USD,
  TEAM_GOAL_MAX,
  TEAM_NAME_MAX,
  draftOf,
  roleProblems,
  rolesOf,
  teamProblems,
  withEngine,
  type ModelTeamView,
  type TeamDraft,
  type TeamEstimateView,
  type TeamRoleDraft,
  type TeamRoleKind,
  type TeamRunView,
  type TeamStyle,
} from './model';
import { RoleSheet } from './RoleSheet';
import { RoleTile } from './RoleTile';
import { PROBLEM_TEXT, roleName, roleNote } from './roleWords';
import { SidekickSeat } from './SidekickSeat';
import { TEAM_ROLES_MAX, addRole, removeRole, sidekickOf, stepsOf, withStyle, type HistoryStep, type TeamHistory } from './teamDraft';
import { TeamRuns, TeamTotal, estimateText } from './TeamRuns';
import { TeamSteps } from './TeamSteps';
import { ASK_DELAY_MS, readTeamChecks, useTeamCheck } from './useTeamCheck';

/** How often a running team's progress is read again. */
const RUNS_POLL_MS = 3_000;
/** From this many roles on, the plans they use are worth a word. */
const MANY_ROLES = 8;
/** Kinds that change files: two of them side by side can get in each other's way. */
const EDITS: readonly TeamRoleKind[] = ['builder', 'executor', 'merger'];

const ERROR_TEXT: Readonly<Record<string, MessageKey>> = {
  NOT_FOUND: 'teamErrorGone',
  ENGINE_NOT_ALLOWED: 'teamErrorEngine',
  TEAMS_FULL: 'teamErrorFull',
};

interface Say {
  words: string;
  /** Something to put right. */
  bad?: true;
  action?: { label: string; run: () => void } | undefined;
}

/** What is typed in, where Ctrl+Z is the field's own. */
const isTyping = (on: Element): boolean => on.closest('input:not([type="checkbox"], [type="radio"]), textarea, select, [role="dialog"], [role="menu"]') !== null;

interface TeamEditorProps {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  history: TeamHistory;
  step: (step: HistoryStep) => void;
  /** Something is not saved yet. */
  dirty: boolean;
  /** The team as main has it. */
  saved: ModelTeamView | undefined;
  onBack: () => void;
  onSaved: (team: ModelTeamView) => void;
  onDeleted: (teamId: string) => void;
  onCopy: (draft: TeamDraft) => void;
  onStarted: (threadIds: readonly string[]) => void;
}

/** One team: its steps, its sidekick, and the ways to use it at once. */
export function TeamEditor({ bridge, bots, history, step, dirty, saved, onBack, onSaved, onDeleted, onCopy, onStarted }: TeamEditorProps) {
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
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Reading starts at the title; after that the focus goes where the last action asked, once it is there.
  useEffect(() => {
    if (focusNext.current === null) return;
    const target = page.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  const draft = history.now;
  const bot = bots.find((b) => b.id === draft.botId);
  const facts = useEngineFacts(bridge, draft.botId);
  const roles = rolesOf(draft);
  const checks = useTeamCheck(bridge, draft, roles);
  const [estimate, setEstimate] = useState<TeamEstimateView | null>(null);
  const [runsOf, setRunsOf] = useState<{ teamId: string; runs: TeamRunView[] } | null>(null);
  const [tried, setTried] = useState(false);
  const [goal, setGoal] = useState('');
  const [goalMissing, setGoalMissing] = useState(false);
  /** What is under way, so only its own button says so. */
  const [doing, setDoing] = useState<false | 'save' | 'chat' | 'message' | 'goal' | 'other'>(false);
  const [say, setSay] = useState<Say | null>(null);
  const [asking, setAsking] = useState(false);
  const [pack, setPack] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ roleId: string; start: string } | null>(null);

  // The estimate follows the roles, a moment after the last change.
  const rolesKey = JSON.stringify(roles);
  useEffect(() => {
    if (roles === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void estimateTeam(bridge, roles).then((r) => {
        if (live) setEstimate(r.ok ? r.value : null);
      });
    }, ASK_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rolesKey stands for roles
  }, [bridge, rolesKey]);

  // A saved team's last runs; read again while one is still running.
  const teamId = draft.id;
  const loadRuns = useCallback(
    (of: string) =>
      void teamRuns(bridge, of).then((r) => {
        if (alive.current && r.ok) setRunsOf({ teamId: of, runs: r.value });
      }),
    [bridge],
  );
  useEffect(() => {
    if (teamId !== null) loadRuns(teamId);
  }, [teamId, loadRuns]);
  const runs = runsOf !== null && runsOf.teamId === teamId ? runsOf.runs : [];
  const running = runs.find((r) => r.status === 'running');
  const isRunning = running !== undefined;
  useEffect(() => {
    if (!isRunning || teamId === null) return;
    const timer = setInterval(() => loadRuns(teamId), RUNS_POLL_MS);
    return () => clearInterval(timer);
  }, [isRunning, teamId, loadRuns]);

  // ---------- Changes, and the way back ----------

  const change = (next: TeamDraft, as?: string) => {
    step({ do: 'change', to: next, ...(as !== undefined && { as }) });
    setSay(null);
  };
  const setRoles = (next: TeamRoleDraft[]) => change({ ...draft, roles: next, quick: draft.quick && sidekickOf(next) !== undefined });
  const changeRole = (roleId: string, next: (r: TeamRoleDraft) => TeamRoleDraft, field: string) =>
    change({ ...draft, roles: draft.roles.map((r) => (r.id === roleId ? next(r) : r)) }, `${roleId}.${field}`);
  const undo = () => {
    step({ do: 'undo' });
    setSay(null);
  };
  const redo = () => {
    step({ do: 'redo' });
    setSay(null);
  };
  const onUndoKey = useEffectEvent((e: globalThis.KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const on = e.target as Element;
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y')) return;
    if (isTyping(on) || (on !== document.body && !page.current?.contains(on))) return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) redo();
    else undo();
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => onUndoKey(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const add = (kind: TeamRoleKind) => {
    const engine = kind === 'sidekick' ? (stepsOf(draft.roles)[0]?.[0]?.engine ?? 'claude') : (stepsOf(draft.roles).at(-1)?.[0]?.engine ?? 'claude');
    const next = addRole(draft.roles, kind, engine).map((r) => (r.kind === 'sidekick' && r.engine === 'claude' && r.model === '' ? { ...r, model: 'haiku' } : r));
    const made = next.find((r) => !draft.roles.some((x) => x.id === r.id));
    if (!made) return;
    setRoles(next);
    focusOn(`role-${made.id}`);
  };
  const remove = (roleId: string) => {
    const role = draft.roles.find((r) => r.id === roleId);
    if (!role) return;
    const at = draft.roles.indexOf(role);
    const next = removeRole(draft.roles, roleId);
    setSheet(null);
    setRoles(next);
    setSay({ words: fillTemplate(t('teamRemoved'), { role: roleName(t, role) }), action: { label: t('teamUndo'), run: undo } });
    focusOn(role.kind === 'sidekick' ? 'sidekick' : `role-${next[Math.max(0, at - 1)]?.id ?? ''}`);
  };

  // ---------- Save, try, use ----------

  const problems = teamProblems(draft);
  const toProblem = () => {
    if (problems.includes('nameBlank')) return focusOn('name');
    const role = draft.roles.find((r) => roleProblems(r).length > 0);
    const [wrong] = role ? roleProblems(role) : [];
    if (!role || !wrong) return focusOn('bot');
    if (wrong === 'modelInvalid') focusOn(`pick-${role.id}`);
    else setSheet({ roleId: role.id, start: wrong === 'labelBlank' ? 'name' : wrong });
  };
  const fail = (code: string, fallback: MessageKey) => setSay({ words: t(ERROR_TEXT[code] ?? fallback), bad: true });

  /** The team holds a key: the person takes it out, or says to save it as it is. */
  const holdsKey = (asIs: () => void, said?: true) =>
    // A yes covers the words, never the name of a model.
    setSay(said ? { words: t('keyOutToSave'), bad: true } : { words: t('teamSecret'), bad: true, action: { label: t('keySaveAsIs'), run: asIs } });

  /** Which role main refuses, and why. */
  const refusal = async (): Promise<string> => {
    if (roles === null) return t('teamErrorEngine');
    const now = await readTeamChecks(bridge, draft, roles);
    for (const role of draft.roles) {
      const note = roleNote(t, role, { facts, ...now, away: [], tried: false });
      if (note?.tone === 'bad') return fillTemplate(t('teamNotSaved'), { role: roleName(t, role), why: note.text });
    }
    return t('teamErrorEngine');
  };

  const persist = async (asIs: () => void, secretOk?: true): Promise<ModelTeamView | null> => {
    setTried(true);
    if (problems.length > 0 || roles === null) {
      toProblem();
      return null;
    }
    if (!dirty && saved) return saved;
    const answer = await saveTeam(bridge, draft, roles, secretOk);
    if (!alive.current) return null;
    if (!answer.ok) {
      if (answer.code === HELD) holdsKey(asIs, secretOk);
      else if (answer.code !== 'ENGINE_NOT_ALLOWED') fail(answer.code, 'teamErrorSave');
      else {
        const words = await refusal();
        if (alive.current) setSay({ words, bad: true });
      }
      return null;
    }
    step({ do: 'saved', from: draft, to: draftOf(answer.value) });
    onSaved(answer.value);
    return answer.value;
  };

  const save = async (secretOk?: true) => {
    if (doing) return;
    setDoing('save');
    const team = await persist(() => void save(true), secretOk);
    if (!alive.current) return;
    setDoing(false);
    if (team) setSay({ words: t('teamSavedNote') });
  };

  /** Saves what changed, then uses the team: a chat to write in, a message for it now, or a goal it works on until it is reached. */
  const start = async (how: 'chat' | 'message' | 'goal', secretOk?: true, teamOk?: true) => {
    if (doing) return;
    if (how !== 'chat' && goal.trim() === '') {
      setGoalMissing(true);
      return focusOn('goal');
    }
    setDoing(how);
    setSay(null);
    const team = await persist(() => void latest.current(how, secretOk, true), teamOk);
    if (!alive.current) return;
    if (!team) return setDoing(false);
    const started = await (how === 'message' ? runTeam(bridge, team.id, goal, secretOk) : how === 'goal' ? startTeamGoal(bridge, team, goal, secretOk) : openTeamChat(bridge, team));
    if (!alive.current) return;
    setDoing(false);
    if (started.ok) return onStarted(typeof started.value === 'string' ? [started.value] : started.value.threadIds);
    if (started.code === HELD) setSay({ words: t('teamGoalSecret'), bad: true, action: { label: t('teamGoalSecretOk'), run: () => void latest.current(how, true) } });
    else fail(started.code, 'teamErrorRun');
  };

  /** "Send it as it is" comes later: it goes with the team and the words as they are then. */
  const latest = useRef(start);
  useEffect(() => {
    latest.current = start;
  });

  // ---------- What else can be done with it ----------

  const erase = async () => {
    if (doing || teamId === null) return;
    setDoing('other');
    const answer = await deleteTeam(bridge, teamId);
    if (!alive.current) return;
    setDoing(false);
    setAsking(false);
    if (!answer.ok) return fail(answer.code, 'teamErrorDelete');
    onDeleted(teamId);
  };
  const share = async () => {
    if (teamId === null) return;
    const answer = await exportTeamPack(bridge, teamId);
    if (!alive.current) return;
    if (!answer.ok) return fail(answer.code, 'teamErrorShare');
    setPack(answer.value);
    focusOn('pack');
  };
  const copyPack = async () => {
    if (pack === null) return;
    try {
      const copied = typeof bridge.copyText === 'function' ? await bridge.copyText(pack) : (await navigator.clipboard.writeText(pack), true);
      if (alive.current && copied) setSay({ words: t('teamCopied') });
    } catch {
      // The text stays on screen to copy by hand.
    }
  };
  /** "Raise the cap": doubles the stopped role's cap (at most $100) and saves the team. */
  const raiseCap = async (roleId: string, cap: number, secretOk?: true) => {
    const next = { ...draft, roles: draft.roles.map((r) => (r.id === roleId ? { ...r, cap: String(Math.min(TEAM_CAP_MAX_USD, Math.round(cap * 200) / 100)) } : r)) };
    change(next);
    const nextRoles = rolesOf(next);
    if (nextRoles === null) return;
    const answer = await saveTeam(bridge, next, nextRoles, secretOk);
    if (!alive.current) return;
    if (!answer.ok && answer.code === HELD) return holdsKey(() => void raiseCap(roleId, cap, true), secretOk);
    if (!answer.ok) return fail(answer.code, 'teamErrorSave');
    step({ do: 'saved', from: next, to: draftOf(answer.value) });
    onSaved(answer.value);
    setSay({ words: t('teamSavedNote') });
  };

  const keepIt = () => {
    focusOn('title');
    setAsking(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (asking) keepIt();
    else onBack();
  };

  // ---------- The page ----------

  const noteOf = (role: TeamRoleDraft) => roleNote(t, role, { facts, ...checks, tried });
  const estimateOf = (role: TeamRoleDraft): string | undefined => {
    const e = estimate?.roles[draft.roles.indexOf(role)];
    return roles === null || !e ? undefined : estimateText(t, e);
  };
  const look = (role: TeamRoleDraft) => {
    const own = bots.find((b) => b.id === role.botId);
    return {
      color: own?.avatar ?? null,
      worksAs: own && own.id !== draft.botId ? own.name : undefined,
      working: running?.roles.some((r) => r.roleId === role.id && r.status === 'running') ?? false,
      note: noteOf(role),
      pick: (
        <EnginePick
          name={roleName(t, role)}
          value={role}
          facts={facts}
          estimate={estimateOf(role)}
          focusKey={`pick-${role.id}`}
          onEngine={(engine) => changeRole(role.id, (r) => withEngine(r, engine), 'engine')}
          onModel={(model) => changeRole(role.id, (r) => ({ ...r, model }), 'model')}
          onEffort={(effort) => changeRole(role.id, (r) => ({ ...r, effort }), 'effort')}
        />
      ),
    };
  };
  const sidekick = sidekickOf(draft.roles);
  const steps = stepsOf(draft.roles);
  const open = sheet && draft.roles.find((r) => r.id === sheet.roleId);
  const notes: MessageKey[] = [];
  if (draft.style === 'compare') notes.push('teamCompareNote');
  else if (steps.some((s) => s.filter((r) => EDITS.includes(r.kind)).length > 1)) notes.push('teamSameFolder');
  if (draft.roles.length >= MANY_ROLES) notes.push('teamManyRoles');
  const nameError = tried && problems.includes('nameBlank') ? t(PROBLEM_TEXT.nameBlank) : null;
  const goalError = goalMissing && goal.trim() === '' ? t('teamProblemGoal') : null;
  const undoButton = (way: 'undo' | 'redo', can: boolean, press: () => void): ReactNode => (
    <button
      type="button"
      className="btn btn-icon"
      aria-label={t(way === 'undo' ? 'teamUndo' : 'teamRedo')}
      title={t(way === 'undo' ? 'teamUndo' : 'teamRedo')}
      aria-keyshortcuts={way === 'undo' ? 'Control+Z' : 'Control+Shift+Z'}
      aria-disabled={!can || undefined}
      onClick={press}
    >
      <LineIcon name={way} />
    </button>
  );
  const more: RowMenuItem[] = [
    { id: 'copy', label: t('teamCopyOf'), icon: 'copy', run: () => onCopy(draft) },
    ...(teamId === null
      ? []
      : [
          { id: 'share', label: t('teamExport'), icon: 'upload' as const, run: () => void share() },
          {
            id: 'delete',
            label: t('teamDelete'),
            icon: 'trash' as const,
            bad: true,
            run: () => {
              focusOn('keep');
              setAsking(true);
            },
          },
        ]),
  ];

  return (
    <section ref={page} className="view team-page" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <ViewHead
        titleId={`${id}-title`}
        title={<bdi>{draft.name.trim() || t('teamNew')}</bdi>}
        back={t('teamSaved')}
        onBack={onBack}
        aside={dirty && <span className="team-unsaved">{t('teamUnsaved')}</span>}
        actions={
          <>
            {undoButton('undo', history.past.length > 0, undo)}
            {undoButton('redo', history.future.length > 0, redo)}
            <RowMenu label={fillTemplate(t('teamMore'), { role: draft.name.trim() || t('teamNew') })} items={more} />
            <button type="button" className="btn" aria-disabled={doing !== false || undefined} onClick={() => void save()}>
              {doing === 'save' ? t('teamSaving') : t('teamSave')}
            </button>
          </>
        }
      />
      <div className="team-say" aria-live="polite">
        {say && !say.bad && (
          <div className="team-say-bar">
            <p>{say.words}</p>
            {say.action && (
              <button type="button" className="btn btn-small" onClick={say.action.run}>
                {say.action.label}
              </button>
            )}
          </div>
        )}
      </div>
      {say?.bad && (
        <SuhailNote
          action={
            say.action && (
              <button type="button" className="btn btn-small" onClick={say.action.run}>
                {say.action.label}
              </button>
            )
          }
        >
          <p className="suhail-note-text">{say.words}</p>
        </SuhailNote>
      )}
      {asking && (
        <EditorConfirm
          title={<BotTitle template={t('botDeleteTitle')} name={saved?.name ?? draft.name} />}
          body={t('teamDeleteBody')}
          keep={t('botDeleteKeep')}
          confirm={t('botDeleteConfirm')}
          busy={doing !== false}
          onKeep={keepIt}
          onConfirm={() => void erase()}
        />
      )}
      {pack !== null && (
        <div className="team-pack">
          <div className="team-pack-head">
            <label htmlFor={`${id}-pack`} className="field-label">
              {t('teamExport')}
            </label>
            <CloseButton
              onClose={() => {
                setPack(null);
                focusOn('title');
              }}
            />
          </div>
          <textarea id={`${id}-pack`} className="field team-pack-text" rows={6} readOnly data-focus="pack" aria-describedby={`${id}-pack-hint`} value={pack} />
          <p id={`${id}-pack-hint`} className="field-hint">
            {t('teamExportHint')}
          </p>
          <button type="button" className="btn btn-small" onClick={() => void copyPack()}>
            {t('teamCopy')}
          </button>
        </div>
      )}

      <div className="team-top">
        <div className="field-group team-name">
          <label className="field-label" htmlFor={`${id}-name`}>
            {t('teamName')}
          </label>
          <input
            id={`${id}-name`}
            className="field"
            dir="auto"
            autoComplete="off"
            maxLength={TEAM_NAME_MAX}
            placeholder={t('teamNamePlaceholder')}
            value={draft.name}
            data-focus="name"
            aria-invalid={nameError !== null || undefined}
            aria-describedby={describe(nameError !== null && `${id}-name-bad`)}
            onChange={(e) => change({ ...draft, name: e.target.value }, 'name')}
          />
          {nameError !== null && (
            <p id={`${id}-name-bad`} className="field-error">
              {nameError}
            </p>
          )}
        </div>
        <fieldset className="field-group">
          <legend className="field-label">{t('teamStyle')}</legend>
          <div className="choices">
            {(['work', 'compare'] as const satisfies readonly TeamStyle[]).map((style) => (
              <Choice key={style} name={`${id}-style`} checked={draft.style === style} onChange={() => change(withStyle(draft, style))}>
                {t(style === 'work' ? 'teamStyleWork' : 'teamStyleCompare')}
              </Choice>
            ))}
          </div>
        </fieldset>
        <div className="field-group">
          <p className="field-label">{t('teamBot')}</p>
          <PickMenu name={t('teamBot')} icon="planet" current={bot?.name ?? t('teamBotPick')} value={bot?.id} options={bots.map((b) => ({ value: b.id, label: b.name }))} onPick={(botId) => change({ ...draft, botId })} />
        </div>
      </div>

      <section className="team-work" aria-labelledby={`${id}-steps`} aria-describedby={`${id}-how`}>
        <h3 id={`${id}-steps`} className="sr-only">
          {t('teamRoles')}
        </h3>
        <TeamSteps roles={draft.roles} look={look} onMove={(next, roleId) => {
            setRoles(next);
            focusOn(`role-${roleId}`);
          }} onOpen={(roleId) => setSheet({ roleId, start: 'name' })} onAdd={add} onRemove={remove} />
        <p id={`${id}-how`} className="field-hint team-how">
          {t('teamHow')}
        </p>
        {notes.map((key) => (
          <p key={key} className="field-hint team-how">
            {t(key)}
          </p>
        ))}
      </section>

      <SidekickSeat
        quick={draft.quick}
        asks={draft.asks}
        canAdd={draft.roles.length < TEAM_ROLES_MAX}
        onAdd={() => add('sidekick')}
        onQuick={(quick) => change({ ...draft, quick })}
        onAsks={(asks) => change({ ...draft, asks })}
      >
        {sidekick && (
          <RoleTile
            role={sidekick}
            {...look(sidekick)}
            onOpen={() => setSheet({ roleId: sidekick.id, start: 'name' })}
            onKeyDown={(e) => {
              if (e.key !== 'Delete') return;
              e.preventDefault();
              remove(sidekick.id);
            }}
            menu={[
              { id: 'open', label: t('teamChange'), icon: 'edit', run: () => setSheet({ roleId: sidekick.id, start: 'name' }) },
              { id: 'remove', label: t('teamRemove'), icon: 'trash', bad: true, run: () => remove(sidekick.id) },
            ]}
          />
        )}
      </SidekickSeat>

      <section className="team-try" aria-labelledby={`${id}-try`}>
        <h3 id={`${id}-try`}>{t('teamTry')}</h3>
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
            placeholder={t('teamGoalPlaceholder')}
            value={goal}
            data-focus="goal"
            aria-invalid={goalError !== null || undefined}
            aria-describedby={describe(goalError !== null && `${id}-goal-bad`)}
            onChange={(e) => {
              setGoal(e.target.value);
              setSay(null);
            }}
          />
          {goalError !== null && (
            <p id={`${id}-goal-bad`} className="field-error">
              {goalError}
            </p>
          )}
        </div>
        <TeamTotal estimate={roles === null ? null : estimate} broken={roles === null} />
        <div className="editor-actions">
          <button type="button" className="btn btn-primary" aria-disabled={doing !== false || undefined} onClick={() => void start('message')}>
            {t(doing === 'message' ? 'teamRunning' : 'teamRun')}
          </button>
          <button type="button" className="btn" aria-disabled={doing !== false || undefined} onClick={() => void start('goal')}>
            <LineIcon name="goal" size={16} />
            {t(doing === 'goal' ? 'teamRunning' : 'teamRunGoal')}
          </button>
          <button type="button" className="btn btn-quiet" aria-disabled={doing !== false || undefined} onClick={() => void start('chat')}>
            {t(doing === 'chat' ? 'teamOpening' : 'teamUseChat')}
          </button>
        </div>
      </section>

      {teamId !== null && (
        <EditorPart id={`${id}-runs`} title={t('teamRuns')}>
          <TeamRuns runs={runs} onRaise={(roleId, cap) => void raiseCap(roleId, cap)} />
        </EditorPart>
      )}

      {open && sheet && (
        <RoleSheet
          role={open}
          teamBot={bot}
          bots={bots}
          facts={facts}
          note={noteOf(open)}
          start={sheet.start}
          tried={tried}
          estimate={estimateOf(open)}
          onChange={(next, field) => changeRole(open.id, next, field)}
          onRemove={open.kind !== 'sidekick' && steps.flat().length < 2 ? undefined : () => remove(open.id)}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  );
}
