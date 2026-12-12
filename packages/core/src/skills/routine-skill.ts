/**
 * P12-S4: a routine runs a saved skill. A routine whose prompt starts with `/` and a skill's name
 * (`/expense-report for this week`) asks its bot to load that skill first. A name the routine's
 * bot has no skill for leaves the prompt as it is, so a typo never turns into another skill.
 */
const SLASH = /^\/([a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)(?=\s|$)/;

/** The skill a routine prompt names, or null. */
export function routineSkillName(prompt: string): string | null {
  return SLASH.exec(prompt.trimStart())?.[1] ?? null;
}

/** The text the routine's run gets: the skill named first, then the rest of the prompt. */
export function routineSkillText(prompt: string, skills: readonly string[]): string {
  const name = routineSkillName(prompt);
  if (name === null || !skills.includes(name)) return prompt;
  const rest = prompt.trimStart().slice(name.length + 1).trim();
  const lead = `Use your saved skill "${name}": load its steps with skills__use first, then follow them.`;
  return rest === '' ? lead : `${lead}\n\n${rest}`;
}
