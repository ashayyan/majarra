import { z } from 'zod';

/**
 * P12-H4: a pipeline of bots in order (pull, draft, review). The person names it, writes the goal
 * and picks 2 to 5 bots; each works in a chat of its own and hands its answer to the next. The
 * last bot reviews and may send the work back. Main answers with each step's chat, in order.
 */

export const PIPELINE_STEPS_MIN = 2;
export const PIPELINE_STEPS_MAX = 5;
export const PIPELINE_TITLE_MAX = 80;
export const PIPELINE_GOAL_MAX = 4_000;

export const pipelineRequestSchemas = {
  'pipeline.start': z.strictObject({
    // A name names chats: one line, no control characters.
    title: z.string().trim().min(1).max(PIPELINE_TITLE_MAX).regex(/^\P{Cc}*$/u),
    goal: z.string().trim().min(1).max(PIPELINE_GOAL_MAX),
    botIds: z.array(z.uuid()).min(PIPELINE_STEPS_MIN).max(PIPELINE_STEPS_MAX),
  }),
} as const;

export const pipelineResponseSchemas = {
  'pipeline.start': z.strictObject({ threadIds: z.array(z.uuid()).min(PIPELINE_STEPS_MIN).max(PIPELINE_STEPS_MAX) }),
} as const;

export type PipelineStartRequest = z.input<(typeof pipelineRequestSchemas)['pipeline.start']>;
export type PipelineStartResponse = z.output<(typeof pipelineResponseSchemas)['pipeline.start']>;
