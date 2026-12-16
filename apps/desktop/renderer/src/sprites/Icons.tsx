import { type Pixel, type Token } from './art';
import { Pixels, wholeScale } from './Pixels';

/**
 * Small pixel icons for the thread (UX-3): tool kinds, the reply chips and the starter mark.
 * Drawn for this project on an 8x8 or 7x7 grid; decorative, the text beside them carries the meaning.
 */
type Palette = Readonly<Record<string, Token>>;

function fromRows(rows: readonly string[], palette: Palette): Pixel[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((ch, x) => {
      const fill = palette[ch];
      return fill ? [{ x, y, fill }] : [];
    }),
  );
}

const INK: Palette = { '#': 'var(--sand)', g: 'var(--gold)' };

const ICONS = {
  // A terminal window with a prompt.
  shell: fromRows(['########', '#......#', '#g.....#', '#.g....#', '#g..gg.#', '#......#', '########', '........'], INK),
  // A page with a folded corner and two lines of text.
  file: fromRows(['.####...', '.#..##..', '.#...##.', '.#gg..#.', '.#....#.', '.#ggg.#.', '.#....#.', '.######.'], INK),
  // A magnifier.
  search: fromRows(['.###....', '#ggg#...', '#ggg#...', '#ggg#...', '.###....', '....#...', '.....##.', '......##'], INK),
  // A globe with a meridian and the equator.
  web: fromRows(['..####..', '.#.g#.#.', '#..g...#', '#gggggg#', '#..g...#', '.#.g..#.', '..####..', '........'], INK),
  // Any other tool: a small four-point star, Suhail's shape.
  other: fromRows(['...g....', '...g....', '..ggg...', 'ggg#ggg.', '..ggg...', '...g....', '...g....', '........'], INK),
  // Chips: a tile stack for tokens, a dinar for cost, an hourglass of sand for time.
  tokens: fromRows(['##.##..', '##.##..', '.......', '##.##..', '##.gg..', '.......', '.......'], INK),
  cost: fromRows(['..ggg..', '.gGGGg.', 'gGg.gGg', 'gG.g.Gg', 'gGg.gGg', '.gGGGg.', '..ggg..'], {
    g: 'var(--art-gold)',
    G: 'var(--art-gold-lo)',
  }),
  time: fromRows(['#######', '.#...#.', '..#.#..', '...g...', '..#g#..', '.#ggg#.', '#######'], INK),
  // Speed: a falcon's dive, three trailing streaks and a point.
  speed: fromRows(['.......', '##.....', '..##g..', '#####g.', '..##g..', '##.....', '.......'], INK),
  // Disclosure chevron, pointing to the inline end in LTR art (mirrored in RTL by CSS).
  chevron: fromRows(['#....', '##...', '###..', '##...', '#....'], { '#': 'var(--sand)' }),
  // Starter mark: Suhail in miniature.
  starter: fromRows(['...g...', '...g...', '..ggg..', 'gggHggg', '..ggg..', '...g...', '...g...'], {
    g: 'var(--gold)',
    H: 'var(--canopus)',
  }),
  // P2-F2: a speech bubble (new chat with a bot) and a plus (a new planet), drawn in currentColor.
  chat: fromRows(['#######', '#.....#', '#.#.#.#', '#.....#', '###.###', '..##...', '..#....'], { '#': 'var(--icon-ink)' }),
  plus: fromRows(['..#..', '..#..', '#####', '..#..', '..#..'], { '#': 'var(--icon-ink)' }),
  menu: fromRows(['#######', '.......', '#######', '.......', '#######'], { '#': 'var(--icon-ink)' }),
  // P2-F2: the room lead's crown, in gold.
  // P2-F1: a pencil (edit a bot) and a return arrow (continue the last chat), drawn in currentColor.
  edit: fromRows(['.....##', '....###', '...###.', '..###..', '.###...', '##.....', '###....'], { '#': 'var(--icon-ink)' }),
  resume: fromRows(['..#....', '.##....', '#######', '.##...#', '..#...#', '......#', '..#####'], { '#': 'var(--icon-ink)' }),
  crown: fromRows(['g..g..g', 'gg.g.gg', 'ggggggg', 'gGgGgGg', 'ggggggg'], { g: 'var(--art-gold)', G: 'var(--art-gold-lo)' }),
  // P4-F1 logbook kinds. An approval gate (two posts, a gold bar), a stop block, a key, a ringed
  // planet (a bot), three joined stars (a room).
  gate: fromRows(['#.....#', '#.....#', '#ggggg#', '#.....#', '#ggggg#', '#.....#', '#.....#'], INK),
  halt: fromRows(['.......', '.#####.', '.#ggg#.', '.#ggg#.', '.#ggg#.', '.#####.', '.......'], INK),
  key: fromRows(['.###...', '#g..#..', '#...#..', '.###...', '..#....', '..##...', '..#g...'], INK),
  planet: fromRows(['.......', '..###..', '.#####.', 'ggggggg', '.#####.', '..###..', '.......'], INK),
  stars: fromRows(['g......', '.#.....', '..#..g.', '...##..', '...#...', '...#...', '...g...'], INK),
} as const;

export type IconName = keyof typeof ICONS;

const SIZE: Record<IconName, number> = {
  shell: 8,
  file: 8,
  search: 8,
  web: 8,
  other: 8,
  tokens: 7,
  cost: 7,
  time: 7,
  speed: 7,
  starter: 7,
  chevron: 5,
  chat: 7,
  plus: 5,
  menu: 7,
  edit: 7,
  resume: 7,
  crown: 7,
  gate: 7,
  halt: 7,
  key: 7,
  planet: 7,
  stars: 7,
};

export function PixelIcon({ name, scale = 2, className }: { name: IconName; scale?: number; className?: string }) {
  const s = wholeScale(scale);
  const size = SIZE[name];
  return (
    <svg
      className={['sprite', 'sprite-icon', className ?? ''].filter(Boolean).join(' ')}
      data-icon={name}
      width={size * s}
      height={size * s}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={ICONS[name]} />
    </svg>
  );
}
