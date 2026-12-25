import { useEffect, useEffectEvent, useId, useState, type ReactNode } from 'react';
import { listBots, type BotSummary, type MajarraBridge } from '../bridge';
import { formatLatency } from '../chat/replyMeta';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { isJobActive } from '../jobs/api';
import { useJob } from '../jobs/useJob';
import type { PlanetColor } from '../planets/looks';
import { WorkPanelSlot } from '../shell/WorkPanel';
import { useThisWorkPanel } from '../shell/workPanelStore';
import { continueTeam, listTeams } from './api';
import { isAtWork, type LiveHelper, type LiveRole, type TeamLiveView } from './live';
import { LiveRow } from './LiveRow';
import type { ModelTeamView } from './model';
import { stepsOf } from './teamDraft';
import { STATUS_TEXT } from './TeamRuns';
import { useTeamLive, type SeenLive } from './useTeamLive';
import './teams.css';

export interface TeamPanelProps {
  bridge: MajarraBridge;
  threadId: string;
  onOpenThread?: ((threadId: string) => void) | undefined;
}

/** The work panel's Team tab: every role and helper of this chat at work. A chat with neither has no such tab. */
export function TeamPanel({ bridge, threadId, onOpenThread }: TeamPanelProps): ReactNode {
  const seen = useTeamLive(bridge, threadId);
  const work = useThisWorkPanel();
  const runs = seen !== null && seen.live.teamRunId !== null && seen.live.status === 'running' && seen.live.threadId === threadId;
  // The first time a team works in a chat it can be watched without looking for it.
  const show = useEffectEvent(() => work?.once(`team:${threadId}`, 'team'));
  useEffect(() => {
    if (runs) show();
  }, [runs]);
  // Nothing in the chat says that Majarra closed on the team, nor where Go on is.
  const cut = seen !== null && seen.live.status === 'interrupted' && seen.live.threadId === threadId ? unfinished(seen.live) : null;
  const showCut = useEffectEvent((teamRunId: string) => work?.once(`team-cut:${teamRunId}`, 'team'));
  useEffect(() => {
    if (cut !== null) showCut(cut);
  }, [cut]);
  if (seen === null) return null;
  const waits = [...seen.live.roles, ...seen.live.helpers].some((r) => r.state === 'needs_you');
  return (
    <WorkPanelSlot tab="team" needsYou={waits}>
      <TeamAtWork key={seen.live.teamRunId ?? threadId} bridge={bridge} threadId={threadId} seen={seen} onOpenThread={onOpenThread} />
    </WorkPanelSlot>
  );
}

/** Ticks once a second while something works. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** The colour of each role's own bot, as the team is now: a run does not say which bot its roles work as. */
function useRoleColors(bridge: MajarraBridge, teamId: string | null): (roleId: string | null) => PlanetColor | null {
  const [known, setKnown] = useState<{ team: ModelTeamView | undefined; bots: readonly BotSummary[] }>({ team: undefined, bots: [] });
  useEffect(() => {
    let live = true;
    void Promise.all([listTeams(bridge), listBots(bridge)]).then(([teams, bots]) => {
      if (live) setKnown({ team: teams.ok ? teams.value.find((x) => x.id === teamId) : undefined, bots: bots.ok ? bots.bots : [] });
    });
    return () => {
      live = false;
    };
  }, [bridge, teamId]);
  return (roleId) => {
    const botId = known.team?.roles.find((r) => r.id === roleId)?.botId;
    return known.bots.find((b) => b.id === botId)?.avatar ?? null;
  };
}

/** A run that ended before its steps did, and may go on. */
const unfinished = ({ teamRunId, status, roles }: TeamLiveView): string | null => (status !== 'running' && status !== 'done' && roles.some((r) => r.stage !== null && r.state !== 'done') ? teamRunId : null);

/** What ended: a turn that left a role without its own, or a goal still open, is not all of the work. */
const statusText = ({ status, roles }: TeamLiveView, goalOpen: boolean): MessageKey =>
  status === 'done' && (goalOpen || roles.some((r) => r.stage !== null && r.state === 'waiting')) ? 'teamTurnDone' : STATUS_TEXT[status];

function TeamAtWork({ bridge, threadId, seen: { live, at }, onOpenThread }: { bridge: MajarraBridge; threadId: string; seen: SeenLive } & Pick<TeamPanelProps, 'onOpenThread'>) {
  const t = useT();
  const id = useId();
  const [going, setGoing] = useState(false);
  const [stuck, setStuck] = useState(false);
  const colorOf = useRoleColors(bridge, live.teamId);
  const { job } = useJob(bridge, live.threadId);
  const goal = live.status !== 'running' && job !== null && isJobActive(job) ? job : null;
  const now = useNow(live.roles.some((r) => isAtWork(r.state)));

  const timeOf = (r: LiveRole): string | null => {
    // A role that waits for the person, or for the sidekick, does not count that time as its own.
    const seconds = r.seconds + (r.state === 'working' || r.state === 'sent_back' ? Math.max(0, now - at) / 1000 : 0);
    return seconds >= 1 ? formatLatency(Math.floor(seconds) * 1000) : null;
  };
  const helper = (h: LiveHelper) => <LiveRow key={h.threadId} bridge={bridge} name={h.title} small kind={live.roles.find((r) => r.roleId === h.roleId)?.kind ?? 'sidekick'} color={colorOf(h.roleId)} state={h.state} used={h.used} threadId={h.threadId} onOpen={onOpenThread} />;
  const role = (r: LiveRole) => {
    const own = live.helpers.filter((h) => h.roleId === r.roleId);
    return (
      <LiveRow key={r.roleId} bridge={bridge} name={r.label} kind={r.kind} color={colorOf(r.roleId)} state={r.state} used={r.used} planned={r.planned} time={timeOf(r)} threadId={r.threadId} onOpen={onOpenThread}>
        {own.length > 0 && (
          <ul className="team-live-helpers" aria-label={fillTemplate(t('teamLiveHelpersOf'), { role: r.label })}>
            {own.map(helper)}
          </ul>
        )}
      </LiveRow>
    );
  };
  const left = unfinished(live);
  const goOn = async () => {
    if (left === null || going) return;
    setGoing(true);
    const answer = await continueTeam(bridge, left);
    setGoing(false);
    setStuck(!answer.ok);
  };

  const sidekick = live.roles.find((r) => r.stage === null);
  const loose = live.helpers.filter((h) => !live.roles.some((r) => r.roleId === h.roleId));
  const facts = [
    live.sentBack === 1 ? t('teamLiveSentBackOne') : live.sentBack > 1 && fillTemplate(t('teamLiveSentBack'), { n: String(live.sentBack) }),
    sidekick !== undefined && live.asks.used > 0 && fillTemplate(t('teamLiveAsks'), { n: String(live.asks.used), max: String(live.asks.max) }),
  ].filter((x) => typeof x === 'string');
  return (
    <section className="team-live" aria-labelledby={`${id}-name`}>
      <header>
        <h2 id={`${id}-name`} dir="auto">
          {live.teamName || t('teamLiveHelpers')}
        </h2>
        <p role="status">
          {t(statusText(live, goal !== null))}
          {goal && (
            <>
              {'. '}
              {goal.status === 'blocked' ? <span data-needs-you="">{t('teamGoalWaits')}</span> : t('teamGoalOn')}
            </>
          )}
        </p>
        {facts.length > 0 && <p>{facts.join('. ')}.</p>}
        {live.threadId !== threadId && onOpenThread && (
          <button type="button" className="btn btn-small" onClick={() => onOpenThread(live.threadId)}>
            {t('teamLiveTop')}
          </button>
        )}
        {left !== null && (
          <div className="team-live-on-again">
            <button type="button" className="btn" aria-disabled={going || undefined} aria-describedby={`${id}-again`} onClick={() => void goOn()}>
              {t('teamLiveGoOn')}
            </button>
            <p id={`${id}-again`} className="field-hint">
              {t('teamLiveGoOnHint')}
            </p>
          </div>
        )}
        {stuck && (
          <p role="alert" className="field-error">
            {t('teamLiveGoOnFailed')}
          </p>
        )}
      </header>
      {live.roles.length > 0 && (
        <ol className="team-live-steps" aria-label={t('teamRoles')}>
          {stepsOf(live.roles).map((step) => (
            <li key={step[0]?.roleId} className="team-live-step" data-many={step.length > 1 || undefined}>
              {step.length > 1 && <p className="team-step-says">{t('teamSideBySide')}</p>}
              <ul>{step.map(role)}</ul>
            </li>
          ))}
        </ol>
      )}
      {sidekick && <ul className="team-live-side">{role(sidekick)}</ul>}
      {loose.length > 0 && (
        <ul className="team-live-loose" aria-label={t('teamLiveHelpers')}>
          {loose.map(helper)}
        </ul>
      )}
    </section>
  );
}
