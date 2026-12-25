import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { WorkMark } from '../states/WorkMark';
import type { StepView } from '../chat/activity';
import type { ToolKind } from '../chat/tools';

const TOOL_ICON: Record<ToolKind, LineIconName> = { file: 'file', search: 'search', web: 'web', shell: 'terminal', other: 'other' };

function iconOf(step: StepView): LineIconName {
  switch (step.kind) {
    case 'thinking':
      return 'spark';
    case 'reply':
      return 'chat';
    case 'tool':
      return TOOL_ICON[step.tool?.kind ?? 'other'];
    case 'approval':
      return step.status === 'approved' ? 'gate' : 'shield';
    case 'end':
      return step.status === 'completed' ? 'check' : step.status === 'error' ? 'warning' : 'halt';
  }
}

/**
 * One step of a run on its line: what kind of step it was, or, on the step under way, a ring that
 * turns while it works and is sun yellow while it needs the person. Decorative: the step's words
 * carry its meaning.
 */
export function StepNode({ step, active = false }: { step: StepView; active?: boolean }) {
  if (active) return <WorkMark state={step.status === 'waiting' ? 'waiting' : 'working'} className="step-node" />;
  return <LineIcon name={iconOf(step)} className={`step-node${step.status === 'error' || step.status === 'denied' || step.status === 'never' ? ' step-node--bad' : ''}`} />;
}
