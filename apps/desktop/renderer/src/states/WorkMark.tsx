export type WorkState = 'working' | 'waiting' | 'done';

/**
 * How one piece of work goes, 18 pixels wide: a turning ring while it runs, a sun-yellow ring while
 * it needs the person, a drawn check once it is done. Decorative: the words beside it say the same.
 */
export function WorkMark({ state, size = 18, className }: { state: WorkState; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `work-mark ${className}` : 'work-mark'}
      data-state={state}
      viewBox="0 0 18 18"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="9" cy="9" r="7" />
      {state === 'working' && <circle className="work-mark-arc" cx="9" cy="9" r="7" />}
      {state === 'waiting' && <path d="M9 5.6v4.1M9 12.4h.01" />}
      {state === 'done' && <path d="M5.8 9.3 8 11.4l4.3-4.7" />}
    </svg>
  );
}
