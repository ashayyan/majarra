/**
 * P8-F2 clarify card: a run that asks the person a question with choices. Claude Code's
 * AskUserQuestion sends `{ questions: [{ question, header?, multiSelect?, options: [{ label,
 * description? }] }] }`. Majarra never answers it (core claude-adapter tells Claude the person
 * answers next); the person's choices go out as their next message. Engine text: data, never markup.
 */
export const CLARIFY_TOOL = 'AskUserQuestion';

export interface ClarifyOption {
  readonly label: string;
  readonly description?: string;
}

export interface ClarifyQuestion {
  readonly question: string;
  readonly header?: string;
  readonly multiSelect: boolean;
  readonly options: readonly ClarifyOption[];
}

const QUESTIONS_MAX = 4;
const OPTIONS_MAX = 6;
const QUESTION_MAX = 500;
const LABEL_MAX = 120;
const DESCRIPTION_MAX = 300;
const HEADER_MAX = 40;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function clip(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const one = v.trim().replace(/\s+/g, ' ');
  if (one === '') return undefined;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export function isClarifyTool(name: string): boolean {
  return name === CLARIFY_TOOL;
}

/** The questions in an AskUserQuestion input, or null when there are none we can read. */
export function readClarify(name: string, input: unknown): readonly ClarifyQuestion[] | null {
  if (!isClarifyTool(name) || !isRecord(input) || !Array.isArray(input.questions)) return null;
  const questions: ClarifyQuestion[] = [];
  for (const q of input.questions.slice(0, QUESTIONS_MAX)) {
    if (!isRecord(q)) continue;
    const question = clip(q.question, QUESTION_MAX);
    if (question === undefined) continue;
    const options: ClarifyOption[] = [];
    const seen = new Set<string>();
    for (const o of Array.isArray(q.options) ? q.options.slice(0, OPTIONS_MAX) : []) {
      const label = clip(isRecord(o) ? o.label : o, LABEL_MAX);
      if (label === undefined || seen.has(label)) continue;
      seen.add(label);
      const description = isRecord(o) ? clip(o.description, DESCRIPTION_MAX) : undefined;
      options.push(description === undefined ? { label } : { label, description });
    }
    const header = clip(q.header, HEADER_MAX);
    questions.push({ question, ...(header !== undefined && { header }), multiSelect: q.multiSelect === true, options });
  }
  return questions.length > 0 ? questions : null;
}

/** The person's choices: per question, the labels picked, in the order the options are listed. */
export type ClarifyPicks = readonly (readonly string[])[];

/** One question's picks after a press: one choice replaces the last; with multiSelect, a press toggles. */
export function togglePick(picked: readonly string[], label: string, multiSelect: boolean): readonly string[] {
  if (picked.includes(label)) return picked.filter((l) => l !== label);
  return multiSelect ? [...picked, label] : [label];
}

/**
 * The answer as the person's message: one line per answered question ("question: choices"), then
 * their own words. One question with only choices picked reads as just the choices. Empty when
 * nothing was picked or written.
 */
export function clarifyAnswer(
  questions: readonly ClarifyQuestion[],
  picks: ClarifyPicks,
  own: string,
  join: (labels: readonly string[]) => string,
): string {
  const words = own.trim();
  const answered = questions.flatMap((q, i) => {
    const labels = q.options.map((o) => o.label).filter((l) => picks[i]?.includes(l));
    return labels.length > 0 ? [{ q, labels }] : [];
  });
  if (answered.length === 0) return words;
  const only = answered[0];
  if (questions.length === 1 && only && words === '') return join(only.labels);
  const lines = answered.map(({ q, labels }) => `${q.question}: ${join(labels)}`);
  return [...lines, ...(words === '' ? [] : [words])].join('\n');
}
