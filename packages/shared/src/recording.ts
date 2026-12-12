/**
 * P12-S1, P12-S2: record a workflow once in Majarra's browser and turn it into a draft skill.
 * Start begins recording what the person does while they hold control of the browser; Stop hands
 * back a draft skill (name, description, steps) and counts. Nothing is kept until the person
 * tries the draft and saves it with skills.save. A password, card or one-time code is never in it.
 */
import { z } from 'zod';
import { SKILL_BODY_LIMIT, SKILL_DESCRIPTION_LIMIT, SKILL_NAME_PATTERN } from './skills.js';

export const recordingRequestSchemas = {
  'recording.start': z.strictObject({}),
  'recording.stop': z.strictObject({ title: z.string().max(200).optional() }),
} as const;

export interface RecordingStartResponse {
  recording: true;
}
export interface RecordingStopResponse {
  /** null when no step was kept. */
  draft: { name: string; description: string; body: string } | null;
  steps: number;
  /** Steps where a secret was typed and left out. */
  secret: number;
}

export const recordingResponseSchemas = {
  'recording.start': z.strictObject({ recording: z.literal(true) }),
  'recording.stop': z.strictObject({
    draft: z
      .strictObject({
        name: z.string().regex(SKILL_NAME_PATTERN),
        description: z.string().min(1).max(SKILL_DESCRIPTION_LIMIT),
        body: z.string().min(1).max(SKILL_BODY_LIMIT),
      })
      .nullable(),
    steps: z.int().min(0),
    secret: z.int().min(0),
  }),
} as const;

export type RecordingChannel = keyof typeof recordingRequestSchemas;
