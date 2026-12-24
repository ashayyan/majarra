/** The source numbers an answer cites: `[3]`, `[1][2]` or `[1, 4]`, outside code and links. */
export interface Citations {
  /** Numbers that have a source, each once, lowest first. */
  readonly cited: readonly number[];
  /** Numbers no source has. */
  readonly missing: readonly number[];
}

const NUMBERS = /\[([1-9]\d{0,2}(?: ?, ?[1-9]\d{0,2}){0,20})\](?![(:])/g;

/** The text without fenced blocks and without `code` in a line. */
function withoutCode(text: string): string {
  let fence: string | null = null;
  const lines = text.split('\n').map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (mark?.[1]?.startsWith(fence) === true && mark[2]?.trim() === '') fence = null;
      return '';
    }
    if (mark?.[1] !== undefined && !(mark[1].startsWith('`') && mark[2]?.includes('`') === true)) {
      fence = mark[1];
      return '';
    }
    return line;
  });
  // A run of backticks opens code that the next run of the same length closes.
  const parts = lines.join('\n').split(/(`+)/);
  const nextOfLength = new Map<number, number>();
  const closes: (number | undefined)[] = [];
  for (let i = parts.length - 2; i > 0; i -= 2) {
    const length = parts[i]?.length ?? 0;
    closes[i] = nextOfLength.get(length);
    nextOfLength.set(length, i);
  }
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 0) out.push(parts[i] ?? '');
    else i = closes[i] ?? i;
  }
  return out.join(' ');
}

export function checkCitations(text: string, sources: readonly { readonly n: number }[]): Citations {
  const known = new Set(sources.map((s) => s.n));
  const found = new Set<number>();
  for (const m of withoutCode(text).matchAll(NUMBERS)) for (const n of (m[1] ?? '').split(',')) found.add(Number(n));
  const all = [...found].sort((a, b) => a - b);
  return { cited: all.filter((n) => known.has(n)), missing: all.filter((n) => !known.has(n)) };
}
