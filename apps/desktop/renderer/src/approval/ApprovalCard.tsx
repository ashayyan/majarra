import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { toolKnown, toolStep, toolThing, toolWords } from '../chat/toolWords';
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
 * question from anywhere inside it, and from the page itself while it is on show. One inside another
 * counts as the outer: the title bar over a chat is the chat's too (App.tsx). A box that holds
 * words keeps its Ctrl+Enter: the person is writing, not answering.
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
   * On mount, focus Deny: 'take' unless the cursor is in a box (a card that just appeared), 'ifIdle'
   * only when nothing else has focus (a card given back after a failed decision, or shown again
   * after a reload).
   * A settled card never takes focus.
   */
  focus?: 'take' | 'ifIdle' | undefined;
  /** P12-L2: the scope main offers for Always allow; with onAlwaysAllow, a third button shows. */
  alwaysScope?: AllowScopeView | null | undefined;
  onAlwaysAllow?: (() => void) | undefined;
  /** Denies this step and never lets a bot take one like it again. With alwaysScope, a quiet button shows. */
  onNever?: (() => void) | undefined;
  /** The Never rule could not be saved, so nothing was decided. */
  neverFailed?: 'key' | 'other' | false | undefined;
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

const NEVER_COPY: Record<AllowScopeView['kind'], MessageKey> = {
  command: 'godNeverStopsCommand',
  host: 'godNeverStopsHost',
  tool: 'godNeverStopsTool',
};

function nothingFocused(doc: Document): boolean {
  const active = doc.activeElement;
  return active === null || active === doc.body || active === doc.documentElement;
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** The box the element is, when words are written in it. */
function textBox(el: Element | null): HTMLElement | null {
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type))) return el;
  return el instanceof HTMLElement && el.isContentEditable ? el : null;
}

const holdsWords = (box: HTMLElement) =>
  (box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement ? box.value : (box.textContent ?? '')).trim() !== '';

/** The key was pressed on nothing in particular, and this chat is what the window shows. */
function onThePage(target: Node, scope: Element): boolean {
  const doc = scope.ownerDocument;
  if (target !== doc.body && target !== doc.documentElement) return false;
  return scope.closest('[hidden], [inert]') === null && doc.querySelector('[role="dialog"][aria-modal="true"]') === null;
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Whole lines a long command shows before the rest is folded. A short window shows fewer (approval.css). */
const LINES_SHOWN = 8;

interface Fold {
  more: number;
  open: boolean;
  toggle: () => void;
}

/**
 * How many lines of a command are out of sight while it is folded. 0: it all shows. Measured, since a
 * line of the box is not a line of the text; without a layout to measure nothing is folded.
 */
function useFolded(text: string): [RefObject<HTMLPreElement | null>, Fold] {
  const ref = useRef<HTMLPreElement>(null);
  const [more, setMore] = useState(0);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    const measure = () => {
      const style = getComputedStyle(box);
      const line = parseFloat(style.lineHeight);
      if (!(line > 0)) return;
      const lines = Math.round((box.scrollHeight - parseFloat(style.paddingBlockStart) - parseFloat(style.paddingBlockEnd)) / line);
      const shown = Number(style.getPropertyValue('--lines')) || LINES_SHOWN;
      // One line over is shown: a button for it would take as much room.
      setMore(lines > shown + 1 ? lines - shown : 0);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [text]);
  return [ref, { more, open, toggle: () => setOpen((o) => !o) }];
}

function Command({ id, text, box, fold }: { id: string; text: string; box: RefObject<HTMLPreElement | null>; fold: Fold }) {
  const t = useT();
  if (text === '') return null;
  return (
    // Focusable so a long command can be scrolled from the keyboard.
    <pre id={id} ref={box} className="approval-command" role="region" aria-label={t('approvalCommand')} tabIndex={0} data-fold={fold.more === 0 ? undefined : fold.open ? 'open' : 'shut'}>
      <code>{text}</code>
    </pre>
  );
}

/** Says how much of the command is out of sight, and shows it. */
function MoreLines({ id, fold }: { id: string; fold: Fold }) {
  const t = useT();
  if (fold.more === 0) return null;
  return (
    <button type="button" className="btn btn-quiet approval-more" aria-expanded={fold.open} aria-controls={id} onClick={fold.toggle}>
      {fold.open ? t('approvalFewerLines') : fillTemplate(t('approvalMoreLines'), { n: String(fold.more) })}
      <LineIcon name="chevron" size={14} />
    </button>
  );
}

/** A settled approval: what was asked and how it ended. `notSaved`: the Always allow that came with it was not kept. */
export function ApprovalRecord({ tool, command, decision, notSaved = false }: { tool: string; command: string; decision: ApprovalCardDecision; notSaved?: boolean }) {
  const t = useT();
  const id = useId();
  const [commandRef, fold] = useFolded(command);
  return (
    <section className="approval-card" aria-labelledby={id} data-decision={decision}>
      <p id={id} className="approval-outcome">
        <LineIcon name={OUTCOME_ICON[decision]} />
        <span>{fillTemplate(t(OUTCOME_COPY[decision]), { what: toolWords(tool, 'thing') })}</span>
      </p>
      <Command id={`${id}-command`} text={command} box={commandRef} fold={fold} />
      <MoreLines id={`${id}-command`} fold={fold} />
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
 * Keyboard first: focus starts on Deny unless the cursor is in a box, Enter never decides, and only
 * the first decision counts. From its chat Ctrl+Enter allows this once and Esc denies; from a box
 * that holds words Ctrl+Enter is about the words. Keys that started inside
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
  onNever,
  neverFailed = false,
  privateData = [],
  title,
  details = [],
}: ApprovalCardProps) {
  const t = useT();
  const titleId = useId();
  const alwaysId = useId();
  const neverId = useId();
  const privateId = useId();
  const warned = privateData.length > 0;
  const offered = alwaysScope !== null && onAlwaysAllow !== undefined;
  const scopeWords = alwaysScope && { tool: toolThing(alwaysScope.tool), value: alwaysScope.value };
  const [commandRef, fold] = useFolded(command);
  const step = toolStep(tool);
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
    if (deny && !lockedAtMount.current && (nothingFocused(deny.ownerDocument) || (focusAtMount.current === 'take' && !textBox(deny.ownerDocument.activeElement)))) {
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
    let chat: Element | null = null;
    for (let up: Element | null | undefined = cardRef.current; (up = up?.closest('[data-approval-scope]')); up = up.parentElement) chat = up;
    const target = e.target as Element;
    if (!(chat ?? cardRef.current)?.contains(target) && !(chat && onThePage(target, chat))) return;
    const box = allow ? textBox(target) : null;
    if (box && holdsWords(box)) return;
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
        </p>
        {step && <p className="approval-line">{fillTemplate(t('approvalStep'), { step })}</p>}
        <Command id={`${titleId}-command`} text={command} box={commandRef} fold={fold} />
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
        {neverFailed && (
          <p className="approval-line" role="alert">
            {t(neverFailed === 'key' ? 'godNeverKey' : 'godNeverNotSaved')}
          </p>
        )}
        {offered && (
          <p id={alwaysId} className="approval-line">
            {fillTemplate(t(SCOPE_COPY[alwaysScope.kind]), scopeWords ?? {})}
          </p>
        )}
        {alwaysScope !== null && onNever && (
          <p id={neverId} className="approval-line">
            {fillTemplate(t(NEVER_COPY[alwaysScope.kind]), scopeWords ?? {})}
          </p>
        )}
      </div>
      <div className="approval-actions">
        <MoreLines id={`${titleId}-command`} fold={fold} />
        {offered && (
          <button type="button" className="btn btn-quiet" aria-disabled={locked || undefined} aria-describedby={alwaysId} onClick={(e) => decide(e, onAlwaysAllow)}>
            {t('approvalAlwaysAllow')}
          </button>
        )}
        {alwaysScope !== null && onNever && (
          <button type="button" className="btn btn-quiet" aria-disabled={locked || undefined} aria-describedby={neverId} onClick={(e) => decide(e, onNever)}>
            {t('godNever')}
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
