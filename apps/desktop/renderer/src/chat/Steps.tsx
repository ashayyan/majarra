import { useId, useState } from 'react';
import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { useReducedMotion } from '../motion/reducedMotion';
import { useLocalStore } from '../shell/localStore';
import type { ApprovalEntry, ToolEntry } from './chatState';
import { formatLatency } from './replyMeta';
import { stepsShown } from './stepsShown';
import { stepKey, type ToolDetails } from './toolDetails';
import { ToolLine, ToolRow, type ToolStatus } from './ToolRow';

/**
 * A step in words: the answer to its question, when it asked one, says more than the run does.
 * The question is one of the same run: another run's steps may have the same ids.
 */
export function toolStatus(tool: ToolEntry, runId: string | null | undefined, approvals: readonly ApprovalEntry[]): ToolStatus {
  if (tool.never) return 'never';
  const [askedBy, id] = tool.live ? [tool.live.runId, tool.live.toolCallId] : [runId, tool.toolCallId];
  const gate = approvals.find((a) => a.runId === askedBy && a.toolCallId === id);
  if (gate?.status === 'denied' || gate?.status === 'expired') return gate.status;
  if (tool.denied) return tool.unanswered ? 'expired' : 'denied';
  // One of several steps asked for at once waits as well, though the bot named others after it.
  if (tool.state !== 'stopped' && (gate?.status === 'pending' || gate?.status === 'sending')) return 'waiting';
  return tool.state === 'done' && gate?.status === 'approved' ? 'allowed' : tool.state;
}

interface StepsProps {
  tools: readonly ToolEntry[];
  /** The run they are steps of. */
  runId?: string | null | undefined;
  approvals: readonly ApprovalEntry[];
  details: ToolDetails | undefined;
  /** How long the reply took, once it is over and was measured. */
  ms?: number | undefined;
}

/**
 * What the bot did for one reply. One step is a line of its own; more fold into one line that says
 * how many and how long, or, while the bot works, the step it is on. The line is a button, so Enter
 * and Space open the list.
 */
export function Steps({ tools, runId, approvals, details, ms }: StepsProps) {
  const t = useT();
  const id = useId();
  const still = useReducedMotion();
  // Kept with the view's opened rows: the log takes far rows off the page and puts them back.
  const key = `steps-${stepKey(runId, tools[0]?.toolCallId ?? '')}`;
  const full = useLocalStore(stepsShown) === 'full';
  const [chosen, setChosen] = useState(() => details?.isOpen(key));
  const open = chosen ?? full;
  const label = t('toolsLabel');
  const rows = (
    <ul className="tool-list" aria-label={label}>
      {tools.map((tool) => (
        <li key={tool.toolCallId}>
          <ToolRow
            name={tool.name}
            input={tool.input}
            status={toolStatus(tool, runId, approvals)}
            target={tool.target}
            never={tool.never}
            storedId={tool.storedId}
            details={details}
            detailKey={tool.live ? stepKey(tool.live.runId, tool.live.toolCallId) : stepKey(runId, tool.toolCallId)}
          />
        </li>
      ))}
    </ul>
  );
  if (tools.length < 2) return rows;

  // The step it is on: of several asked for at once, the ones after it have not begun.
  const now = tools.findLast((x) => ['running', 'waiting'].includes(toolStatus(x, runId, approvals)));
  const unrun = tools.filter((x) => ['denied', 'never', 'expired'].includes(toolStatus(x, runId, approvals))).length;
  const count = String(tools.length);
  const said = ms !== undefined ? fillTemplate(t('stepsWorked'), { time: formatLatency(ms), n: count }) : fillTemplate(t('stepsCount'), { n: count });
  const toggle = () => {
    details?.setOpen(key, !open);
    setChosen(!open);
  };
  return (
    <div className="steps" data-open={open || undefined}>
      <button type="button" className="steps-head" aria-expanded={open} aria-controls={id} onClick={toggle}>
        {now && <ToolLine name={now.name} input={now.input} status={toolStatus(now, runId, approvals)} target={now.target} still={still} />}
        <span className="steps-count">
          {said}
          {/* A no is not hidden in the list. */}
          {unrun > 0 && `, ${fillTemplate(t('stepsUnrun'), { n: String(unrun) })}`}
        </span>
        <LineIcon name="chevron" size={14} className="steps-chevron" />
      </button>
      <div id={id} className="steps-body" inert={!open}>
        <div className="steps-in">{open && rows}</div>
      </div>
    </div>
  );
}
