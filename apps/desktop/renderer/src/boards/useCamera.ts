import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Box, DiagramLayout } from './layout';

/** What part of the diagram is on the canvas: a point of it lands at `p * z + (x, y)`. */
export interface Camera {
  x: number;
  y: number;
  z: number;
}
type Point = { x: number; y: number };

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2;
const ZOOM_STEP = 1.25;
/** The space round the diagram when all of it shows. */
export const PAD = 24;
/** The size used before the canvas knows its own, and where nothing has one, as in a test. */
const START = { w: 640, h: 360 };
/** Smaller than this, a label is too small to write in. */
const WRITE_MIN = 0.8;

/**
 * The view of a canvas. Until the person moves it, it shows all of the diagram; Fit goes back to that.
 * Ctrl and the wheel zoom at the pointer. The wheel alone scrolls the page, unless the canvas is the page.
 */
export function useCamera(canvas: RefObject<HTMLElement | null>, layout: DiagramLayout, { full, foot }: { full: boolean; foot: number }) {
  const [size, setSize] = useState(START);
  const [own, setOwn] = useState<Camera | null>(null);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setSize({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [canvas]);

  const room = { w: size.w - 2 * PAD, h: size.h - PAD - Math.max(PAD, foot) };
  const z = Math.min(1, Math.max(1, room.w) / Math.max(1, layout.width), Math.max(1, room.h) / Math.max(1, layout.height));
  const fit: Camera = { z, x: PAD + (room.w - layout.width * z) / 2 - layout.x * z, y: PAD + (room.h - layout.height * z) / 2 - layout.y * z };
  const camera = own ?? fit;
  /** A large diagram is all in sight only when it is smaller than that. */
  const least = Math.min(ZOOM_MIN, z);

  /** The point of the diagram under a point of the window. */
  const toDiagram = (e: { clientX: number; clientY: number }): Point => {
    const box = canvas.current?.getBoundingClientRect();
    return { x: (e.clientX - (box?.left ?? 0) - camera.x) / camera.z, y: (e.clientY - (box?.top ?? 0) - camera.y) / camera.z };
  };
  /** Zooms, and keeps what is at a point of the canvas where it is. */
  const zoomTo = (next: number, at: Point = { x: size.w / 2, y: size.h / 2 }) => {
    const to = Math.min(ZOOM_MAX, Math.max(least, next));
    const by = to / camera.z;
    setOwn({ z: to, x: at.x - (at.x - camera.x) * by, y: at.y - (at.y - camera.y) * by });
  };

  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (!e.ctrlKey && !full) return;
    e.preventDefault();
    const px = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (!e.ctrlKey) return setOwn({ ...camera, x: camera.x - (e.shiftKey ? e.deltaY : e.deltaX) * px, y: camera.y - (e.shiftKey ? 0 : e.deltaY) * px });
    const box = canvas.current?.getBoundingClientRect();
    // One notch of a wheel is one step of the buttons; a trackpad's small moves are small steps.
    zoomTo(camera.z * ZOOM_STEP ** (-Math.max(-100, Math.min(100, e.deltaY * px)) / 100), { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) });
  });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const listen = (e: WheelEvent) => onWheel(e);
    // React's own wheel handler cannot stop the page from scrolling.
    el.addEventListener('wheel', listen, { passive: false });
    return () => el.removeEventListener('wheel', listen);
  }, [canvas]);

  const start = useRef(camera);
  return {
    camera,
    toDiagram,
    canZoomIn: camera.z < ZOOM_MAX,
    canZoomOut: camera.z > least,
    zoomIn: () => zoomTo(camera.z * ZOOM_STEP),
    zoomOut: () => zoomTo(camera.z / ZOOM_STEP),
    fit: () => setOwn(null),
    /** Keeps the view where it is while the diagram under it changes. */
    hold: () => setOwn(camera),
    grab: () => {
      start.current = camera;
    },
    pan: (dx: number, dy: number) => setOwn({ ...start.current, x: start.current.x + dx, y: start.current.y + dy }),
    /** Brings a box into the view, and near enough to read when it is about to be written in. */
    reveal: ({ x, y, w, h }: Pick<Box, 'x' | 'y' | 'w' | 'h'>, writing = false) => {
      const to = writing ? Math.max(WRITE_MIN, camera.z) : camera.z;
      const into = (from: number, length: number, at: number, max: number) => Math.min(Math.max(at, PAD - from * to), Math.max(PAD, max - PAD - length * to) - from * to);
      const near = to === camera.z ? camera : { x: size.w / 2 - (x + w / 2) * to, y: size.h / 2 - (y + h / 2) * to };
      const next = { z: to, x: into(x, w, near.x, size.w), y: into(y, h, near.y, size.h) };
      if (next.x !== camera.x || next.y !== camera.y || next.z !== camera.z) setOwn(next);
    },
  };
}
