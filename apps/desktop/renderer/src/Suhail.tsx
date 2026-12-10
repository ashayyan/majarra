// Suhail (Canopus) sprite: 15x15 pixel four-point star, gold core, canopus highlight (BRAND.md §2, §5).
const RAYS: ReadonlyArray<readonly [number, number, number, number]> = [
  [7, 0, 1, 15], // vertical ray
  [0, 7, 15, 1], // horizontal ray
  [6, 3, 3, 9],
  [3, 6, 9, 3],
  [5, 5, 5, 5],
];

export function Suhail({ size = 60 }: { size?: number }) {
  return (
    <svg
      className="suhail"
      width={size}
      height={size}
      viewBox="0 0 15 15"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {RAYS.map(([x, y, w, h]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} fill="var(--gold)" />
      ))}
      <rect x={6} y={6} width={3} height={3} fill="var(--canopus)" />
      <rect x={7} y={4} width={1} height={1} fill="var(--canopus)" />
    </svg>
  );
}
