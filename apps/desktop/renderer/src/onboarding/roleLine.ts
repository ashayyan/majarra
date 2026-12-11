/** Longest role line the team step shows, in characters, ellipsis included. */
const MAX = 110;

/** A sentence ends at . ? ! (Arabic ؟ too) followed by a space or the end. */
const SENTENCE = /[^.?!؟]+[.?!؟]*(?=\s|$)/gu;

/** "You are General." / «أنت «الباحث».»: the prompt's self-introduction, which says no role. */
const INTRO = /^(you are|أنت)(?=\s)/iu;

/**
 * One line that says what a bot does, from its role prompt (P5-F2 team step). Skips the opening
 * "You are <name>." when a sentence follows it, and shortens long lines with an ellipsis.
 * Bot prompts are user data: shown as written, never translated.
 */
export function roleLine(rolePrompt: string): string {
  const sentences = (rolePrompt.trim().match(SENTENCE) ?? []).map((s) => s.trim()).filter(Boolean);
  const first = sentences[0];
  if (first === undefined) return '';
  const line = INTRO.test(first) && sentences[1] !== undefined ? sentences[1] : first;
  return line.length <= MAX ? line : `${line.slice(0, MAX - 1).trimEnd()}…`;
}
