/**
 * Tool rows (UX-3): which icon a tool gets, the short target shown on its collapsed row, and
 * the full input for the expanded row. Tool names and inputs are engine data, shown as is (LTR).
 */
export type ToolKind = 'shell' | 'file' | 'search' | 'web' | 'other';

const KINDS: readonly (readonly [ToolKind, RegExp])[] = [
  ['shell', /bash|shell|terminal|command|powershell|exec/i],
  ['web', /web|fetch|url|browser|http/i],
  ['search', /grep|glob|search|find/i],
  ['file', /read|write|edit|file|notebook|patch/i],
];

export function toolKind(name: string): ToolKind {
  return KINDS.find(([, re]) => re.test(name))?.[0] ?? 'other';
}

/** What a tool does to its target, as the sidebar says it: "Reading example.com/prices". */
export type ToolAct = 'reading' | 'running' | 'searching' | 'editing';

/** Null when the target is not what the tool acts on: toolWords.ts then says the whole step. */
export function toolAct(name: string): ToolAct | null {
  if (/search|grep|glob|find/i.test(name)) return 'searching';
  if (/write|edit|patch/i.test(name)) return 'editing';
  switch (toolKind(name)) {
    case 'shell':
      return 'running';
    case 'web':
    case 'file':
      return 'reading';
    default:
      return null;
  }
}

/** Input fields that name what a tool acts on, most telling first. */
const TARGET_FIELDS = ['command', 'file_path', 'notebook_path', 'pattern', 'query', 'url', 'path', 'description'];
const TARGET_MAX = 60;

function oneLine(text: string): string {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length > TARGET_MAX ? `${line.slice(0, TARGET_MAX - 1)}…` : line;
}

export function toolTarget(input: unknown): string | null {
  if (typeof input === 'string') return input.trim() ? oneLine(input) : null;
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  for (const field of TARGET_FIELDS) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) return oneLine(value);
  }
  return null;
}

const INPUT_MAX = 2_000;

export function toolInputText(input: unknown): string {
  if (input === undefined) return '';
  let text: string;
  try {
    text = typeof input === 'string' ? input : (JSON.stringify(input, null, 2) ?? '');
  } catch {
    text = '';
  }
  return text.length > INPUT_MAX ? `${text.slice(0, INPUT_MAX)}…` : text;
}
