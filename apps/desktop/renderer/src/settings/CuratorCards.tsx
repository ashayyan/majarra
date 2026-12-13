import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { archiveSkill, curatorSuggestions, keepSkillActive, type SkillView } from '../skills/api';

/**
 * P8-B4: the skill curator's suggestions, shown with what Majarra learned. A skill unused for 30
 * days is suggested for the archive; it moves only when the person presses Archive, and comes
 * back from Skills in the memory panel. Not now keeps it, and it is not suggested for 30 days.
 * Renders nothing while there is nothing to suggest or main has no curator.
 */
export function CuratorCards({ bridge, onCount }: { bridge: MajarraBridge; onCount?: (count: number) => void }) {
  const t = useT();
  const [suggestions, setSuggestions] = useState<SkillView[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; alert: boolean } | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void curatorSuggestions(bridge).then((result) => {
      if (alive.current && result.ok) setSuggestions(result.value);
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  useEffect(() => {
    onCount?.(suggestions.length);
  }, [suggestions.length, onCount]);

  const decide = async (skill: SkillView, archive: boolean) => {
    setBusy(true);
    const ref = { name: skill.name, botId: skill.botId };
    const result = archive ? await archiveSkill(bridge, ref) : await keepSkillActive(bridge, ref);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNote({ text: t('curatorFailed'), alert: true });
      return;
    }
    // False: the skill was already gone or moved; either way it no longer waits here.
    setSuggestions((list) => list.filter((s) => !(s.name === skill.name && s.botId === skill.botId)));
    setNote({ text: fillTemplate(t(archive ? 'curatorArchived' : 'curatorKeptActive'), { name: skill.name }), alert: false });
  };

  if (suggestions.length === 0 && note === null) return null;
  return (
    <>
      {suggestions.length > 0 && (
        <ul className="learned-list" aria-label={t('curatorListLabel')}>
          {suggestions.map((skill) => (
            <CuratorCard
              key={`${skill.botId ?? ''}/${skill.name}`}
              skill={skill}
              busy={busy}
              onArchive={() => void decide(skill, true)}
              onNotNow={() => void decide(skill, false)}
            />
          ))}
        </ul>
      )}
      {note && (
        <p className="sand small" role={note.alert ? 'alert' : 'status'}>
          {note.text}
        </p>
      )}
    </>
  );
}

function CuratorCard({ skill, busy, onArchive, onNotNow }: { skill: SkillView; busy: boolean; onArchive: () => void; onNotNow: () => void }) {
  const t = useT();
  const textId = useId();
  return (
    <li className="learned-card" data-kind="curator" data-testid="curator-card">
      <p className="learned-kind">
        <bdi>{fillTemplate(t('curatorCardLabel'), { name: skill.name })}</bdi>
      </p>
      <p id={textId} className="fact-text" dir="auto">
        {skill.description}
      </p>
      <p className="field-hint">{t('curatorCardWhy')}</p>
      <div className="fact-actions">
        <button type="button" className="btn btn-primary btn-small" disabled={busy} aria-describedby={textId} onClick={onArchive}>
          {t('curatorArchive')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} aria-describedby={textId} onClick={onNotNow}>
          {t('curatorNotNow')}
        </button>
      </div>
    </li>
  );
}
