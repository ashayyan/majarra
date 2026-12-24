/** What models can do, in the mock bridge (package 6). */
import { answer, fields, notReady, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const TOOLS = {
  tools: [
    { id: 'claude', name: 'Claude Code', state: 'installed', line: 'npm install -g @anthropic-ai/claude-code', updateLine: 'claude update', needs: 'node', page: 'https://code.claude.com/docs/en/setup' },
    { id: 'codex', name: 'Codex', state: 'missing', line: 'npm install -g @openai/codex', updateLine: null, needs: 'node', page: 'https://developers.openai.com/codex/cli' },
    { id: 'cursor', name: 'Cursor', state: 'unknown', line: null, updateLine: null, needs: null, page: 'https://cursor.com/cli' },
  ],
};
const SOURCES = [
  { n: 1, url: 'https://example.com/prices', title: 'What a small shop pays for boxes', site: 'example.com', readAt: '2026-12-24T09:00:00.000Z' },
  { n: 2, url: 'https://example.org/guide', title: 'A guide to packing', site: 'example.org', readAt: '2026-12-24T09:01:00.000Z' },
];

export const createModelMock: MockPackage = () => (channel, payload) => {
  const p = fields(payload);
  switch (channel) {
    case 'engine.abilities':
      return answer({ files: true, commands: true, pictures: 'yes', research: true, makePictures: false });
    case 'toolInstall.list':
      return answer(TOOLS);
    case 'research.status':
      return answer({ key: false });
    case 'research.sources':
      return answer({ sources: p.threadId === THREAD ? SOURCES : [] });
    case 'pictures.status':
      return answer({ providers: [{ id: 'openai', connected: true, models: ['gpt-image-1'] }, { id: 'xai', connected: false, models: [] }], chosen: null });
    case 'settings.getReadAloud':
      return answer({ voice: null, rate: 1 });
    case 'thread.send':
      return p.research !== undefined ? notReady : undefined;
    case 'toolInstall.start':
    case 'research.pasteKey':
    case 'research.removeKey':
    case 'pictures.set':
    case 'settings.setReadAloud':
      return notReady;
    default:
      return undefined;
  }
};
