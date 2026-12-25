import type { KeyboardEvent } from 'react';

type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
const ARROWS: Readonly<Record<Arrow, readonly [number, number]>> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const isArrow = (key: string): key is Arrow => key in ARROWS;
/** How far one arrow key moves a box, and with Shift. */
const STEP = 16;
const LEAP = 64;

export interface DiagramActions {
  /** To the nearest box that way. While a link is drawn: the box it goes to. */
  go: (key: Arrow) => void;
  zoom: (to: 'in' | 'out' | 'fit') => void;
  nextLink: () => void;
  /** Ends what is going on, or lets go of what is chosen. False when there is nothing to end. */
  leave: () => boolean;
  /** Left out where the diagram is only to look at. */
  edit?: {
    move: (dx: number, dy: number) => void;
    add: () => void;
    connect: () => void;
    /** Ends the link that is drawn; false when none is. */
    finishLink: () => boolean;
    rename: () => void;
    remove: () => void;
    chooseAll: () => void;
  };
}

/** What each key does while a box, a link or the canvas has the focus. */
export function onDiagramKey(e: KeyboardEvent, { go, zoom, nextLink, leave, edit }: DiagramActions): void {
  const act = (run: () => void) => {
    e.preventDefault();
    run();
  };
  if (isArrow(e.key)) {
    const [dx, dy] = ARROWS[e.key];
    const by = e.shiftKey ? LEAP : STEP;
    const key = e.key;
    if (!e.altKey) act(() => go(key));
    else if (edit) act(() => edit.move(dx * by, dy * by));
    return;
  }
  if (e.key === 'Escape') {
    if (leave()) e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'a' && edit) act(edit.chooseAll);
    return;
  }
  if (e.altKey) return;
  switch (e.key) {
    case '+':
    case '=':
      return act(() => zoom('in'));
    case '-':
      return act(() => zoom('out'));
    case '0':
      return act(() => zoom('fit'));
    case 'l':
    case 'L':
      return act(nextLink);
  }
  if (!edit) return;
  switch (e.key) {
    case 'n':
    case 'N':
      return act(edit.add);
    case 'c':
    case 'C':
      return act(edit.connect);
    case 'Enter':
      return act(() => {
        if (!edit.finishLink()) edit.rename();
      });
    case 'F2':
      return act(edit.rename);
    case 'Delete':
    case 'Backspace':
      return act(edit.remove);
  }
}
