/**
 * Collects items outside React and hands them over at most once per animation frame (P1.5-F1).
 * Main already sends text in 24 ms frames; this keeps the renderer to one commit per paint
 * however the IPC messages bunch up.
 */
export interface FrameClock {
  schedule(cb: () => void): number;
  cancel(id: number): void;
}

export interface FrameBatch<T> {
  /** Queue an item for the next frame. */
  push(item: T): void;
  /** Commit what is queued now (for events that must not wait, like the end of a run). */
  flush(): void;
  /** Drop what is queued and the frame asked for. */
  dispose(): void;
}

export const animationFrames: FrameClock = {
  schedule: (cb) => requestAnimationFrame(() => cb()),
  cancel: (id) => cancelAnimationFrame(id),
};

export function createFrameBatch<T>(commit: (items: T[]) => void, clock: FrameClock = animationFrames): FrameBatch<T> {
  let queued: T[] = [];
  let frame: number | null = null;

  const flush = () => {
    if (frame !== null) clock.cancel(frame);
    frame = null;
    if (queued.length === 0) return;
    const items = queued;
    queued = [];
    commit(items);
  };

  return {
    push(item) {
      queued.push(item);
      frame ??= clock.schedule(flush);
    },
    flush,
    dispose() {
      if (frame !== null) clock.cancel(frame);
      frame = null;
      queued = [];
    },
  };
}

/**
 * Run cb once the DOM as committed now has been painted: the next frame callback runs before
 * that frame's paint, and a task queued from it runs after the paint.
 */
export function afterNextPaint(cb: () => void): void {
  requestAnimationFrame(() => setTimeout(cb, 0));
}
