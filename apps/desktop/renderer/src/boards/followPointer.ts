import type { PointerEvent as ReactPointerEvent } from 'react';
import { holdEscape } from '../keymap/escapeOrder';

/** Less than this, in pixels, is a press and no drag. */
const START = 4;

interface Follow {
  /** Every move once it is a drag, the first one included. */
  onMove: (e: PointerEvent) => void;
  /** Let go after a drag. */
  onDrop: (e: PointerEvent) => void;
  /** Escape, or the system took the pointer away: everything goes back. */
  onCancel: () => void;
  /** Let go without a drag. */
  onPress?: (() => void) | undefined;
}

/** Follows the pointer from a press until it is let go, wherever on the screen it goes. Escape ends a drag. */
export function followPointer(down: ReactPointerEvent, { onMove, onDrop, onCancel, onPress }: Follow): void {
  const { pointerId, clientX, clientY } = down;
  let release: (() => void) | null = null;
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    release?.();
  };
  const cancel = () => {
    stop();
    if (release) onCancel();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (!release && Math.hypot(e.clientX - clientX, e.clientY - clientY) < START) return;
    release ??= holdEscape('drag', cancel);
    onMove(e);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    stop();
    if (release) onDrop(e);
    else onPress?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
