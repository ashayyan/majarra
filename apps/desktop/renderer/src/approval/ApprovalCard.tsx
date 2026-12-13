import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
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

interface ApprovalCardProps {
  /** Tool name as the engine reports it, e.g. "Bash". Shown left to right. */
  tool: string;
  /** The exact command or action, shown verbatim in a left-to-right block. */
  command: string;
  /** null when the tool has no known class: the reason row is left out rather than guessed. */
  risk: RiskClass | null;
  onApprove: () => void;
  onDeny: () => void;
  /** Set once settled: the card stays in the thread, marked and locked (data-decision). */
  decision?: ApprovalCardDecision | null | undefined;
  /** The person's choice is on its way: both buttons locked, no outcome shown yet. */
  busy?: boolean | undefined;
  /**
   * On mount, focus Deny: 'take' always (a card that just appeared), 'ifIdle' only when nothing
   * else has focus (a card given back after a failed decision, or shown again after a reload).
   * A settled card never takes focus.
   */
  focus?: 'take' | 'ifIdle' | undefined;
  /** P12-L2: the scope main offers for Always allow; with onAlwaysAllow, a third button shows. */
  alwaysScope?: AllowScopeView | null | undefined;
  onAlwaysAllow?: (() => void) | undefined;
  /** P12-L2: Always allow was chosen but no rule could be saved (the list is full, or saving failed). */
  alwaysNotSaved?: boolean | undefined;
  /** P12-L9: kinds of private data main found in this public post. */
  privateData?: readonly PrivateDataKind[] | undefined;
  /** P7-B4: a heading in place of "the bot is asking", for a step the person started themselves. */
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

/**
 * Asks the person to allow or deny one risky tool call (P1-F2a).
 * Keyboard first: focus starts on Deny, Enter never decides, and only the first decision counts.
 * Keys that started inside the guard window, or before the card existed, decide nothing.
 */
export function ApprovalCard({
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
  alwaysNotSaved = false,
  privateData = [],
  title,
  details = [],
}: ApprovalCardProps) {
  const t = useT();
  const titleId = useId();
  const commandId = useId();
  const alwaysId = useId();
  const privateId = useId();
  const warned = privateData.length > 0 && decision === null;
  const offered = alwaysScope !== null && onAlwaysAllow !== undefined;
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
    if (deny && !lockedAtMount.current && (focusAtMount.current === 'take' || nothingFocused(deny.ownerDocument))) {
      deny.focus();
    }
    const timer = setTimeout(() => {
      armedRef.current = true;
    }, KEY_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);

  const decide = (callback: () => void) => (e: MouseEvent) => {
    // detail 0 is a click made by the keyboard; mouse and touch clicks always count.
    if (e.detail === 0 && (!armedRef.current || blockKeyClickRef.current)) return;
    if (decidedRef.current || locked) return;
    decidedRef.current = true;
    setDecided(true);
    callback();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // An Enter still held from typing the prompt must not approve anything: only a click or Space decides.
    if (e.key === 'Enter') {
      e.preventDefault();
      return;
    }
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

  return (
    <section
      className="card approval-card"
      aria-labelledby={titleId}
      data-decision={decision ?? undefined}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      <h3 id={titleId} className="approval-title">
        {title ?? t('approvalTitle')}
      </h3>
      <dl className="approval-meta">
        <div>
          <dt>{t('approvalTool')}</dt>
          <dd>
            <code className="approval-tool" dir="ltr">
              {tool}
            </code>
          </dd>
        </div>
        {details.map((d) => (
          <div key={d.label}>
            <dt>{d.label}</dt>
            <dd>
              <bdi dir="ltr">{d.value}</bdi>
            </dd>
          </div>
        ))}
        {risk && (
          <div>
            <dt>{t('approvalRisk')}</dt>
            <dd>
              <span className="approval-risk" data-risk={risk}>
                {t(RISK_LABEL[risk])}
              </span>
            </dd>
          </div>
        )}
      </dl>
      <p id={commandId} className="approval-label">
        {t('approvalCommand')}
      </p>
      {/* Focusable so a long command can be scrolled from the keyboard. */}
      <pre className="approval-command" dir="ltr" role="region" aria-labelledby={commandId} tabIndex={0}>
        <code>{command}</code>
      </pre>
      {decision && <p className="approval-outcome">{t(OUTCOME_COPY[decision])}</p>}
      {alwaysNotSaved && decision === 'approved' && (
        <p className="approval-outcome" role="status">
          {t('alwaysAllowNotSaved')}
        </p>
      )}
      {offered && decision === null && (
        <p id={alwaysId} className="field-hint approval-always-scope">
          {fillTemplate(t(SCOPE_COPY[alwaysScope.kind]), { tool: alwaysScope.tool, value: alwaysScope.value })}
        </p>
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
      <div className="approval-actions">
        <button
          ref={denyRef}
          type="button"
          className="btn btn-ghost"
          aria-disabled={locked || undefined}
          onClick={decide(onDeny)}
        >
          {t('approvalDeny')}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={locked || undefined}
          aria-describedby={warned ? privateId : undefined}
          onClick={decide(onApprove)}
        >
          {t(offered ? 'approvalAllowOnce' : 'approvalApprove')}
        </button>
        {offered && (
          <button
            type="button"
            className="btn btn-ghost"
            aria-disabled={locked || undefined}
            aria-describedby={decision === null ? alwaysId : undefined}
            onClick={decide(onAlwaysAllow)}
          >
            {t('approvalAlwaysAllow')}
          </button>
        )}
      </div>
    </section>
  );
}
