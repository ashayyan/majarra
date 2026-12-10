import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useT, type MessageKey } from '../i18n';

/** Risky action classes from PLAN.md §5; the PolicyEngine (P1-B6) decides which one a call is. */
export type RiskClass = 'shell' | 'file_write' | 'password' | 'payment' | 'app_launch';

const RISK_LABEL: Record<RiskClass, MessageKey> = {
  shell: 'riskShell',
  file_write: 'riskFileWrite',
  password: 'riskPassword',
  payment: 'riskPayment',
  app_launch: 'riskAppLaunch',
};

interface ApprovalCardProps {
  /** Tool name as the engine reports it, e.g. "Bash". Shown left to right. */
  tool: string;
  /** The exact command or action, shown verbatim in a left-to-right block. */
  command: string;
  risk: RiskClass;
  onApprove: () => void;
  onDeny: () => void;
}

/**
 * Asks the person to allow or deny one risky tool call (P1-F2a).
 * Keyboard first: focus starts on Deny, Enter never decides, and only the first decision counts.
 */
export function ApprovalCard({ tool, command, risk, onApprove, onDeny }: ApprovalCardProps) {
  const t = useT();
  const titleId = useId();
  const commandId = useId();
  const denyRef = useRef<HTMLButtonElement>(null);
  const decidedRef = useRef(false);
  const [decided, setDecided] = useState(false);

  useEffect(() => {
    denyRef.current?.focus();
  }, []);

  const decide = (callback: () => void) => () => {
    if (decidedRef.current) return;
    decidedRef.current = true;
    setDecided(true);
    callback();
  };

  // An Enter still held from typing the prompt must not approve anything: only a click or Space decides.
  const swallowEnter = (e: KeyboardEvent) => {
    if (e.key === 'Enter') e.preventDefault();
  };

  return (
    <section className="card approval-card" aria-labelledby={titleId} onKeyDown={swallowEnter}>
      <h3 id={titleId} className="approval-title">
        {t('approvalTitle')}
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
        <div>
          <dt>{t('approvalRisk')}</dt>
          <dd>
            <span className="approval-risk" data-risk={risk}>
              {t(RISK_LABEL[risk])}
            </span>
          </dd>
        </div>
      </dl>
      <p id={commandId} className="approval-label">
        {t('approvalCommand')}
      </p>
      {/* Focusable so a long command can be scrolled from the keyboard. */}
      <pre className="approval-command" dir="ltr" role="region" aria-labelledby={commandId} tabIndex={0}>
        <code>{command}</code>
      </pre>
      <div className="approval-actions">
        <button
          ref={denyRef}
          type="button"
          className="btn btn-ghost"
          aria-disabled={decided || undefined}
          onClick={decide(onDeny)}
        >
          {t('approvalDeny')}
        </button>
        <button type="button" className="btn btn-primary" aria-disabled={decided || undefined} onClick={decide(onApprove)}>
          {t('approvalApprove')}
        </button>
      </div>
    </section>
  );
}
