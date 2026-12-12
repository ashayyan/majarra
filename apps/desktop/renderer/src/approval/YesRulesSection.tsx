import { useEffect, useId, useRef, useState } from 'react';
import { listBots, type MajarraBridge, type YesRuleChoice, type YesRulesView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { listAllowRules, removeAllowRule, type AllowRuleView, type AllowScopeView } from './alwaysAllow';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { EDITABLE_ACTIONS, getAutoReview, getYesRules, setAutoReview, setYesRules, type EditableAction } from './yesRules';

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
        <div className="catalogue-sync">
          <p className="sand small">{t('yesRulesLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchRules()}>
            {t('connRetry')}
          </button>
        </div>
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
 * asking. It can only make the step ask. Off by default; hidden when main has no such setting.
 */
function AutoReviewToggle({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const hintId = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getAutoReview(bridge);
      if (alive.current && result.ok) setEnabled(result.enabled);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (enabled === null) return null;
  const toggle = async (next: boolean) => {
    setBusy(true);
    const result = await setAutoReview(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setEnabled(result.enabled);
    } else setFailed(true);
  };

  return (
    <div className="auto-review">
      <label className="phone-check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          aria-describedby={hintId}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>{t('autoReviewLabel')}</span>
      </label>
      <p id={hintId} className="field-hint">
        {t('autoReviewHint')}
      </p>
      {failed && (
        <p className="connections-error" role="alert">
          {t('yesRulesSaveFailed')}
        </p>
      )}
    </div>
  );
}

const RULE_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'allowRuleCommand',
  host: 'allowRuleHost',
  tool: 'allowRuleTool',
};

/**
 * Always allow rules (P12-L2): every step the person chose Always allow for, with the bot it is
 * for and a Remove button. Hidden when main has no such list.
 */
function AllowRulesList({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [rules, setRules] = useState<AllowRuleView[] | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const [listed, bots] = await Promise.all([listAllowRules(bridge), listBots(bridge)]);
      if (!alive.current) return;
      if (bots.ok) setNames(new Map(bots.bots.map((b) => [b.id, b.name])));
      if (listed.ok) setRules(listed.value);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (rules === null) return null;
  const scopeText = (rule: AllowRuleView) => fillTemplate(t(RULE_COPY[rule.scope.kind]), { tool: rule.scope.tool, value: rule.scope.value });
  const whoText = (rule: AllowRuleView) =>
    rule.botId === null ? t('allowRuleNoBot') : (names.get(rule.botId) ?? t('allowRuleGoneBot'));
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

  return (
    <section className="allow-rules" aria-labelledby={titleId}>
      <h4 id={titleId}>{t('allowRulesTitle')}</h4>
      <p className="field-hint">{t('allowRulesHint')}</p>
      {rules.length === 0 ? (
        <p className="field-hint">{t('allowRulesEmpty')}</p>
      ) : (
        <ul className="allow-rules-list">
          {rules.map((rule) => (
            <li key={rule.id} className="allow-rule">
              <span className="allow-rule-scope" dir="auto">
                {scopeText(rule)}
              </span>
              <span className="allow-rule-bot">{whoText(rule)}</span>
              <button
                type="button"
                className="btn btn-ghost"
                aria-disabled={busy !== null || undefined}
                aria-label={fillTemplate(t('allowRuleRemoveLabel'), { rule: scopeText(rule), bot: whoText(rule) })}
                onClick={() => {
                  if (busy === null) void remove(rule);
                }}
              >
                {t('allowRuleRemove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <p className="connections-error" role="alert">
          {t('yesRulesSaveFailed')}
        </p>
      )}
    </section>
  );
}
