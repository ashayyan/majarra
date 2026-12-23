/** Chat essentials in the mock bridge (package 5). */
import { answer, fields, notReady, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
export const SAMPLE_PLAN = {
  id: '91a20000-0000-4000-8000-000000000001',
  text: '1. Read the old site\n2. Write the home page\n3. Ask you to check it',
  status: 'draft',
  createdAt: '2026-12-24T09:00:00.000Z',
};
const PROMPTS = {
  prompts: [
    { id: '91a20000-0000-4000-8000-000000000011', name: 'Weekly report', text: 'Write this week in five lines, with what is still open.' },
    { id: '91a20000-0000-4000-8000-000000000012', name: 'Plain words', text: 'Say that again in plain words.' },
  ],
};
const CONTEXT = { engine: 'claude', usedTokens: 64_000, windowTokens: 200_000, compactedAt: null, summed: 0, compacting: false };
const FILES = [
  { ref: '91a20000-0000-4000-8000-000000000021', name: 'site/index.html' },
  { ref: '91a20000-0000-4000-8000-000000000022', name: 'notes.md' },
];

export const createChatMock: MockPackage = ({ threads }) => (channel, payload) => {
  const p = fields(payload);
  switch (channel) {
    case 'thread.search': {
      const words = String(p.query).toLowerCase();
      const hits = threads.filter((t) => t.title.toLowerCase().includes(words)).slice(0, 50);
      return answer({ hits: hits.map((t) => ({ threadId: t.id, title: t.title, messageId: null, role: null, snippet: t.title, at: t.updatedAt, archived: false })) });
    }
    case 'thread.deleteInfo':
      return answer({ running: false, helpers: 0, copy: null, facts: 0, routine: null });
    case 'thread.context':
      return answer(CONTEXT);
    case 'plan.get':
      return answer(p.threadId === THREAD ? { on: true, plan: SAMPLE_PLAN } : { on: false, plan: null });
    case 'prompt.list':
      return answer(PROMPTS);
    case 'attach.find':
      return answer({ files: FILES.filter((f) => f.name.toLowerCase().includes(String(p.query).toLowerCase())) });
    case 'thread.get':
      return p.around !== undefined ? notReady : undefined;
    case 'thread.setModel':
      return p.engine !== undefined || p.effort !== undefined ? notReady : undefined;
    case 'thread.fork':
      return p.text === undefined ? notReady : undefined;
    case 'thread.rename':
    case 'thread.pin':
    case 'thread.archive':
    case 'thread.delete':
    case 'thread.restore':
    case 'thread.export':
    case 'thread.compact':
    case 'plan.setMode':
    case 'plan.save':
    case 'plan.approve':
    case 'plan.dismiss':
    case 'side.ask':
    case 'side.stop':
    case 'side.close':
    case 'thread.queue.edit':
    case 'attach.text':
    case 'attach.chat':
    case 'attach.file':
    case 'prompt.save':
    case 'prompt.remove':
      return notReady;
    default:
      return undefined;
  }
};
