import { useEffect, useEffectEvent, useId, useState } from 'react';
import { BOT_ENGINE_CHOICES, GOD_MODE_ATTENDED_MINUTES, type BotEngineChoice, type MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { HELD, HeldKey } from '../godmode/HeldKey';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { checkTeam, getChatTeam, saveTeam, type RoleRefusal } from './api';
import { readEngineFacts, readyEngines } from './engineFacts';
import { draftOf, TEAM_BACKUPS_MAX, type ModelTeamView } from './model';
import { refusedWords, runsOn } from './roleWords';
import './teams.css';

export interface TeamCheckProps {
  bridge: MajarraBridge;
  threadId: string;
  /** How long God mode would run. */
  minutes: number;
  /** Whether the chat's team may work that long alone; until it is called, it may. */
  onCheck: (ok: boolean) => void;
}

/** An engine that is ready and may work with nobody there, one on a plan first. */
async function backupFor(bridge: MajarraBridge, team: ModelTeamView): Promise<BotEngineChoice | null> {
  const facts = await readEngineFacts(bridge, team.botId);
  const may = (e: BotEngineChoice) => facts[e].state === 'ready' && facts[e].allowed && facts[e].alone;
  return readyEngines(facts).find(may) ?? BOT_ENGINE_CHOICES.find(may) ?? null;
}

/** In God mode's sheet: the roles of the chat's team that may not work alone, and the backup that may. */
export function TeamCheck({ bridge, threadId, minutes, onCheck }: TeamCheckProps) {
  const t = useT();
  const id = useId();
  const unattended = minutes > GOD_MODE_ATTENDED_MINUTES;
  const [asked, setAsked] = useState(0);
  const [found, setFound] = useState<{ team: ModelTeamView; problems: RoleRefusal[]; backup: BotEngineChoice | null } | null>(null);
  const [adding, setAdding] = useState(false);
  /** Why the backup was not added, by main's code. */
  const [failed, setFailed] = useState<string | null>(null);
  const tell = useEffectEvent(onCheck);
  useEffect(() => {
    let live = true;
    void (async () => {
      const team = await getChatTeam(bridge, threadId);
      // Not started on a team that is still being asked about.
      if (live && team !== null) tell(false);
      const check = team && (await checkTeam(bridge, team.id, unattended));
      const problems = check?.ok ? check.value : [];
      const stuck = problems.some((p) => p.backup === null);
      const backup = team !== null && stuck ? await backupFor(bridge, team) : null;
      if (!live) return;
      setFound(team && { team, problems, backup });
      tell(!stuck);
    })();
    return () => {
      live = false;
    };
  }, [bridge, threadId, unattended, asked]);

  if (found === null || found.problems.length === 0) return null;
  const { team, problems, backup } = found;
  const stuck = problems.filter((p) => p.backup === null);
  const add = async (engine: BotEngineChoice, secretOk?: true) => {
    if (adding) return;
    setAdding(true);
    const roles = team.roles.map((r) => (stuck.some((p) => p.roleId === r.id) ? { ...r, backups: [{ engine, model: null }, ...r.backups].slice(0, TEAM_BACKUPS_MAX) } : r));
    const saved = await saveTeam(bridge, draftOf(team), roles, secretOk);
    setAdding(false);
    setFailed(saved.ok ? null : saved.code);
    if (saved.ok) setAsked((n) => n + 1);
  };
  return (
    <section className="team-away" aria-labelledby={id}>
      <h3 id={id}>{fillTemplate(t(unattended ? 'teamAwayTitle' : 'teamHereTitle'), { name: team.name })}</h3>
      <ul>
        {problems.flatMap(({ roleId, code, backup: at }) => {
          const role = team.roles.find((r) => r.id === roleId);
          if (!role) return [];
          const stand = at === null ? undefined : role.backups[at];
          const why = refusedWords(t, code, role.engine);
          return (
            <li key={roleId} data-stuck={stand === undefined || undefined}>
              <LineIcon name={stand ? 'info' : 'warning'} size={16} />
              <span>{stand ? fillTemplate(t('teamAwayBackup'), { role: role.label, backup: runsOn(t, stand), why }) : fillTemplate(t('teamAwayStuck'), { role: role.label, why })}</span>
            </li>
          );
        })}
      </ul>
      {stuck.length > 0 &&
        (backup === null ? (
          <p className="field-hint">{t('teamAwayNone')}</p>
        ) : (
          <button type="button" className="btn btn-small" aria-disabled={adding || undefined} onClick={() => void add(backup)}>
            {fillTemplate(t('teamAwayAdd'), { engine: engineName(backup) })}
          </button>
        ))}
      {failed === HELD && backup !== null && <HeldKey saves busy={adding} onSendAsIs={() => void add(backup, true)} />}
      {failed !== null && failed !== HELD && (
        <p role="alert" className="field-error">
          {t('teamErrorSave')}
        </p>
      )}
    </section>
  );
}
