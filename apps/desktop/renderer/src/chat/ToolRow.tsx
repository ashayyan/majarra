import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useT, type MessageKey } from '../i18n';
import { useNeverRule } from '../approval/neverRules';
import { LineIcon } from '../icons/LineIcon';
import { useReducedMotion } from '../motion/reducedMotion';
import { useLocalStore } from '../shell/localStore';
import type { NeverStop } from './chatState';
import { stepsShown } from './stepsShown';
import { toolInputText, toolKind, toolTarget } from './tools';
import { toolUnrun, toolWants, toolWords } from './toolWords';
import type { Printed, ToolDetails } from './toolDetails';

/** What a tool row says about its step. All but running, done, not started and stopped are the answer to its question. */
export type ToolStatus = 'running' | 'done' | 'notStarted' | 'waiting' | 'allowed' | 'denied' | 'never' | 'expired' | 'stopped';

const STATUS_COPY: Record<ToolStatus, MessageKey> = {
  running: 'toolRunning',
  done: 'toolDone',
  notStarted: 'toolNotStarted',
  waiting: 'toolWaiting',
  allowed: 'stepApproved',
  denied: 'toolDenied',
  never: 'toolNever',
  expired: 'stepExpired',
  stopped: 'toolStopped',
};

interface ToolRowProps {
  name: string;
  /** A live row's input. A stored row has none here: `storedId` names it for tool.get. */
  input: unknown;
  status: ToolStatus;
  /** Stored rows (P1.5-F2): the short target main read, and the tool run whose input opens on demand. */
  target?: string | null | undefined;
  storedId?: string | undefined;
  /** The Never rule that stopped the step. */
  never?: NeverStop | undefined;
  /** The view's opened rows and fetched inputs, kept across the log's unmount and mount. */
  details?: ToolDetails | undefined;
  /** This row's id in `details`. */
  detailKey?: string | undefined;
}

/** The step in plain words, for how it stands: "Wants to run this command", "Running a command", "Ran a command", "A command". */
function stepWords(name: string, status: ToolStatus): string {
  if (status === 'waiting') return toolWants(name);
  if (status === 'done' || status === 'allowed') return toolWords(name, 'did');
  return status === 'denied' || status === 'never' || status === 'expired' || status === 'notStarted' ? toolUnrun(name) : toolWords(name, 'doing');
}

/** A step on one line: what it does, to what, and how it stands when that is not simply done. */
export function ToolLine({ name, input, status, target, still }: { name: string; input: unknown; status: ToolStatus; target?: string | null | undefined; still: boolean }) {
  const t = useT();
  const on = target === undefined ? toolTarget(input) : target;
  return (
    <>
      <LineIcon name={toolKind(name)} size={16} className="tool-icon" />
      <span className="tool-name" data-live={status === 'running' || undefined} data-motion={still ? 'still' : undefined}>
        {stepWords(name, status)}
      </span>{' '}
      {on && (
        <bdi className="tool-target" dir="ltr" translate="no" style={{ '--letters': on.length } as CSSProperties}>
          {on}
        </bdi>
      )}{' '}
      {/* A finished or running step looks it; only the rest is spelled out. */}
      <span className={status === 'done' || status === 'running' ? 'sr-only' : 'tool-status'} data-status={status}>
        {t(STATUS_COPY[status])}
      </span>
    </>
  );
}

const deaf = () => () => undefined;

/** What a step prints, as it comes. It follows its end until the person scrolls up, and again once they are back there. */
function PrintedOutput({ printed }: { printed: Printed }) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLPreElement>(null);
  const follows = useRef(true);
  useLayoutEffect(() => {
    if (follows.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [printed]);
  return (
    <>
      <p id={id} className="tool-detail-label">
        {t(printed.cut ? 'toolPrintsLast' : 'toolPrints')}
      </p>
      <pre
        ref={box}
        role="region"
        aria-labelledby={id}
        tabIndex={0}
        translate="no"
        onScroll={(e) => {
          const el = e.currentTarget;
          follows.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {printed.text}
      </pre>
    </>
  );
}

/** Opens the rule where it can be taken back; nothing once it is gone. */
function OpenNeverRule({ never }: { never: NeverStop }) {
  const t = useT();
  const open = useNeverRule(never.ruleId);
  if (!open) return null;
  return (
    <button type="button" className="tool-rule" onClick={open}>
      {t('toolNeverOpen')}
    </button>
  );
}

type Loaded = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; text: string };

/**
 * One tool call, collapsed to a line (UX-3): what the bot did, in words, and to what.
 * The whole line is a disclosure button (aria-expanded), so Enter and Space open the full input,
 * under the tool's own name.
 * The input is laid out only while open; a stored row fetches it the first time it opens (P1.5-F2).
 */
export function ToolRow({ name, input, status, target: storedTarget, storedId, never, details, detailKey }: ToolRowProps) {
  const t = useT();
  const panelId = useId();
  const key = detailKey ?? storedId;
  const full = useLocalStore(stepsShown) === 'full';
  const printed = useSyncExternalStore(details?.subscribe ?? deaf, () => (detailKey === undefined ? undefined : details?.printed(detailKey)));
  const [chosen, setChosen] = useState(() => (key ? details?.isOpen(key) : undefined));
  const open = chosen ?? (full && printed !== undefined && status === 'running');
  const [loaded, setLoaded] = useState<Loaded>(() => {
    const have = storedId && details ? details.read(storedId) : undefined;
    return have === undefined ? { state: 'loading' } : { state: 'ready', text: have };
  });
  const still = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  // An opened step shows its input in full, even at the foot of a scrolled log.
  useLayoutEffect(() => {
    if (open) panelRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  const needsFetch = Boolean(open && storedId && details && loaded.state !== 'ready');
  useEffect(() => {
    if (!needsFetch || !storedId || !details) return;
    let current = true;
    void details.load(storedId).then((text) => {
      if (current) setLoaded(text === null ? { state: 'failed' } : { state: 'ready', text });
    });
    return () => {
      current = false;
    };
  }, [needsFetch, storedId, details]);

  const expandable = storedId || printed ? true : input !== undefined && toolInputText(input) !== '';

  const toggle = () => {
    const next = !open;
    if (key && details) details.setOpen(key, next);
    if (next && loaded.state === 'failed') setLoaded({ state: 'loading' });
    setChosen(next);
  };

  const line = <ToolLine name={name} input={input} status={status} target={storedId ? (storedTarget ?? null) : undefined} still={still} />;

  if (!expandable) {
    return (
      <div className="tool-row" data-status={status}>
        <div className="tool-line">{line}</div>
        {never && <OpenNeverRule never={never} />}
      </div>
    );
  }

  let body: ReactNode = null;
  if (open) {
    const text = storedId ? (loaded.state === 'ready' ? loaded.text : null) : toolInputText(input);
    body =
      text !== null ? (
        <>
          <p className="tool-detail-label">
            {t('toolInput')}{' '}
            <code dir="ltr" translate="no">
              {name}
            </code>
          </p>
          <pre tabIndex={0} translate="no">
            <code>{text}</code>
          </pre>
        </>
      ) : (
        <p className="tool-detail-note" role={loaded.state === 'failed' ? 'alert' : undefined}>
          {t(loaded.state === 'failed' ? 'toolLoadFailed' : 'toolLoading')}
        </p>
      );
  }

  return (
    <div className="tool-row" data-status={status} data-open={open ? 'true' : undefined}>
      <button type="button" className="tool-line tool-toggle" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        {line}
        <LineIcon name="chevron" size={14} className="tool-chevron" />
      </button>
      {never && <OpenNeverRule never={never} />}
      <div
        id={panelId}
        ref={panelRef}
        className="tool-detail"
        hidden={!open}
        aria-busy={open && storedId !== undefined && loaded.state === 'loading'}
      >
        {body}
        {open && printed && <PrintedOutput printed={printed} />}
      </div>
    </div>
  );
}
