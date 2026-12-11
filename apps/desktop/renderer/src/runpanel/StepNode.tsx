import type { Pixel, Token } from '../sprites/art';
import { Pixels, wholeScale } from '../sprites/Pixels';

/**
 * Timeline nodes for the run panel (UX-4): each step is a small pixel planet on the run's orbit,
 * lit from the top-left like the 16x16 planets (BRAND.md §5). 8x8 art, drawn for this project.
 * Decorative: the step's words carry its meaning, never the colour alone (BRAND.md §3).
 */
export type NodeTone = 'sky' | 'oasis' | 'rose' | 'ember' | 'sand';
export type NodeShape =
  | { kind: 'planet'; tone: NodeTone }
  /** Thinking: a small four-point star, Suhail's shape. */
  | { kind: 'star' }
  /** An approval gate: the gold ring that means "waiting for you" (UX.md §2), with the outcome as its core. */
  | { kind: 'gate'; core: 'none' | 'oasis' | 'ember' | 'muted' }
  /** A stopped run: a hollow square. */
  | { kind: 'halt' };

function fromRows(rows: readonly string[], palette: Readonly<Record<string, Token>>): Pixel[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((ch, x) => {
      const fill = palette[ch];
      return fill ? [{ x, y, fill }] : [];
    }),
  );
}

const DISC = ['..####..', '.#hh###.', '#hh#####', '#h######', '######l#', '#####ll#', '.##lll#.', '..####..'];
const TONES: Record<NodeTone, { body: Token; hi: Token; lo: Token }> = {
  sky: { body: 'var(--art-sky)', hi: 'var(--art-sky-hi)', lo: 'var(--art-sky-lo)' },
  oasis: { body: 'var(--art-oasis)', hi: 'var(--art-oasis-hi)', lo: 'var(--art-oasis-lo)' },
  rose: { body: 'var(--art-rose)', hi: 'var(--art-rose-hi)', lo: 'var(--art-rose-lo)' },
  ember: { body: 'var(--art-ember)', hi: 'var(--art-ember-hi)', lo: 'var(--art-ember-lo)' },
  sand: { body: 'var(--art-sand)', hi: 'var(--art-canopus)', lo: 'var(--art-gold-lo)' },
};
const PLANETS = new Map<NodeTone, Pixel[]>(
  (Object.keys(TONES) as NodeTone[]).map((tone) => {
    const { body, hi, lo } = TONES[tone];
    return [tone, fromRows(DISC, { '#': body, h: hi, l: lo })];
  }),
);

const STAR = fromRows(['...#....', '...#....', '..#h#...', '##hHh##.', '..#h#...', '...#....', '...#....', '........'], {
  '#': 'var(--art-gold-lo)',
  h: 'var(--art-sand)',
  H: 'var(--art-canopus)',
});

const RING = ['..####..', '.#....#.', '#......#', '#..cc..#', '#..cc..#', '#......#', '.#....#.', '..####..'];
const CORES = { none: null, oasis: 'var(--oasis)', ember: 'var(--ember)', muted: 'var(--muted)' } as const;
const GATES = new Map(
  (Object.keys(CORES) as (keyof typeof CORES)[]).map((core) => {
    const fill = CORES[core];
    return [core, fromRows(RING, fill ? { '#': 'var(--gold)', c: fill } : { '#': 'var(--gold)' })];
  }),
);

const HALT = fromRows(['........', '.######.', '.#....#.', '.#....#.', '.#....#.', '.#....#.', '.######.', '........'], {
  '#': 'var(--muted)',
});

function art(shape: NodeShape): Pixel[] {
  switch (shape.kind) {
    case 'planet':
      return PLANETS.get(shape.tone) ?? [];
    case 'star':
      return STAR;
    case 'gate':
      return GATES.get(shape.core) ?? [];
    case 'halt':
      return HALT;
  }
}

export function StepNode({ shape, scale = 2 }: { shape: NodeShape; scale?: number }) {
  const s = wholeScale(scale);
  return (
    <svg
      className="sprite step-node"
      data-node={shape.kind}
      width={8 * s}
      height={8 * s}
      viewBox="0 0 8 8"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={art(shape)} />
    </svg>
  );
}
