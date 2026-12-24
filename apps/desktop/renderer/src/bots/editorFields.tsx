import { useId, type ReactNode } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { Choice, FieldCount } from './EditorSheet';

/** The describedby of a control: the ids that are there, or nothing. */
export const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;

/** The name of what is being made, typed as the title of its page. Takes the page's first focus. */
export function NameField({
  label,
  placeholder,
  value,
  max,
  error,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  max: number;
  error: string | null;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const id = useId();
  const count = fillTemplate(t('fieldCount'), { count: String(value.length), max: String(max) });
  return (
    <div className="field-group">
      <label htmlFor={id} className="field-hint">
        {label}
      </label>
      <input
        id={id}
        className="editor-name"
        placeholder={placeholder}
        dir="auto"
        autoComplete="off"
        spellCheck={false}
        maxLength={max}
        value={value}
        data-focus="name"
        aria-invalid={error !== null || undefined}
        aria-describedby={describe(error !== null && `${id}-error`, `${id}-count`)}
        onChange={(e) => onChange(e.target.value)}
      />
      {error !== null && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
      <FieldCount id={`${id}-count`} text={count} used={value.length} max={max} />
    </div>
  );
}

/** No cap, or so many dollars a day. Only for what runs on a key: a plan has limits of its own. */
export function CapField({
  legend,
  hint,
  amountHint,
  noCap,
  amount,
  error,
  onNoCap,
  onCap,
  onAmount,
}: {
  legend: string;
  hint: string;
  amountHint: string;
  noCap: boolean;
  amount: string;
  error: string | null;
  onNoCap: () => void;
  /** A cap was asked for: put the focus on data-focus "budget". */
  onCap: () => void;
  onAmount: (amount: string) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <fieldset className="field-group">
      <legend className="field-label">{legend}</legend>
      <p className="field-hint">{hint}</p>
      <div className="choices">
        <Choice name={id} checked={noCap} onChange={onNoCap}>
          {t('botBudgetNoCap')}
        </Choice>
        <Choice name={id} checked={!noCap} onChange={onCap}>
          {t('botBudgetCap')}
        </Choice>
      </div>
      {!noCap && (
        <div className="field-group">
          <label htmlFor={`${id}-amount`} className="field-label">
            {t('botBudgetAmount')}
          </label>
          <div className="editor-money">
            <span aria-hidden="true">$</span>
            <input
              id={`${id}-amount`}
              className="field num-small"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              data-focus="budget"
              aria-invalid={error !== null || undefined}
              aria-describedby={describe(error !== null && `${id}-error`, `${id}-hint`)}
              onChange={(e) => onAmount(e.target.value)}
            />
          </div>
          {error !== null && (
            <p id={`${id}-error`} className="field-error">
              {error}
            </p>
          )}
          <p id={`${id}-hint`} className="field-hint">
            {amountHint}
          </p>
        </div>
      )}
    </fieldset>
  );
}

/** A cap as said in a sentence: "2", "0.50". */
export const capWords = (typed: string): string => {
  const n = Number(typed.trim());
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

/** A cap saved from before, on something Majarra can no longer cap: said as it is, and it can go. */
export function KeptCap({ text, onRemove }: { text: string; onRemove: () => void }) {
  const t = useT();
  return (
    <div className="bot-kept-cap">
      <p>{text}</p>
      <button type="button" className="btn btn-small" onClick={onRemove}>
        {t('botCapRemove')}
      </button>
    </div>
  );
}

/** The question before something is deleted, in the place of the page's buttons. */
export function EditorConfirm({
  title,
  body,
  keep,
  confirm,
  busy,
  onKeep,
  onConfirm,
}: {
  title: ReactNode;
  body: string;
  keep: string;
  confirm: string;
  busy: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const id = useId();
  return (
    <div className="confirm" role="group" aria-labelledby={id}>
      <p id={id} className="fact-forget-title">
        {title}
      </p>
      <p className="fact-forget-body">{body}</p>
      <div className="editor-actions">
        <button type="button" className="btn btn-small" data-focus="keep" onClick={onKeep}>
          {keep}
        </button>
        <button type="button" className="btn btn-bad-fill btn-small" aria-disabled={busy || undefined} onClick={onConfirm}>
          {confirm}
        </button>
      </div>
    </div>
  );
}
