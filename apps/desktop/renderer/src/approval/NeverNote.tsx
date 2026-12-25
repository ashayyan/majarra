import { useEffect, useRef, useState } from 'react';
import { toolThing } from '../chat/toolWords';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { CloseButton } from '../states/CloseButton';
import { removeAllowRule, type AllowScopeView } from './alwaysAllow';
import { setLastNever, useLastNever, type LastNever } from './lastNever';

/** As long as a deleted chat can be brought back. Settings has the rule after that. */
const SHOWN_MS = 30_000;

const MADE_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'godNeverMadeCommand',
  host: 'godNeverMadeHost',
  tool: 'godNeverMadeTool',
};

/**
 * Over the message box right after Never: what no bot will do from now on, and Undo. Nothing once the
 * rule is taken away elsewhere, or in another chat than the one it was made in. It asks nothing, and
 * a question has its place.
 */
export function NeverNote({ threadId, covered, onDone }: { threadId: string | null; covered: boolean; onDone: () => void }) {
  const made = useLastNever();
  useEffect(() => () => setLastNever(null), [threadId]);
  return made && !covered && <Note key={made.rule.id} made={made} onDone={onDone} />;
}

function Note({ made: { bridge, rule }, onDone }: { made: LastNever; onDone: () => void }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'made' | 'busy' | 'failed' | 'undone'>('made');

  useEffect(() => {
    // Never taken from under the person's hand: it waits until the note is left.
    const timer = setInterval(() => {
      if (!root.current?.matches(':hover, :focus-within')) setLastNever(null);
    }, SHOWN_MS);
    return () => clearInterval(timer);
  }, []);

  const undo = async () => {
    if (state === 'busy') return;
    setState('busy');
    setLastNever({ bridge, rule, undoing: true });
    const r = await removeAllowRule(bridge, rule.id);
    setState(r.ok ? 'undone' : 'failed');
    if (!r.ok) setLastNever({ bridge, rule });
    if (r.ok) onDone();
  };
  const { kind, tool, value } = rule.scope;
  return (
    <div ref={root} className="note never-note">
      <LineIcon name={state === 'undone' ? 'undo' : 'shield'} className="never-note-mark" />
      <div className="never-note-words" role="status">
        <p>{state === 'undone' ? t('godNeverUndone') : fillTemplate(t(MADE_COPY[kind]), { tool: toolThing(tool), value })}</p>
        {state === 'failed' && <p className="never-note-failed">{t('yesRulesSaveFailed')}</p>}
      </div>
      {state !== 'undone' && (
        <button type="button" className="btn btn-small" aria-disabled={state === 'busy' || undefined} onClick={() => void undo()}>
          {t('godUndo')}
        </button>
      )}
      <CloseButton
        onClose={() => {
          setLastNever(null);
          onDone();
        }}
      />
    </div>
  );
}
