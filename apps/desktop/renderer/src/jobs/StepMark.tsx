import { WorkMark } from '../states/WorkMark';

export type StepMarkState = 'open' | 'working' | 'waiting' | 'done' | 'failed' | 'stopped';

/**
 * How one step or helper stands, 18 pixels wide: a dotted ring before it starts, the work mark while
 * it is worked, waits for the person or is done, a cross when it failed, and an empty ring when it
 * was left. Each is its own shape, and decorative: the words beside it say the same.
 */
export function StepMark({ state, className }: { state: StepMarkState; className?: string }) {
  if (state === 'working' || state === 'waiting' || state === 'done') return <WorkMark state={state} {...(className && { className })} />;
  return (
    <svg
      className={className ? `step-mark ${className}` : 'step-mark'}
      data-state={state}
      viewBox="0 0 18 18"
      width="18"
      height="18"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="9" cy="9" r="7" />
      {state === 'failed' && <path d="M6.6 6.6l4.8 4.8M11.4 6.6l-4.8 4.8" />}
    </svg>
  );
}
