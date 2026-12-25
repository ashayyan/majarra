import { useEffect, useId, useState } from 'react';
import { listBots, type MajarraBridge } from '../bridge';
import { addNeverRule, ALLOW_RULES_MAX, listAllowRules, removeAllowRule, type AllowRuleView } from '../approval/alwaysAllow';
import { RuleForm, RuleList, useRuleWords, type NamedBot } from '../approval/ruleParts';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import { HELD } from './HeldKey';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; rules: readonly AllowRuleView[]; bots: readonly NamedBot[] };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

/** Settings: the steps no bot may ever take, in God mode too. */
export function NeverRulesSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  /** The rule just taken away, kept for Undo. */
  const [gone, setGone] = useState<AllowRuleView | null>(null);

  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      const [rules, bots] = await Promise.all([listAllowRules(bridge), listBots(bridge)]);
      if (!live) return;
      if (!rules.ok) setLoad({ status: isAbsent(rules.code) ? 'absent' : 'error' });
      else setLoad({ status: 'ready', rules: rules.value.filter((r) => r.effect === 'never'), bots: bots.ok ? bots.bots.map((b) => ({ id: b.id, name: b.name })) : [] });
    })();
    return () => {
      live = false;
    };
  }, [bridge, round]);

  const ready = load.status === 'ready' ? load : null;
  const { scopeText } = useRuleWords(ready?.bots ?? []);
  if (load.status === 'absent') return null;

  const change = (rules: (now: readonly AllowRuleView[]) => readonly AllowRuleView[]) => setLoad((was) => (was.status === 'ready' ? { ...was, rules: rules(was.rules) } : was));
  const add = (rule: AllowRuleView) => {
    setGone(null);
    change((now) => [...now.filter((r) => r.id !== rule.id), rule]);
  };
  const remove = async (rule: AllowRuleView) => {
    setBusy(true);
    const r = await removeAllowRule(bridge, rule.id);
    setBusy(false);
    setProblem(r.ok ? null : 'yesRulesSaveFailed');
    if (!r.ok) return;
    change((now) => now.filter((x) => x.id !== rule.id));
    setGone(rule);
  };
  const undo = async (rule: AllowRuleView) => {
    setBusy(true);
    const r = await addNeverRule(bridge, rule.botId, rule.scope);
    setBusy(false);
    if (r.ok && r.value) {
      setProblem(null);
      add(r.value);
    } else setProblem(!r.ok && r.code === HELD ? 'keyOutToSave' : 'yesRulesSaveFailed');
  };

  return (
    <section className="phone never-rules" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('godNeverTitle')}
        </h3>
        <p className="sand small">{t('godNeverIntro')}</p>
      </div>
      {load.status === 'loading' && (
        <>
          <p className="sr-only">{t('godNeverLoading')}</p>
          <Skeleton variant="list" />
        </>
      )}
      {load.status === 'error' && (
        <LoadError
          onRetry={() => {
            setLoad({ status: 'loading' });
            setRound((n) => n + 1);
          }}
        >
          {t('godNeverLoadFailed')}
        </LoadError>
      )}
      {ready && (
        <>
          {ready.rules.length === 0 ? <p className="field-hint">{t('godNeverEmpty')}</p> : <RuleList rules={ready.rules} bots={ready.bots} busy={busy} onRemove={(rule) => void remove(rule)} />}
          <div className="god-undo" role="status">
            {gone && (
              <>
                <span dir="auto">{fillTemplate(t('godNeverRemoved'), { rule: scopeText(gone) })}</span>
                {/* The button that was pressed is gone, so its undo has the focus. */}
                <button key={gone.id} type="button" autoFocus className="btn btn-quiet btn-small" aria-disabled={busy || undefined} onClick={() => !busy && void undo(gone)}>
                  {t('godUndo')}
                </button>
              </>
            )}
          </div>
          {problem && (
            <p className="connections-error" role="alert">
              {t(problem)}
            </p>
          )}
          <RuleForm effect="never" bridge={bridge} bots={ready.bots} full={ready.rules.length >= ALLOW_RULES_MAX} onAdded={add} />
        </>
      )}
    </section>
  );
}
