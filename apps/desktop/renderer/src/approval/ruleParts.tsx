import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { toolThing } from '../chat/toolWords';
import { useT, type MessageKey } from '../i18n';
import { addAskRule, addNeverRule, ALLOW_ANY, askScopeOf, type AllowRuleView, type AllowScopeKind, type AllowScopeView } from './alwaysAllow';

/** The lists of rules in Settings: how one is said, its row with Remove, and the form that adds one. */

export interface NamedBot {
  id: string;
  name: string;
}

const RULE_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'allowRuleCommand',
  host: 'allowRuleHost',
  tool: 'allowRuleTool',
};
/** A rule that holds a bot back keeps the tool name the person typed. */
const HOLD_COPY: Record<AllowScopeView['kind'], MessageKey> = {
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

/** What a rule covers and for whom, in words. */
export function useRuleWords(bots: readonly NamedBot[]): { scopeText: (rule: AllowRuleView) => string; whoText: (rule: AllowRuleView) => string } {
  const t = useT();
  return {
    scopeText: (rule) => {
      if (rule.effect !== 'allow') return fillTemplate(t(HOLD_COPY[rule.scope.kind]), { tool: rule.scope.tool, value: rule.scope.value });
      const words = fillTemplate(t(RULE_COPY[rule.scope.kind]), { tool: toolThing(rule.scope.tool), value: rule.scope.value });
      return words.charAt(0).toUpperCase() + words.slice(1);
    },
    whoText: (rule) => {
      if (rule.botId === null) return t('allowRuleNoBot');
      if (rule.botId === ALLOW_ANY && rule.effect !== 'allow') return t('askRuleEveryBot');
      return bots.find((b) => b.id === rule.botId)?.name ?? t('allowRuleGoneBot');
    },
  };
}

export function RuleList({
  rules,
  bots,
  busy,
  onRemove,
}: {
  rules: readonly AllowRuleView[];
  bots: readonly NamedBot[];
  busy: boolean;
  onRemove: (rule: AllowRuleView) => void;
}) {
  const t = useT();
  const { scopeText, whoText } = useRuleWords(bots);
  return (
    <ul className="allow-rules-list">
      {rules.map((rule) => (
        <li key={rule.id} className="allow-rule" data-rule={rule.id}>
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

export function RuleGroup({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="allow-rules" aria-labelledby={titleId}>
      <h4 id={titleId}>{title}</h4>
      <p className="field-hint">{hint}</p>
      {children}
    </section>
  );
}

/** What the two kinds of rule a person writes say about themselves. */
const FORM_COPY = {
  ask: { title: 'askRuleAddTitle', what: 'askRuleKindLabel', full: 'askRuleFull', add: addAskRule },
  never: { title: 'godNeverAddTitle', what: 'godNeverKindLabel', full: 'godNeverFull', add: addNeverRule },
} as const;

/** The person writes a rule that holds bots back: a command, a website or a tool, for one bot or every bot. */
export function RuleForm({
  effect,
  bridge,
  bots,
  full,
  onAdded,
}: {
  effect: 'ask' | 'never';
  bridge: MajarraBridge;
  bots: readonly NamedBot[];
  full: boolean;
  onAdded: (rule: AllowRuleView) => void;
}) {
  const t = useT();
  const copy = FORM_COPY[effect];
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
      setProblem(copy.full);
      return;
    }
    const scope = askScopeOf(kind, value);
    if (!scope) {
      setProblem(kind === 'host' ? 'askRuleBadSite' : 'askRuleMissing');
      return;
    }
    setBusy(true);
    const result = await copy.add(bridge, bot === NO_BOT ? null : bot, scope);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) setProblem(result.code === HELD ? 'keyOutToSave' : 'yesRulesSaveFailed');
    else if (result.value === null) setProblem(copy.full);
    else {
      setProblem(null);
      setValue('');
      onAdded(result.value);
    }
  };

  return (
    <form
      className="ask-rule-form"
      aria-label={t(copy.title)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="ask-rule-form-part">
        <label htmlFor={kindId} className="field-label">
          {t(copy.what)}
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
