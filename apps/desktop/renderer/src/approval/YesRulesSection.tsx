import { useEffect, useId, useRef, useState } from 'react';
import { listBots, type MajarraBridge, type YesRuleChoice, type YesRulesView } from '../bridge';
import { ALLOW_RULES_MAX, canAddAskRules, listAllowRules, removeAllowRule, type AllowRuleView } from './alwaysAllow';
import { RuleForm, RuleGroup, RuleList, type NamedBot } from './ruleParts';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { EDITABLE_ACTIONS, getAutoReview, getYesRules, setAutoReview, setYesRules, type AutoReview, type EditableAction } from './yesRules';
import { LoadError } from '../states/Blocks';

/**
 * "Which actions need a yes" (P12-L1): for sending, posting in public, deleting and changing things
 * in connected apps, the person picks Always ask, Bot's setting or Don't ask. Spending money and
 * passwords are listed as always asking, with nothing to change.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; rules: YesRulesView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const ACTION_LABEL: Record<EditableAction, MessageKey> = {
  send: 'yesRulesSend',
  publish: 'yesRulesPublish',
  delete: 'yesRulesDelete',
  write: 'yesRulesWrite',
};
const CHOICE_LABEL: Record<YesRuleChoice, MessageKey> = {
  ask: 'yesRulesAsk',
  bot_level: 'yesRulesBotLevel',
  no_ask: 'yesRulesNoAsk',
};
const CHOICES: readonly YesRuleChoice[] = ['ask', 'bot_level', 'no_ask'];

export function YesRulesSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const fetchRules = async () => {
    setLoad({ status: 'loading' });
    const result = await getYesRules(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', rules: result.rules });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getYesRules(bridge);
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', rules: result.rules });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone yes-rules-settings" aria-label={t('yesRulesTitle')}>
        <p className="sr-only">{t('yesRulesLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone yes-rules-settings" aria-label={t('yesRulesTitle')}>
        <LoadError onRetry={() => void fetchRules()}>{t('yesRulesLoadFailed')}</LoadError>
      </section>
    );
  }

  const rules = load.rules;
  const save = async (action: EditableAction, value: YesRuleChoice) => {
    setBusy(true);
    const result = await setYesRules(bridge, { ...rules, [action]: value });
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setLoad({ status: 'ready', rules: result.rules });
    } else setFailed(true);
  };

  return (
    <section className="phone yes-rules-settings" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('yesRulesTitle')}
        </h3>
        <p className="sand small">{t('yesRulesIntro')}</p>
      </div>
      {EDITABLE_ACTIONS.map((action) => (
        <fieldset key={action} className="yes-rule" disabled={busy} data-yes-rule={action}>
          <legend>{t(ACTION_LABEL[action])}</legend>
          {CHOICES.map((value) => (
            <label key={value} className="phone-check">
              <input
                type="radio"
                name={`yes-rule-${action}`}
                value={value}
                checked={rules[action] === value}
                onChange={() => void save(action, value)}
              />
              <span>{t(CHOICE_LABEL[value])}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <p className="field-hint">{t('yesRulesNoAskHint')}</p>
      <ul className="yes-rules-locked">
        <li>{t('yesRulesSpendLocked')}</li>
        <li>{t('yesRulesPasswordLocked')}</li>
        <li>{t('yesRulesGod')}</li>
      </ul>
      <AutoReviewToggle bridge={bridge} />
      <AllowRulesList bridge={bridge} />
      {failed && (
        <p className="connections-error" role="alert">
          {t('yesRulesSaveFailed')}
        </p>
      )}
    </section>
  );
}

/**
 * Auto review (P12-L3): a cheap model's second opinion before a step that would go ahead without
 * asking. It can only make the step ask, unless the person also lets it allow what it finds low risk.
 * Both are off by default; hidden when main has no such setting.
 */
function AutoReviewToggle({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const hintId = useId();
  const [review, setReview] = useState<AutoReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getAutoReview(bridge);
      if (alive.current && result.ok) setReview(result.review);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (review === null) return null;
  const { enabled, allowLow } = review;
  const save = async (next: AutoReview) => {
    setBusy(true);
    const result = await setAutoReview(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setReview(result.review);
    } else setFailed(true);
  };

  return (
    <div className="auto-review">
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          disabled={busy}
          aria-describedby={hintId}
          onChange={(e) => void save({ enabled: e.target.checked, allowLow })}
        />
        <span>{t('autoReviewLabel')}</span>
      </label>
      <p id={hintId} className="field-hint">
        {t('autoReviewHint')}
      </p>
      {enabled && (
        <>
          <label className="phone-check">
            <input
              type="checkbox"
              role="switch"
              checked={allowLow}
              disabled={busy}
              aria-describedby={`${hintId}-low`}
              onChange={(e) => void save({ enabled, allowLow: e.target.checked })}
            />
            <span>{t('godLowLabel')}</span>
          </label>
          <p id={`${hintId}-low`} className="field-hint">
            {t('godLowHint')}
          </p>
        </>
      )}
      {failed && (
        <p className="connections-error" role="alert">
          {t('yesRulesSaveFailed')}
        </p>
      )}
    </div>
  );
}

/**
 * Always allow (P12-L2) and Ask first (P12-L4) rules: every step the person chose Always allow
 * for, and every step they set to ask first, each with the bot it is for and a Remove button.
 * Hidden when main has no such list.
 */
function AllowRulesList({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const [rules, setRules] = useState<AllowRuleView[] | null>(null);
  const [bots, setBots] = useState<readonly NamedBot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const [listed, botList] = await Promise.all([listAllowRules(bridge), listBots(bridge)]);
      if (!alive.current) return;
      if (botList.ok) setBots(botList.bots.map((b) => ({ id: b.id, name: b.name })));
      if (listed.ok) setRules(listed.value);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (rules === null) return null;
  const remove = async (rule: AllowRuleView) => {
    setBusy(rule.id);
    const result = await removeAllowRule(bridge, rule.id);
    if (!alive.current) return;
    setBusy(null);
    if (result.ok) {
      setFailed(false);
      setRules((now) => (now ?? []).filter((r) => r.id !== rule.id));
    } else setFailed(true);
  };
  const allows = rules.filter((r) => r.effect === 'allow');
  const asks = rules.filter((r) => r.effect === 'ask');
  const canAdd = canAddAskRules(bridge);

  return (
    <>
      <RuleGroup title={t('allowRulesTitle')} hint={t('allowRulesHint')}>
        {allows.length === 0 ? (
          <p className="field-hint">{t('allowRulesEmpty')}</p>
        ) : (
          <RuleList rules={allows} busy={busy !== null} bots={bots} onRemove={(rule) => void remove(rule)} />
        )}
      </RuleGroup>
      {(canAdd || asks.length > 0) && (
        <RuleGroup title={t('askRulesTitle')} hint={t('askRulesHint')}>
          {asks.length === 0 ? (
            <p className="field-hint">{t('askRulesEmpty')}</p>
          ) : (
            <RuleList rules={asks} busy={busy !== null} bots={bots} onRemove={(rule) => void remove(rule)} />
          )}
          {canAdd && (
            <RuleForm
              effect="ask"
              bridge={bridge}
              bots={bots}
              full={asks.length >= ALLOW_RULES_MAX}
              onAdded={(rule) => setRules((now) => [...(now ?? []).filter((r) => r.id !== rule.id), rule])}
            />
          )}
        </RuleGroup>
      )}
      {failed && (
        <p className="connections-error" role="alert">
          {t('yesRulesSaveFailed')}
        </p>
      )}
    </>
  );
}
