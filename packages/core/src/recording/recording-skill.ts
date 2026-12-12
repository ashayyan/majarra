import { SKILL_DESCRIPTION_MAX } from '../skills/skill-store.js';
import { skillNameFrom, type SkillDraft } from '../skills/skill-draft.js';
import type { Recording, RecordedStep } from './workflow-recording.js';

/**
 * P12-S2: a recording becomes a draft skill in the P8-B3 format: a name, a description and
 * numbered steps in plain words. A step where the person typed a secret becomes "ask me to type
 * it", never the secret. The draft is only a draft: the person tries it once and saves it.
 */

const GUARDED: Readonly<Record<NonNullable<RecordedStep['secret']>, string>> = {
  password: 'password',
  'card-number': 'card number',
  'card-code': 'card security code',
  'card-expiry': 'card expiry date',
  'one-time-code': 'one-time code',
};

const quoted = (s: string): string => `"${s.replace(/"/g, "'")}"`;

function thing(step: RecordedStep): string {
  const t = step.target;
  if (!t) return 'there';
  if (t.name && t.role) return `the ${t.role} ${quoted(t.name)}`;
  if (t.name) return quoted(t.name);
  return `the ${t.role ?? 'item'}`;
}

/** One step in plain words. */
export function recordedStepText(step: RecordedStep): string {
  const inApp = step.source === 'pc' ? `In ${step.where}, ` : '';
  const lead = (s: string): string => (inApp === '' ? s : inApp + s.charAt(0).toLowerCase() + s.slice(1));
  switch (step.action) {
    case 'open':
      return `Open ${step.where}.`;
    case 'click':
      return lead(`Click ${thing(step)}.`);
    case 'key':
      return lead(`Press ${step.key ?? 'Enter'}.`);
    case 'type':
    case 'select':
      if (step.secret !== null) {
        return lead(`Ask me to type my ${GUARDED[step.secret]} into ${thing(step)} myself. Never type it.`);
      }
      if (step.text === null || step.text === '') return lead(`Clear ${thing(step)}.`);
      return lead(step.action === 'select' ? `Pick ${quoted(step.text)} in ${thing(step)}.` : `Type ${quoted(step.text)} into ${thing(step)}.`);
  }
}

/** A draft skill from a recording, or null when nothing was kept. */
export function draftSkillFromRecording(recording: Recording, title?: string): SkillDraft | null {
  if (recording.steps.length === 0) return null;
  const first = recording.steps.find((s) => s.action === 'open') ?? recording.steps[0];
  let where = first?.where ?? '';
  try {
    if (first?.source === 'browser') where = new URL(where).host;
  } catch {
    // Keep it as recorded.
  }
  const heading = title?.trim() || `Recorded steps on ${where}`;
  const lines = recording.steps.map((s, i) => `${i + 1}. ${recordedStepText(s)}`);
  const body = [
    'Steps I recorded once. Follow them in order; if a page looks different, stop and ask me.',
    'Ask me before anything that sends, pays, books or signs in.',
    '',
    ...lines,
  ].join('\n');
  const description = `${heading}: ${recording.steps.length} recorded steps, starting on ${where}.`.slice(0, SKILL_DESCRIPTION_MAX);
  return { name: skillNameFrom(heading), description, body };
}
