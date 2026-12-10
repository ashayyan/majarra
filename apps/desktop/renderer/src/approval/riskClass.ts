import type { RiskClass } from './ApprovalCard';

/**
 * Which risky class (PLAN.md §5) a tool call falls in, from the tool name the engine reports.
 * approval_request carries a risk level, not a class, so the card's reason row comes from here.
 * An unknown tool gets no class: the card then shows no reason rather than a wrong one.
 */
const BY_TOOL: Readonly<Record<string, RiskClass>> = {
  shell: 'shell',
  bash: 'shell',
  powershell: 'shell',
  cmd: 'shell',
  write: 'file_write',
  edit: 'file_write',
  multiedit: 'file_write',
  notebookedit: 'file_write',
  file_write: 'file_write',
  password: 'password',
  payment: 'payment',
  app_launch: 'app_launch',
};

export function riskClassFor(tool: string): RiskClass | null {
  const key = tool.trim().toLowerCase();
  return Object.hasOwn(BY_TOOL, key) ? (BY_TOOL[key] ?? null) : null;
}
