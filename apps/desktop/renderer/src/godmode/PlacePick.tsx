import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import type { MachineProblem, MachineView } from '../settings/machines';
import { LoadError } from '../states/Blocks';
import { Pick } from './Pick';
import { HERE, notYet, type usePlace } from './usePlace';

const PROBLEM: Readonly<Record<MachineProblem, MessageKey>> = {
  tool_missing: 'machineProblemToolMissing',
  unreachable: 'machineProblemUnreachable',
  host_key: 'machineProblemHostKey',
  auth: 'machineProblemAuth',
  no_container: 'machineProblemNoContainer',
  no_distro: 'machineProblemNoDistro',
  unknown: 'machineProblemUnknown',
};

const nameOf = (id: string, machines: readonly MachineView[]) => machines.find((m) => m.id === id)?.name ?? '';

/** Where God mode works: this PC or one of the person's computers. For a bot in all its chats it is where that bot works. */
export function PlacePick({ name, place, wholeBot }: { name: string; place: ReturnType<typeof usePlace>; wholeBot: boolean }) {
  const t = useT();
  const { places, check } = place;
  let line: string | null = null;
  if (place.status === 'loading') line = t('godPlaceLoading');
  else if (check === 'checking') line = t('machineChecking');
  else if (check !== null) line = check.problem !== null ? t(PROBLEM[check.problem]) : t(check.clis.length === 0 ? 'machineCheckNoClis' : 'godPlaceReady');
  const bad = check !== null && check !== 'checking' && (check.problem !== null || check.clis.length === 0);

  const machines = places?.machines ?? [];
  const at = wholeBot ? place.botPlace : place.place;
  return (
    <fieldset className="god-field">
      <legend>{t('godPlace')}</legend>
      {wholeBot ? (
        <p className="god-place-bot">{at === null ? '' : at === HERE ? t('machineThisPc') : nameOf(at, machines)}</p>
      ) : (
        <div className="god-picks">
          <Pick name={name} label={t('machineThisPc')} on={at === HERE} disabled={places !== null && places.bot !== null} onPick={() => place.pick(HERE)} />
          {machines.map((m) => (
            <Pick key={m.id} name={name} label={m.name} on={at === m.id} disabled={notYet(m)} onPick={() => place.pick(m.id)} />
          ))}
        </div>
      )}
      {place.status === 'error' && <LoadError onRetry={place.retry}>{t('godPlaceUnknown')}</LoadError>}
      {line && (
        <p className={bad ? 'field-error' : 'field-hint'} role="status">
          {line}
        </p>
      )}
      {wholeBot && <p className="field-hint">{t('godPlaceBot')}</p>}
      {!wholeBot && places && places.bot !== null && <p className="field-hint">{fillTemplate(t('godPlaceNotHere'), { place: nameOf(places.bot, machines) })}</p>}
      {!wholeBot && places && machines.length === 0 && <p className="field-hint">{t('machineWorksOnNone')}</p>}
      {!wholeBot && machines.some(notYet) && <p className="field-hint">{t('machineWindowsServerLater')}</p>}
    </fieldset>
  );
}
