import type { Pixel } from './art';

/** Whole-number scale only: 1 art pixel is always a whole number of CSS pixels (BRAND.md §5). */
export const wholeScale = (scale: number) => Math.max(1, Math.round(scale));

/** Joins horizontal runs of the same colour into one rect, so a 16x16 planet is ~40 nodes, not ~170. */
function runs(pixels: Pixel[]): Array<Pixel & { w: number }> {
  const sorted = [...pixels].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Array<Pixel & { w: number }> = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && last.y === p.y && last.x + last.w === p.x && last.fill === p.fill && last.o === p.o) last.w += 1;
    else out.push({ ...p, w: 1 });
  }
  return out;
}

/** Art-pixel rects in the parent's viewBox units. */
export function Pixels({ pixels }: { pixels: Pixel[] }) {
  return (
    <>
      {runs(pixels).map((p) => (
        <rect key={`${p.x},${p.y}`} x={p.x} y={p.y} width={p.w} height={1} fill={p.fill} fillOpacity={p.o} />
      ))}
    </>
  );
}

/** Pixels at a CSS scale, for pattern tiles that must not be transformed. One rect per pixel. */
export function ScaledPixels({ pixels, scale }: { pixels: Pixel[]; scale: number }) {
  return (
    <>
      {pixels.map((p) => (
        <rect
          key={`${p.x},${p.y}`}
          x={p.x * scale}
          y={p.y * scale}
          width={scale}
          height={scale}
          fill={p.fill}
          fillOpacity={p.o}
        />
      ))}
    </>
  );
}

/** A unique id safe inside url(#...). */
export const patternId = (prefix: string, reactId: string) => `${prefix}-${reactId.replace(/[^\w-]/g, '')}`;
