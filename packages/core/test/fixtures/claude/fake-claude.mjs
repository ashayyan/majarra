#!/usr/bin/env node
/**
 * Stand-in for the `claude` CLI in detect tests. Behaviour comes from env:
 * FAKE_CLAUDE_AUTH = in | out | unknown (default in). `unknown` acts like a CLI
 * without the `auth status` command. Output shapes copied from Claude Code 2.1.337.
 */
import process from 'node:process';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write('2.1.337 (Claude Code)\n');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  const mode = process.env.FAKE_CLAUDE_AUTH ?? 'in';
  if (mode === 'unknown') {
    process.stderr.write("error: unknown command 'auth'\n");
    process.exit(1);
  }
  const loggedIn = mode === 'in';
  const body = {
    loggedIn,
    authMethod: loggedIn ? 'claude.ai' : 'none',
    email: loggedIn ? 'huda@example.com' : undefined,
    configDirectory: '/home/huda/.claude',
  };
  process.stdout.write(`${JSON.stringify(body, null, 2)}\n`);
  process.exit(loggedIn ? 0 : 1);
}
process.stderr.write('fake-claude: unexpected arguments\n');
process.exit(2);
