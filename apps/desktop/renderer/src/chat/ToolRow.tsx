import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { PixelIcon, useReducedMotion } from '../sprites';
import { toolInputText, toolKind, toolTarget } from './tools';

/** What a tool row says about its step. waiting/denied come from the step's approval card. */
export type ToolStatus = 'running' | 'done' | 'waiting' | 'denied' | 'stopped';

const STATUS_COPY: Record<ToolStatus, MessageKey> = {
  running: 'toolRunning',
  done: 'toolDone',
  waiting: 'toolWaiting',
  denied: 'toolDenied',
  stopped: 'toolStopped',
};

interface ToolRowProps {
  name: string;
  input: unknown;
  status: ToolStatus;
}

/**
 * One tool call, collapsed to a line (UX-3): icon, tool name, short target and status in words.
 * The whole line is a disclosure button (aria-expanded), so Enter and Space open the full input.
 */
export function ToolRow({ name, input, status }: ToolRowProps) {
  const t = useT();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const still = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  // An opened step shows its input in full, even at the foot of a scrolled log.
  useLayoutEffect(() => {
    if (open) panelRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  const target = toolTarget(input);
  const detail = toolInputText(input);

  const line = (
    <>
      <PixelIcon name={toolKind(name)} className="tool-icon" />
      <bdi className="tool-name" dir="ltr" translate="no">
        {name}
      </bdi>
      {target && (
        <bdi className="tool-target" dir="ltr" translate="no">
          {target}
        </bdi>
      )}
      <span className="tool-status" data-status={status} data-motion={still ? 'still' : undefined}>
        <span className="tool-status-mark" aria-hidden="true" />
        {t(STATUS_COPY[status])}
      </span>
    </>
  );

  if (!detail) {
    return (
      <div className="tool-row" data-status={status}>
        <div className="tool-line">{line}</div>
      </div>
    );
  }

  return (
    <div className="tool-row" data-status={status} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="tool-line tool-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {line}
        <PixelIcon name="chevron" className="tool-chevron" />
      </button>
      <div id={panelId} ref={panelRef} className="tool-detail" hidden={!open}>
        <p className="tool-detail-label">{t('toolInput')}</p>
        <pre dir="ltr" tabIndex={0} translate="no">
          <code>{detail}</code>
        </pre>
      </div>
    </div>
  );
}
