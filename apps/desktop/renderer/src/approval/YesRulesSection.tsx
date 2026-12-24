import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { listBots, type MajarraBridge, type YesRuleChoice, type YesRulesView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import {
  addAskRule,
  ALLOW_ANY,
  askScopeOf,
  ALLOW_RULES_MAX,
  canAddAskRules,
  listAllowRules,
  removeAllowRule,
  type AllowRuleView,
  type AllowScopeKind,
  type AllowScopeView,
} from './alwaysAllow';
import { toolThing } from '../chat/toolWords';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { EDITABLE_ACTIONS, getAutoReview, getYesRules, setAutoReview, setYesRules, type EditableAction } from './yesRules';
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
          role="switch"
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
const ASK_RULE_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'allowRuleCommand',
  host: 'askRuleHost',
  tool: 'askRuleTool',
};
const KIND_LABEL: Record<AllowScopeKind, MessageKey> = {
  command: 'askRuleKindCommand',
  host: 'askRuleKindHost',
  tool: 'askRuleKindTool',
};
const VALUE_LABEL: Record<AllowScopeKind, MessageKey> = {
  command: 'askRuleValueCommand',
  host: 'askRuleValueHost',
  tool: 'askRuleValueTool',
};
const NO_BOT = '';
const VALUE_MAX = 200;

/**
 * Always allow (P12-L2) and Ask first (P12-L4) rules: every step the person chose Always allow
 * for, and every step they set to ask first, each with the bot it is for and a Remove button.
 * Hidden when main has no such list.
 */
function AllowRulesList({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const [rules, setRules] = useState<AllowRuleView[] | null>(null);
  const [bots, setBots] = useState<readonly { id: string; name: string }[]>([]);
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
  const names = new Map(bots.map((b) => [b.id, b.name]));
  // An Ask first rule keeps the tool name the person typed; an Always allow one is said in words.
  const scopeText = (rule: AllowRuleView) => {
    if (rule.effect === 'ask') return fillTemplate(t(ASK_RULE_COPY[rule.scope.kind]), { tool: rule.scope.tool, value: rule.scope.value });
    const words = fillTemplate(t(RULE_COPY[rule.scope.kind]), { tool: toolThing(rule.scope.tool), value: rule.scope.value });
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const whoText = (rule: AllowRuleView) => {
    if (rule.botId === null) return t('allowRuleNoBot');
    if (rule.botId === ALLOW_ANY && rule.effect === 'ask') return t('askRuleEveryBot');
    return names.get(rule.botId) ?? t('allowRuleGoneBot');
  };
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
          <RuleList rules={allows} busy={busy !== null} scopeText={scopeText} whoText={whoText} onRemove={(rule) => void remove(rule)} />
        )}
      </RuleGroup>
      {(canAdd || asks.length > 0) && (
        <RuleGroup title={t('askRulesTitle')} hint={t('askRulesHint')}>
          {asks.length === 0 ? (
            <p className="field-hint">{t('askRulesEmpty')}</p>
          ) : (
            <RuleList rules={asks} busy={busy !== null} scopeText={scopeText} whoText={whoText} onRemove={(rule) => void remove(rule)} />
          )}
          {canAdd && (
            <AskFirstForm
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

function RuleList({
  rules,
  busy,
  scopeText,
  whoText,
  onRemove,
}: {
  rules: AllowRuleView[];
  busy: boolean;
  scopeText: (rule: AllowRuleView) => string;
  whoText: (rule: AllowRuleView) => string;
  onRemove: (rule: AllowRuleView) => void;
}) {
  const t = useT();
  return (
    <ul className="allow-rules-list">
      {rules.map((rule) => (
        <li key={rule.id} className="allow-rule">
          <span className="allow-rule-scope" dir="auto">
            {scopeText(rule)}
          </span>
          <span className="allow-rule-bot">{whoText(rule)}</span>
          <button
            type="button"
            className="btn"
            aria-disabled={busy || undefined}
            aria-label={fillTemplate(t('allowRuleRemoveLabel'), { rule: scopeText(rule), bot: whoText(rule) })}
            onClick={() => {
              if (!busy) onRemove(rule);
            }}
          >
            {t('allowRuleRemove')}
          </button>
        </li>
      ))}
    </ul>
  );
}

function RuleGroup({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="allow-rules" aria-labelledby={titleId}>
      <h4 id={titleId}>{title}</h4>
      <p className="field-hint">{hint}</p>
      {children}
    </section>
  );
}

/** The person writes an Ask first rule (P12-L4): a command, a website or a tool, for one bot or every bot. */
function AskFirstForm({
  bridge,
  bots,
  full,
  onAdded,
}: {
  bridge: MajarraBridge;
  bots: readonly { id: string; name: string }[];
  full: boolean;
  onAdded: (rule: AllowRuleView) => void;
}) {
  const t = useT();
  const kindId = useId();
  const valueId = useId();
  const botId = useId();
  const [kind, setKind] = useState<AllowScopeKind>('command');
  const [value, setValue] = useState('');
  const [bot, setBot] = useState<string>(ALLOW_ANY);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const submit = async () => {
    if (busy) return;
    if (full) {
      setProblem('askRuleFull');
      return;
    }
    const scope = askScopeOf(kind, value);
    if (!scope) {
      setProblem(kind === 'host' ? 'askRuleBadSite' : 'askRuleMissing');
      return;
    }
    setBusy(true);
    const result = await addAskRule(bridge, bot === NO_BOT ? null : bot, scope);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) setProblem('yesRulesSaveFailed');
    else if (result.value === null) setProblem('askRuleFull');
    else {
      setProblem(null);
      setValue('');
      onAdded(result.value);
    }
  };

  return (
    <form
      className="ask-rule-form"
      aria-label={t('askRuleAddTitle')}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="ask-rule-form-part">
        <label htmlFor={kindId} className="field-label">
          {t('askRuleKindLabel')}
        </label>
        <select id={kindId} className="field" value={kind} onChange={(e) => setKind(e.target.value as AllowScopeKind)}>
          {(['command', 'host', 'tool'] as const).map((k) => (
            <option key={k} value={k}>
              {t(KIND_LABEL[k])}
            </option>
          ))}
        </select>
      </div>
      <div className="ask-rule-form-part">
        <label htmlFor={valueId} className="field-label">
          {t(VALUE_LABEL[kind])}
        </label>
        <input
          id={valueId}
          type="text"
          className="field"
          dir="auto"
          value={value}
          maxLength={VALUE_MAX}
          placeholder={kind === 'command' ? t('askRulePlaceholderCommand') : kind === 'host' ? t('askRulePlaceholderHost') : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <div className="ask-rule-form-part">
        <label htmlFor={botId} className="field-label">
          {t('askRuleBotLabel')}
        </label>
        <select id={botId} className="field" value={bot} onChange={(e) => setBot(e.target.value)}>
          <option value={ALLOW_ANY}>{t('askRuleEveryBot')}</option>
          <option value={NO_BOT}>{t('allowRuleNoBot')}</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn" aria-disabled={busy || undefined}>
        {t('askRuleAdd')}
      </button>
      {problem && (
        <p className="connections-error" role="alert">
          {t(problem)}
        </p>
      )}
    </form>
  );
}
