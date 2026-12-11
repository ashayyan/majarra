/** P2-B4 fixture: an exchange full of exact ids, paths and error lines. */
/** Every exact thing a later turn might need, spread over a realistic exchange. */
export const FIXTURE_IDS = [
  '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f',
  '360bc9f',
  'a44af4c3b03ec6083',
  'run_01HZX9K2',
  'session_013wdWZYZtbhLKujZ8G5Vxnb',
  'P2-B4',
  'ENGINE_CRASHED',
  'ENOENT',
  '#412',
  'claude-opus-5-5',
  'https://github.com/example/majarra/pull/412',
];
export const FIXTURE_PATHS = [
  'packages/core/src/orchestrator/orchestrator.ts',
  '/home/user/majarra/apps/desktop/main/src/main.ts',
  '~/.config/majarra/settings.json',
  './scripts/build.sh',
  'C:\\Users\\Rana\\AppData\\Roaming\\Majarra\\majarra.db',
  'schema-v8.ts',
];
export const FIXTURE_ERRORS = [
  "Error: ENOENT: no such file or directory, open '/home/user/majarra/apps/desktop/main/src/main.ts'",
  'TypeError: Cannot read properties of undefined (reading \'threadId\')',
  'FAIL  packages/core/test/context/context-index.test.ts > keeps every id',
  'npm ERR! code ELIFECYCLE',
  'خطأ: تعذر فتح قاعدة البيانات',
];

export const FIXTURE_MESSAGES: { role: 'user' | 'assistant'; text: string }[] = [
  { role: 'user', text: `Please look at packages/core/src/orchestrator/orchestrator.ts, task P2-B4, PR #412.` },
  {
    role: 'assistant',
    text:
      'I read it. The run run_01HZX9K2 ended with ENGINE_CRASHED. Log:\n' +
      `${FIXTURE_ERRORS[0]}\n` +
      `    at Object.openSync (node:fs:573:18)\n` +
      `${FIXTURE_ERRORS[1]}\n` +
      'Thread 3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f, commit 360bc9f, worktree a44af4c3b03ec6083.',
  },
  {
    role: 'user',
    text:
      'Tests:\n' +
      `${FIXTURE_ERRORS[2]}\n` +
      `${FIXTURE_ERRORS[3]}\n` +
      'Settings in ~/.config/majarra/settings.json and ./scripts/build.sh; on Windows the DB is ' +
      'C:\\Users\\Rana\\AppData\\Roaming\\Majarra\\majarra.db. Session session_013wdWZYZtbhLKujZ8G5Vxnb.',
  },
  {
    role: 'assistant',
    text:
      `Use model claude-opus-5-5. See https://github.com/example/majarra/pull/412 and add schema-v8.ts.\n` +
      `${FIXTURE_ERRORS[4]}`,
  },
];
