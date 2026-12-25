import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { AddBotButton } from '../bots/AddBotButton';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { EmptyNote } from '../states/Blocks';
import { ViewHead } from '../states/ViewHead';
import { listTeams } from './api';
import { readyEngines, useEngineFacts } from './engineFacts';
import { keepDesks, keptDesks, type Desk } from './keptDrafts';
import { TEAM_NAME_MAX, draftOf, type ModelTeamView, type TeamDraft } from './model';
import { blankTeam, startHistory, stepHistory, teamFrom, type HistoryStep, type TeamHistory } from './teamDraft';
import { TeamEditor } from './TeamEditor';
import { TeamList } from './TeamList';
import './teams.css';

/** With every step back, while the app runs; what is not saved is there after a restart too (keptDrafts). */
const DESKS = new WeakMap<MajarraBridge, readonly Desk[]>();

interface TeamScreenProps {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  onClose: () => void;
  /** With no bots at all: the way to the first one. */
  onAddBot?: () => void;
  /** The chats to open; the owner opens the first. */
  onStarted: (threadIds: readonly string[]) => void;
}

/** Model teams: the person's own and the ready-made ones, and the page a team is designed on. */
export function TeamScreen({ bridge, bots, onClose, onStarted, onAddBot }: TeamScreenProps) {
  const t = useT();
  const id = useId();
  const [teams, setTeams] = useState<readonly ModelTeamView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const [desks, setDesksNow] = useState<readonly Desk[]>(() => DESKS.get(bridge) ?? keptDesks());
  /** The one just thrown away, for Undo. */
  const [dropped, setDropped] = useState<Desk | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const first = bots[0];
  const facts = useEngineFacts(bridge, first?.id ?? '');

  useEffect(() => {
    let live = true;
    void listTeams(bridge).then((r) => {
      if (!live) return;
      setFailed(!r.ok);
      if (r.ok) setTeams((now) => [...(now ?? []).filter((x) => !r.value.some((y) => y.id === x.id)), ...r.value]);
    });
    return () => {
      live = false;
    };
  }, [bridge, asked]);

  const setDesks = (next: (now: readonly Desk[]) => readonly Desk[]) =>
    setDesksNow((now) => {
      const after = next(now);
      DESKS.set(bridge, after);
      return after;
    });
  const savedOf = (draft: TeamDraft) => teams?.find((x) => x.id === draft.id);
  const isDirty = ({ now }: TeamHistory): boolean => {
    const saved = savedOf(now);
    return !saved || JSON.stringify(draftOf(saved)) !== JSON.stringify(now);
  };
  const unsaved = desks.filter((d) => d.history.past.length > 0 && isDirty(d.history));
  useEffect(() => keepDesks(bridge, unsaved));

  const show = (key: string, draft: TeamDraft) => {
    setDropped(null);
    setDesks((now) => (now.some((d) => d.key === key) ? now : [...now, { key, history: startHistory(draft) }]));
    setOpen(key);
  };
  const begin = (draft: TeamDraft) => {
    let n = 1;
    while (desks.some((d) => d.key === `new-${String(n)}`)) n += 1;
    show(`new-${String(n)}`, draft);
  };
  /** Back to the list. Nothing is kept of a team that was only looked at. */
  const leave = (desk: Desk) => {
    const keep = desk.history.past.length > 0 && isDirty(desk.history);
    if (!keep) setDesks((now) => now.filter((d) => d.key !== desk.key));
    setFrom(keep ? desk.key : desk.history.now.id);
    setOpen(null);
  };

  if (!first) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    };
    return (
      <section className="view team-list" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <ViewHead titleId={`${id}-title`} title={t('teamTitle')} intro={t('teamIntro')} headingRef={(h) => h?.focus()} onBack={onClose} />
        <EmptyNote icon="person" action={onAddBot && <AddBotButton onPress={onAddBot} />}>
          {t('teamNeedBots')}
        </EmptyNote>
      </section>
    );
  }

  const desk = desks.find((d) => d.key === open);
  if (desk) {
    const step = (next: HistoryStep) => setDesks((now) => now.map((d) => (d.key === desk.key ? { ...d, history: stepHistory(d.history, next) } : d)));
    return (
      <TeamEditor
        key={desk.key}
        bridge={bridge}
        bots={bots}
        history={desk.history}
        step={step}
        dirty={isDirty(desk.history)}
        saved={savedOf(desk.history.now)}
        onBack={() => leave(desk)}
        onSaved={(team) => setTeams((now) => [team, ...(now ?? []).filter((x) => x.id !== team.id)])}
        onDeleted={(teamId) => {
          setTeams((now) => (now ?? []).filter((x) => x.id !== teamId));
          setDesks((now) => now.filter((d) => d.key !== desk.key));
          setFrom(null);
          setOpen(null);
        }}
        onCopy={(draft) => begin({ ...draft, id: null, name: fillTemplate(t('teamCopyName'), { name: draft.name.trim() || t('teamNew') }).slice(0, TEAM_NAME_MAX) })}
        onStarted={onStarted}
      />
    );
  }

  const ready = readyEngines(facts);
  return (
    <TeamList
      bridge={bridge}
      bots={bots}
      teams={teams}
      failed={failed}
      onRetry={() => setAsked((n) => n + 1)}
      parked={unsaved.map((d) => ({ key: d.key, draft: d.history.now }))}
      dropped={dropped && dropped.history.now}
      onDrop={(key) => {
        setDropped(desks.find((d) => d.key === key) ?? null);
        setDesks((now) => now.filter((d) => d.key !== key));
      }}
      onBringBack={() => {
        if (dropped) setDesks((now) => [...now, dropped]);
        setDropped(null);
      }}
      preset={(p) => teamFrom(p, first.id, first.engine, ready)}
      from={from}
      onOpen={(team) => show(desks.find((d) => d.history.now.id === team.id)?.key ?? team.id, draftOf(team))}
      onGoOn={(key) => {
        setDropped(null);
        setOpen(key);
      }}
      onStart={(draft) => begin(draft ?? blankTeam(first.id, ready.includes(first.engine) ? first.engine : (ready[0] ?? first.engine)))}
      onImported={(team) => {
        setTeams((now) => [team, ...(now ?? [])]);
        show(team.id, draftOf(team));
      }}
      onStarted={onStarted}
      onClose={onClose}
    />
  );
}
