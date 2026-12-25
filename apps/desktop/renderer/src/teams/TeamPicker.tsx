import { useEffect, useId, useRef, useState } from 'react';
import { listBots, type MajarraBridge } from '../bridge';
import { Popover } from '../boards/Popover';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { LoadError } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { listTeams, saveTeam } from './api';
import { readEngineFacts, readyEngines } from './engineFacts';
import { rolesOf, type ModelTeamView } from './model';
import { roleName } from './roleWords';
import { PRESET_TEXT, TEAM_PRESETS, teamFrom, type TeamPreset } from './teamDraft';
import type { ChatTeam, PickedTeam } from './useChatTeam';

/** Why main left the chat as it was. */
const REFUSED: Readonly<Record<string, MessageKey>> = {
  BUSY: 'teamUseBusy',
  CHAT_NOT_ALLOWED: 'teamUseNotHere',
  NOT_FOUND: 'teamErrorGone',
  TEAMS_FULL: 'teamErrorFull',
  ENGINE_NOT_ALLOWED: 'teamErrorEngine',
};

interface TeamPickerProps {
  bridge: MajarraBridge;
  anchor: string;
  /** The chat's bot, which a ready-made team then works as; null: the first bot. */
  botId: string | null;
  team: ChatTeam;
  /** A team is on: the person goes on writing. */
  onUsed: () => void;
}

/** The person's teams, each one press from this chat, and the ready-made ones, which are kept as theirs when picked. */
export function TeamPicker({ bridge, anchor, botId, team, onUsed }: TeamPickerProps) {
  const t = useT();
  const id = useId();
  const [teams, setTeams] = useState<readonly ModelTeamView[] | 'failed' | null>(null);
  const [asked, setAsked] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void listTeams(bridge).then((answer) => {
      if (alive.current) setTeams(answer.ok ? answer.value : 'failed');
    });
    return () => {
      alive.current = false;
    };
  }, [bridge, asked]);

  const take = async (picked: PickedTeam) => {
    if (busy !== null) return;
    setBusy(picked.id);
    setProblem(null);
    const used = await team.use(picked);
    if (!alive.current) return;
    setBusy(null);
    if (used) onUsed();
  };
  /** A ready-made team goes on the engines that are ready, is kept, and is on. */
  const takeReady = async (preset: TeamPreset) => {
    if (busy !== null) return;
    setBusy(preset);
    setProblem(null);
    const bots = await listBots(bridge);
    const as = botId ?? (bots.ok ? bots.bots[0]?.id : undefined);
    if (as === undefined) {
      setBusy(null);
      return setProblem('NOT_FOUND');
    }
    const draft = teamFrom(preset, as, 'claude', readyEngines(await readEngineFacts(bridge, as)));
    const saved = await saveTeam(bridge, draft, rolesOf(draft) ?? []);
    const used = saved.ok && (await team.use(saved.value));
    if (!alive.current) return;
    setBusy(null);
    if (!saved.ok) setProblem(saved.code);
    else if (used) onUsed();
    else setAsked((n) => n + 1);
  };

  const code = problem ?? team.refused;
  const own = Array.isArray(teams) ? (teams as readonly ModelTeamView[]) : [];
  const ready = teams === null || teams === 'failed' ? [] : TEAM_PRESETS.filter((p) => !own.some((x) => x.name === t(PRESET_TEXT[p].name)));
  return (
    <Popover anchor={anchor} label={t('teamUse')} onClose={() => team.setPicking(false)}>
      <div className="team-picker">
        {code !== null && (
          <SuhailNote>
            <p className="suhail-note-text">{t(REFUSED[code] ?? 'teamUseFailed')}</p>
          </SuhailNote>
        )}
        {teams === 'failed' && (
          <LoadError
            onRetry={() => {
              setTeams(null);
              setAsked((n) => n + 1);
            }}
          >
            {t('teamErrorList')}
          </LoadError>
        )}
        {own.length > 0 && (
          <section aria-labelledby={`${id}-own`}>
            <h3 id={`${id}-own`} className="pick-title">
              {t('teamSaved')}
            </h3>
            {own.map((x) => (
              <button key={x.id} type="button" className="row" aria-pressed={team.on?.id === x.id} aria-describedby={`${id}-${x.id}`} aria-disabled={busy !== null || undefined} onClick={() => void (team.on?.id === x.id ? onUsed() : take(x))}>
                <span className="row-text" dir="auto">
                  <b>{x.name}</b>
                  <small id={`${id}-${x.id}`} aria-hidden="true">
                    {x.roles.map((r) => roleName(t, r)).join(', ')}
                  </small>
                </span>
                {busy === x.id ? <span className="row-end">{t('teamUsing')}</span> : team.on?.id === x.id && <LineIcon name="check" size={16} className="row-end" />}
              </button>
            ))}
          </section>
        )}
        {ready.length > 0 && (
          <section aria-labelledby={`${id}-ready`}>
            <h3 id={`${id}-ready`} className="pick-title">
              {t('teamUseReady')}
            </h3>
            {ready.map((p) => (
              <button key={p} type="button" className="row" aria-describedby={`${id}-${p}`} aria-disabled={busy !== null || undefined} onClick={() => void takeReady(p)}>
                <span className="row-text">
                  <b>{t(PRESET_TEXT[p].name)}</b>
                  <small id={`${id}-${p}`} aria-hidden="true">
                    {t(PRESET_TEXT[p].about)}
                  </small>
                </span>
                {busy === p && <span className="row-end">{t('teamUsing')}</span>}
              </button>
            ))}
          </section>
        )}
        <p className="field-hint">{t('teamUseHint')}</p>
      </div>
    </Popover>
  );
}
