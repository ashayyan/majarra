import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { LEARN_TEXT_MAX, type LearnProposalView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { PastedKeyNotice } from '../godmode/PastedKeyNotice';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Skeleton } from '../states/Skeleton';
import { CuratorCards } from './CuratorCards';
import { discardProposal, getLearnState, keepProposal, LEARN_PROBLEM_WORDS, setLearnReview, type LearnResult } from './learn';
import { LoadError } from '../states/Blocks';

/**
 * P8-F1: what Majarra learned. After a chat, the background review may suggest a fact to remember
 * or a skill to reuse; each waits here as a card until the person keeps it (as written or in
 * their own words) or discards it. Nothing is learned without that press.
 */

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'absent' }
  | { status: 'ready'; review: boolean; proposals: LearnProposalView[] };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';


/** onOpenSkills (Dec 17 tidy-up): suggested skills wait in the Skills pop-up, not here; a line links there. */
export function LearnedSection({ bridge, onOpenSkills }: { bridge: MajarraBridge; onOpenSkills?: () => void }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** The suggestion whose changed words main held back for a key. */
  const [held, setHeld] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<{ words: MessageKey; alert: boolean } | null>(null);
  // P8-B4: the curator's suggestions show below; "nothing waiting" only when both are empty.
  const [curatorCount, setCuratorCount] = useState(0);
  const alive = useRef(true);

  const show = (result: LearnResult) => {
    if (result.ok) setLoad({ status: 'ready', review: result.state.review, proposals: result.state.proposals });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void getLearnState(bridge).then((result) => {
      if (alive.current) show(result);
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const retry = async () => {
    setLoad({ status: 'loading' });
    const result = await getLearnState(bridge);
    if (alive.current) show(result);
  };

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone learned-settings" aria-label={t('learnTitle')}>
        <p className="sr-only">{t('learnLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone learned-settings" aria-label={t('learnTitle')}>
        <LoadError onRetry={() => void retry()}>{t('learnLoadFailed')}</LoadError>
      </section>
    );
  }

  const ready = load;
  const drop = (id: string) => {
    setLoad({ ...ready, proposals: ready.proposals.filter((p) => p.id !== id) });
  };

  const setReview = async (on: boolean) => {
    setBusy('review');
    const result = await setLearnReview(bridge, on);
    if (!alive.current) return;
    setBusy(null);
    if (result.ok) {
      setNote(null);
      setLoad({ status: 'ready', review: result.state.review, proposals: result.state.proposals });
    } else {
      setNote({ words: 'learnSaveFailed', alert: true });
    }
  };

  const keep = async (proposal: LearnProposalView, text?: string, secretOk?: true) => {
    setBusy(proposal.id);
    setHeld(null);
    const result = await keepProposal(bridge, proposal.id, text, secretOk);
    if (!alive.current) return;
    setBusy(null);
    if (!result.ok) {
      const holds = result.code === HELD;
      setHeld(holds ? proposal.id : null);
      setNote(holds ? null : { words: 'learnSaveFailed', alert: true });
      return;
    }
    if (result.kept) {
      setEditing(null);
      setNote({ words: 'learnKept', alert: false });
      drop(proposal.id);
      return;
    }
    setNote({ words: LEARN_PROBLEM_WORDS[result.problem], alert: true });
    // Gone, or dropped because its steps no longer fit the bot's tools (P8-B3).
    if (result.problem === 'gone' || result.problem === 'replay') drop(proposal.id);
  };

  const discard = async (proposal: LearnProposalView) => {
    setBusy(proposal.id);
    const done = await discardProposal(bridge, proposal.id);
    if (!alive.current) return;
    setBusy(null);
    if (!done) {
      setNote({ words: 'learnSaveFailed', alert: true });
      return;
    }
    setEditing(null);
    setNote({ words: 'learnDiscarded', alert: false });
    drop(proposal.id);
  };

  const shownProposals = onOpenSkills ? ready.proposals.filter((p) => p.kind !== 'skill') : ready.proposals;
  const skillsElsewhere = ready.proposals.length - shownProposals.length;

  return (
    <section className="phone learned-settings" aria-labelledby={titleId} aria-busy={busy !== null}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('learnTitle')}
        </h3>
        <p className="sand small">{t('learnIntro')}</p>
      </div>
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={ready.review}
          disabled={busy !== null}
          onChange={(e) => {
            const on = e.target.checked;
            void setReview(on);
          }}
        />
        <span>{t('learnReview')}</span>
      </label>
      {skillsElsewhere > 0 && onOpenSkills && (
        <p className="field-hint learned-skills-elsewhere">
          {fillTemplate(t('learnSkillsElsewhere'), { count: String(skillsElsewhere) })}{' '}
          <button type="button" className="btn btn-small" onClick={onOpenSkills}>
            {t('skillsOpenPopup')}
          </button>
        </p>
      )}
      {shownProposals.length === 0 ? (
        curatorCount === 0 && skillsElsewhere === 0 && <p className="field-hint" data-testid="learn-empty">
          {t('learnEmpty')}
        </p>
      ) : (
        <ul className="learned-list" aria-label={t('learnListLabel')}>
          {shownProposals.map((p) => (
            <LearnedCard
              key={p.id}
              bridge={bridge}
              held={held === p.id}
              proposal={p}
              busy={busy !== null}
              editing={editing === p.id}
              onEdit={() => setEditing(p.id)}
              onCancel={() => {
                setEditing(null);
                setHeld(null);
              }}
              onKeep={(text, secretOk) => void keep(p, text, secretOk)}
              onDiscard={() => void discard(p)}
            />
          ))}
        </ul>
      )}
      <CuratorCards bridge={bridge} onCount={setCuratorCount} />
      {note && (
        <p className="sand small" role={note.alert ? 'alert' : 'status'}>
          {t(note.words)}
        </p>
      )}
    </section>
  );
}

function cardLabel(t: ReturnType<typeof useT>, p: LearnProposalView): string {
  if (p.kind === 'skill') {
    const name = p.skillName ?? '';
    const base = fillTemplate(t(p.updatesSkill ? 'learnSkillUpdate' : 'learnSkillNew'), { name });
    return p.botName === null ? base : `${base}, ${fillTemplate(t('learnSkillForBot'), { name: p.botName })}`;
  }
  if (p.scope === 'bot') return p.botName === null ? t('learnForABot') : fillTemplate(t('learnForBot'), { name: p.botName });
  return t('learnAboutYou');
}

function LearnedCard({
  bridge,
  held,
  proposal,
  busy,
  editing,
  onEdit,
  onCancel,
  onKeep,
  onDiscard,
}: {
  bridge: MajarraBridge;
  /** Main held the person's words back: it found a key in them. */
  held: boolean;
  proposal: LearnProposalView;
  busy: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onKeep: (text?: string, secretOk?: true) => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const textId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  // Back from the editor without keeping: focus returns to Edit.
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  return (
    <li className="learned-card" data-kind={proposal.kind} data-testid="learned-card">
      <p className="learned-kind">
        <bdi>{cardLabel(t, proposal)}</bdi>
      </p>
      {editing ? (
        <LearnedEditor bridge={bridge} held={held} text={proposal.text} busy={busy} onSave={(text, secretOk) => onKeep(text === proposal.text ? undefined : text, secretOk)} onCancel={onCancel} />
      ) : (
        <>
          {proposal.action === 'archive' && <p className="learned-change">{t('learnArchive')}</p>}
          <p id={textId} className="fact-text" dir="auto">
            {proposal.text}
          </p>
          {proposal.action === 'replace' && proposal.before !== null && (
            <p className="learned-change">
              <bdi>{fillTemplate(t('learnReplace'), { before: proposal.before })}</bdi>
            </p>
          )}
          {proposal.outside && <p className="learned-outside">{t('learnOutside')}</p>}
          {/* A skill is offered only after its steps pass the dry run (P8-B3), and Keep checks again. */}
          {proposal.kind === 'skill' && (
            <p className="learned-checked">
              <LineIcon name="check" size={14} className="learned-checked-mark" />
              {t('learnSkillChecked')}
            </p>
          )}
          {proposal.kind === 'skill' && proposal.skillSteps !== null && (
            <details className="learned-steps">
              <summary>{t('learnShowSteps')}</summary>
              <pre dir="auto">{proposal.skillSteps}</pre>
            </details>
          )}
          <div className="fact-actions">
            <button type="button" className="btn btn-small" disabled={busy} aria-describedby={textId} onClick={() => onKeep()}>
              {t('learnKeep')}
            </button>
            {proposal.action !== 'archive' && (
              <button ref={editButton} type="button" className="btn btn-small" disabled={busy} aria-describedby={textId} onClick={onEdit}>
                {t('learnEdit')}
              </button>
            )}
            <button type="button" className="btn btn-small" disabled={busy} aria-describedby={textId} onClick={onDiscard}>
              {t('learnDiscard')}
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function LearnedEditor({
  bridge,
  held,
  text,
  busy,
  onSave,
  onCancel,
}: {
  bridge: MajarraBridge;
  held: boolean;
  text: string;
  busy: boolean;
  onSave: (text: string, secretOk?: true) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(text);
  const [blank, setBlank] = useState(false);
  const boxId = useId();
  const hintId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // The Edit button is gone once the box opens: focus moves into the box.
  useEffect(() => {
    box.current?.focus();
  }, []);
  const save = (secretOk?: true) => {
    if (busy) return;
    const words = draft.trim();
    if (words === '') {
      setBlank(true);
      return;
    }
    onSave(words, secretOk);
  };
  const backOnEscape = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };
  return (
    <form
      className="fact-edit"
      onKeyDown={backOnEscape}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor={boxId} className="field-label">
        {t('learnEditLabel')}
      </label>
      <textarea
        ref={box}
        id={boxId}
        className="memory-input"
        dir="auto"
        rows={3}
        maxLength={LEARN_TEXT_MAX}
        value={draft}
        aria-invalid={blank || undefined}
        aria-describedby={hintId}
        onChange={(e) => {
          setBlank(false);
          setDraft(e.target.value);
        }}
      />
      <p id={hintId} className="field-hint" role={blank ? 'alert' : undefined}>
        {t(blank ? 'learnTextProblem' : 'learnEditHint')}
      </p>
      <PastedKeyNotice bridge={bridge} saves draft={draft} setDraft={setDraft} refused={held} onSendAsIs={() => save(true)} />
      <div className="fact-actions">
        <button type="submit" className="btn btn-small" disabled={busy}>
          {t('learnKeepEdited')}
        </button>
        <button type="button" className="btn btn-small" onClick={onCancel}>
          {t('learnCancel')}
        </button>
      </div>
    </form>
  );
}
