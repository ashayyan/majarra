import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { toolKnown, toolWords } from '../chat/toolWords';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import type { AllowScopeView } from './alwaysAllow';
import type { PrivateDataKind } from './privateCheck';

/** Risky action classes from PLAN.md §5; the PolicyEngine (P1-B6) decides which one a call is. */
export type RiskClass = 'shell' | 'file_write' | 'password' | 'payment' | 'app_launch';

const RISK_LABEL: Record<RiskClass, MessageKey> = {
  shell: 'riskShell',
  file_write: 'riskFileWrite',
  password: 'riskPassword',
  payment: 'riskPayment',
  app_launch: 'riskAppLaunch',
};

/**
 * Keys pressed in this window after the card appears decide nothing (P1-F2b, Reviewer on #16):
 * a Space still held from typing the prompt must not deny or approve.
 */
export const KEY_GUARD_MS = 300;

/** How a settled card ended. expired: the run went past it without a decision from this card. */
export type ApprovalCardDecision = 'approved' | 'denied' | 'expired';

const OUTCOME_COPY: Record<ApprovalCardDecision, MessageKey> = {
  approved: 'approvalApproved',
  denied: 'approvalDenied',
  expired: 'approvalExpired',
};

const OUTCOME_ICON: Record<ApprovalCardDecision, LineIconName> = { approved: 'check', denied: 'close', expired: 'time' };

/**
 * Put on the element a question belongs to (its chat, the ask bar): Ctrl+Enter and Esc answer the
 * question from anywhere inside it.
 */
export const approvalScope = { 'data-approval-scope': '' } as const;

interface ApprovalCardProps {
  /** Who asks, by name. Left out: "The bot". */
  who?: string | undefined;
  /** The asker's planet, before the question. */
  mark?: ReactNode;
  /** What the yes button says, when the tool's own words are not enough: "Buy for $11.28". */
  action?: string | undefined;
  /** What the no button says; "Deny" when left out. */
  refuse?: string | undefined;
  /** A line under the question, in place of why it asks. */
  line?: string | undefined;
  /** Tool name as the engine reports it, e.g. "Bash". Empty: the question names no tool. */
  tool: string;
  /** The exact command, amount or recipient, shown verbatim. Empty: there is nothing more to show. */
  command: string;
  /** null when the tool has no known class: the reason is left out rather than guessed. */
  risk: RiskClass | null;
  onApprove: () => void;
  onDeny: () => void;
  /** Set once settled: a record of it takes the card's place. */
  decision?: ApprovalCardDecision | null | undefined;
  /** The person's choice is on its way: both buttons locked, no outcome shown yet. */
  busy?: boolean | undefined;
  /**
   * On mount, focus Deny: 'take' unless the person is typing (a card that just appeared), 'ifIdle'
   * only when nothing else has focus (a card given back after a failed decision, or shown again
   * after a reload).
   * A settled card never takes focus.
   */
  focus?: 'take' | 'ifIdle' | undefined;
  /** P12-L2: the scope main offers for Always allow; with onAlwaysAllow, a third button shows. */
  alwaysScope?: AllowScopeView | null | undefined;
  onAlwaysAllow?: (() => void) | undefined;
  /** P12-L9: kinds of private data main found in this public post. */
  privateData?: readonly PrivateDataKind[] | undefined;
  /** A question in place of "Operator wants to run this command". */
  title?: string | undefined;
  /** P7-B4: more facts of exactly what will happen (repo, branch, remote), each shown left to right. */
  details?: readonly { label: string; value: string }[] | undefined;
}

const PRIVATE_COPY: Record<PrivateDataKind, MessageKey> = {
  email: 'privateKindEmail',
  phone: 'privateKindPhone',
  card: 'privateKindCard',
  iban: 'privateKindIban',
  secret: 'privateKindSecret',
  id_number: 'privateKindIdNumber',
};

const SCOPE_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'alwaysAllowCommand',
  host: 'alwaysAllowHost',
  tool: 'alwaysAllowTool',
};

function nothingFocused(doc: Document): boolean {
  const active = doc.activeElement;
  return active === null || active === doc.body || active === doc.documentElement;
}

/** In a text field with something in it, or in one that is not the message box: the cursor stays. */
function typing(doc: Document): boolean {
  const active = doc.activeElement;
  if (!(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) return false;
  return active.value !== '' || active.closest('.chat-composer') === null;
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function Command({ text }: { text: string }) {
  const t = useT();
  if (text === '') return null;
  return (
    // Focusable so a long command can be scrolled from the keyboard.
    <pre className="approval-command" role="region" aria-label={t('approvalCommand')} tabIndex={0}>
      <code>{text}</code>
    </pre>
  );
}

/** A settled approval: what was asked and how it ended. `notSaved`: the Always allow that came with it was not kept. */
export function ApprovalRecord({ tool, command, decision, notSaved = false }: { tool: string; command: string; decision: ApprovalCardDecision; notSaved?: boolean }) {
  const t = useT();
  const id = useId();
  return (
    <section className="approval-card" aria-labelledby={id} data-decision={decision}>
      <p id={id} className="approval-outcome">
        <LineIcon name={OUTCOME_ICON[decision]} />
        <span>{fillTemplate(t(OUTCOME_COPY[decision]), { what: toolWords(tool, 'thing') })}</span>
      </p>
      <Command text={command} />
      {notSaved && decision === 'approved' && (
        <p className="approval-line" role="status">
          {t('alwaysAllowNotSaved')}
        </p>
      )}
    </section>
  );
}

/**
 * Asks the person to allow or deny one risky tool call (P1-F2a): who asks, for what, the exact
 * command, and a yes button that says what happens.
 * Keyboard first: focus starts on Deny, Enter never decides, and only the first decision counts.
 * From anywhere in its chat Ctrl+Enter allows this once and Esc denies. Keys that started inside
 * the guard window, or before the card existed, decide nothing.
 * Once settled it is an ApprovalRecord.
 */
export function ApprovalCard({
  who,
  mark,
  action,
  refuse,
  line,
  tool,
  command,
  risk,
  onApprove,
  onDeny,
  decision = null,
  busy = false,
  focus = 'take',
  alwaysScope = null,
  onAlwaysAllow,
  privateData = [],
  title,
  details = [],
}: ApprovalCardProps) {
  const t = useT();
  const titleId = useId();
  const alwaysId = useId();
  const privateId = useId();
  const warned = privateData.length > 0;
  const offered = alwaysScope !== null && onAlwaysAllow !== undefined;
  const cardRef = useRef<HTMLElement>(null);
  const denyRef = useRef<HTMLButtonElement>(null);
  const decidedRef = useRef(false);
  const [decided, setDecided] = useState(false);
  const locked = decided || busy || decision !== null;
  // Read by the mount effect only: a card that is already settled never takes focus.
  const lockedAtMount = useRef(locked);
  const focusAtMount = useRef(focus);
  const armedRef = useRef(false);
  // Keys whose press began during the guard or before mount; their release must not click.
  const heldRef = useRef(new Set<string>());
  // Keys pressed fresh after the guard; their auto-repeat is a normal press.
  const freshRef = useRef(new Set<string>());
  const blockKeyClickRef = useRef(false);

  useEffect(() => {
    const deny = denyRef.current;
    if (deny && !lockedAtMount.current && (nothingFocused(deny.ownerDocument) || (focusAtMount.current === 'take' && !typing(deny.ownerDocument)))) {
      deny.focus();
    }
    const timer = setTimeout(() => {
      armedRef.current = true;
    }, KEY_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);

  const settle = (callback: () => void) => {
    if (decidedRef.current || locked) return;
    decidedRef.current = true;
    setDecided(true);
    callback();
  };

  const decide = (e: MouseEvent, callback: () => void) => {
    // detail 0 is a click made by the keyboard; mouse and touch clicks always count.
    if (e.detail === 0 && (!armedRef.current || blockKeyClickRef.current)) return;
    settle(callback);
  };

  // Heard on the document, after React's own handlers: a list or menu that used Esc comes first,
  // and the window's keymap, where Esc stops the run, comes last.
  const onScopeKey = useEffectEvent((e: globalThis.KeyboardEvent) => {
    const allow = e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
    if ((!allow && e.key !== 'Escape') || e.defaultPrevented || e.isComposing) return;
    const scope = cardRef.current?.closest('[data-approval-scope]') ?? cardRef.current;
    if (!scope?.contains(e.target as Node)) return;
    e.preventDefault();
    if (armedRef.current && !e.repeat) settle(allow ? onApprove : onDeny);
  });
  const waits = decision === null;
  useEffect(() => {
    if (!waits) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => onScopeKey(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [waits]);

  const onKeyDown = (e: KeyboardEvent) => {
    // An Enter still held from typing the prompt must not approve anything: only a click, Space or
    // the two keys above decide.
    if (e.key === 'Enter') {
      if (!e.ctrlKey && !e.metaKey) e.preventDefault();
      return;
    }
    if (e.key === 'Escape') return;
    const held = heldRef.current;
    const fresh = freshRef.current;
    if (armedRef.current && !e.repeat) {
      held.delete(e.key);
      fresh.add(e.key);
      return;
    }
    if (armedRef.current && fresh.has(e.key) && !held.has(e.key)) return;
    held.add(e.key);
    e.preventDefault();
  };

  const onKeyUp = (e: KeyboardEvent) => {
    freshRef.current.delete(e.key);
    if (!heldRef.current.delete(e.key)) return;
    e.preventDefault();
    // Some engines still fire the click after a prevented keyup; drop that one too.
    blockKeyClickRef.current = true;
    setTimeout(() => {
      blockKeyClickRef.current = false;
    }, 0);
  };

  if (decision !== null) return <ApprovalRecord tool={tool} command={command} decision={decision} />;

  const act = toolWords(tool, 'do');
  return (
    <section
      ref={cardRef}
      className="approval-card"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {mark && <span className="approval-mark">{mark}</span>}
      <div className="approval-words">
        <h3 id={titleId} className="approval-title">
          {title ?? fillTemplate(t('approvalTitle'), { name: who ?? t('approvalSomeone'), act })}
        </h3>
        <p className="approval-line">
          {line ??
            (risk && (
              <span className="approval-risk" data-risk={risk}>
                {t(RISK_LABEL[risk])}
              </span>
            ))}
          {/* The engine's own name for the step, for whoever wants to know exactly. */}
          {tool && (
            <code className="approval-tool" dir="ltr" translate="no">
              {tool}
            </code>
          )}
        </p>
        <Command text={command} />
        {details.length > 0 && (
          <dl className="approval-meta">
            {details.map((d) => (
              <div key={d.label}>
                <dt>{d.label}</dt>
                <dd>
                  <bdi dir="ltr">{d.value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {warned && (
          <div id={privateId} className="approval-private" role="note">
            <p>{t('privateCheckTitle')}</p>
            <ul>
              {privateData.map((kind) => (
                <li key={kind}>{t(PRIVATE_COPY[kind])}</li>
              ))}
            </ul>
          </div>
        )}
        {offered && (
          <p id={alwaysId} className="approval-line">
            {fillTemplate(t(SCOPE_COPY[alwaysScope.kind]), { tool: alwaysScope.tool, value: alwaysScope.value })}
          </p>
        )}
      </div>
      <div className="approval-actions">
        {offered && (
          <button type="button" className="btn btn-quiet" aria-disabled={locked || undefined} aria-describedby={alwaysId} onClick={(e) => decide(e, onAlwaysAllow)}>
            {t('approvalAlwaysAllow')}
          </button>
        )}
        <button
          ref={denyRef}
          type="button"
          data-deny=""
          className="btn"
          title={t('approvalDenyKey')}
          aria-keyshortcuts="Escape"
          aria-disabled={locked || undefined}
          onClick={(e) => decide(e, onDeny)}
        >
          {refuse ?? t('approvalDeny')}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          title={t('approvalAllowKey')}
          aria-keyshortcuts="Control+Enter"
          aria-disabled={locked || undefined}
          aria-describedby={warned ? privateId : undefined}
          onClick={(e) => decide(e, onApprove)}
        >
          {action ?? (toolKnown(tool) ? sentence(act) : t('approvalApprove'))}
        </button>
      </div>
    </section>
  );
}
