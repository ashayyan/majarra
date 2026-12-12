import { describe, expect, it } from 'vitest';
import { PIPELINE_STEPS_MAX, pipelineRequestSchemas } from '../src/pipeline.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;

describe('pipeline.start', () => {
  const schema = pipelineRequestSchemas['pipeline.start'];
  it('takes a name, a goal and 2 to 5 bots', () => {
    expect(schema.parse({ title: ' Weekly post ', goal: 'Write it.', botIds: [id(1), id(2)] }).title).toBe('Weekly post');
    expect(schema.safeParse({ title: 't', goal: 'g', botIds: [id(1)] }).success).toBe(false);
    expect(schema.safeParse({ title: 't', goal: 'g', botIds: Array.from({ length: PIPELINE_STEPS_MAX + 1 }, (_, i) => id(i)) }).success).toBe(false);
    expect(schema.safeParse({ title: ' ', goal: 'g', botIds: [id(1), id(2)] }).success).toBe(false);
    expect(schema.safeParse({ title: 'a\nb', goal: 'g', botIds: [id(1), id(2)] }).success).toBe(false);
    expect(schema.safeParse({ title: 't', goal: 'g', botIds: [id(1), 'x'] }).success).toBe(false);
    expect(schema.safeParse({ title: 't', goal: 'g', botIds: [id(1), id(2)], extra: 1 }).success).toBe(false);
  });
});
