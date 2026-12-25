/** What a step says when the person left it out: it is closed, and never counted as done. */
export const STEP_SKIPPED = 'You skipped this step';

interface Step {
  readonly status: 'open' | 'done' | 'failed';
  readonly lastFailure: string | null;
}

export const isSkipped = (step: Step): boolean => step.status === 'failed' && step.lastFailure === STEP_SKIPPED;

/** How far a goal is: a skipped step is no proven one, wherever that is said. */
export const stepCount = (steps: readonly Step[]): { readonly done: number; readonly skipped: number; readonly total: number } => ({
  done: steps.filter((s) => s.status === 'done').length,
  skipped: steps.filter(isSkipped).length,
  total: steps.length,
});
