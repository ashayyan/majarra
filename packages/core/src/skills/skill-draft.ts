import { SKILL_DESCRIPTION_MAX, SKILL_NAME_MAX } from './skill-store.js';

/**
 * P12-S3: a skill from instructions the person wrote. This only drafts: the name, a description
 * and the steps go back to the person, who edits them and saves. Nothing is kept until they do.
 */
export interface SkillDraft {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export const SKILL_INSTRUCTIONS_MAX = 20_000;

/** A name from a title: small ASCII letters, numbers and dashes, or "my-skill" when none fit. */
export function skillNameFrom(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SKILL_NAME_MAX)
    .replace(/-+$/g, '');
  return slug === '' ? 'my-skill' : slug;
}

const firstSentence = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  const end = flat.search(/[.!?؟](\s|$)/u);
  return end === -1 ? flat : flat.slice(0, end + 1);
};

/**
 * The first line is the title (a leading `#` is dropped); the rest are the steps. With one line,
 * that line is both. `title` overrides the first line.
 */
export function draftSkillFromInstructions(instructions: string, title?: string): SkillDraft | null {
  const text = instructions.replace(/\r\n/g, '\n').trim();
  if (text === '' || text.length > SKILL_INSTRUCTIONS_MAX) return null;
  const lines = text.split('\n');
  const first = (lines[0] ?? '').replace(/^#+\s*/, '').trim();
  const rest = lines.slice(1).join('\n').trim();
  const heading = title?.trim() || first;
  const body = title?.trim() ? text : rest === '' ? first : rest;
  const lead = heading.replace(/[.:;,\s]+$/u, '');
  const description = (rest === '' ? firstSentence(first) : `${lead}: ${firstSentence(rest)}`).slice(0, SKILL_DESCRIPTION_MAX);
  return { name: skillNameFrom(heading), description, body };
}
