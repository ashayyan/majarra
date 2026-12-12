/**
 * P9-B1 on a real CLI, for a dev machine with a test account (P9-Q1). Skipped unless
 * MAJARRA_BENCH_ENGINE is `claude` or `codex`, so CI never runs it:
 *
 *   MAJARRA_BENCH_ENGINE=claude pnpm --filter @majarra/core bench
 *
 * Each task runs in a fresh temporary folder that holds only its seeded files, on a fresh
 * database, through the real orchestrator. Tokens come from the ledger rows the engine's own
 * stream wrote; nothing here reads the CLI's files. Approvals are denied and the tools are
 * read-only (Claude: Read, Grep, Glob), so a bench run changes nothing.
 *
 * MAJARRA_BENCH_REPEATS repeats the list (default 1). MAJARRA_BENCH_OUT names the CSV
 * (default: a file in the system temp folder). Techniques are added as variants once each one
 * is built (P9-B2 onward); today only the baseline runs.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_TECHNIQUES_OFF,
  BENCH_TASKS,
  benchCsv,
  runTokenBench,
  summarizeBench,
} from '../../src/bench/token-bench.js';
import { ClaudeAdapter } from '../../src/engines/claude/claude-adapter.js';
import { resolveCliCommand, systemResolveDeps } from '../../src/engines/claude/resolve-claude.js';
import { CodexEngine } from '../../src/engines/codex/codex-engine.js';
import type { EngineAdapter } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const ENGINE = process.env['MAJARRA_BENCH_ENGINE'];
const REPEATS = Number(process.env['MAJARRA_BENCH_REPEATS'] ?? 1);

function engineFor(name: string, cwd: string): EngineAdapter {
  const found = resolveCliCommand(name, systemResolveDeps());
  if (!found) throw new Error(`${name} CLI not found on this machine`);
  if (name === 'codex') {
    return new CodexEngine({ command: found.command, commandPrefixArgs: found.prefixArgs, cwd });
  }
  return new ClaudeAdapter({
    command: found.command,
    commandPrefixArgs: found.prefixArgs,
    mcpConfig: '{"mcpServers":{}}',
    tools: ['Read', 'Grep', 'Glob'],
    cwd,
  });
}

describe.skipIf(ENGINE !== 'claude' && ENGINE !== 'codex')('token bench on a real CLI (P9-B1)', () => {
  it('runs the fixed list and writes the CSV', async () => {
    const name = ENGINE ?? 'claude';
    const rows = await runTokenBench({
      repeats: REPEATS,
      variants: [{ name: 'baseline', techniques: ALL_TECHNIQUES_OFF }],
      setup: (task, _flags, onApproval) => {
        const workspace = mkdtempSync(join(tmpdir(), 'majarra-bench-'));
        for (const [file, text] of Object.entries(task.files ?? {})) writeFileSync(join(workspace, file), text);
        const db = openDatabase(':memory:');
        runMigrations(db);
        const threads = new ThreadStore(db);
        const engine = engineFor(name, workspace);
        const orchestrator = new Orchestrator({
          db,
          threads,
          engine,
          workspaceDirs: [workspace],
          onEvent: ({ event }) => {
            if (event.type === 'approval_request') onApproval(event.approvalId);
          },
        });
        return Promise.resolve({
          db,
          threads,
          orchestrator,
          engine,
          close: async () => {
            await engine.closeAll?.();
            db.close();
            rmSync(workspace, { recursive: true, force: true });
          },
        });
      },
    });

    const out = process.env['MAJARRA_BENCH_OUT'] ?? join(tmpdir(), `majarra-token-bench-${name}-${Date.now()}.csv`);
    writeFileSync(out, benchCsv(rows));
    // The printed lines are the bench's output (P9-Q1 baseline doc).
    // eslint-disable-next-line no-console
    console.log([`token bench (${name}), ${rows.length} runs, CSV: ${out}`, JSON.stringify(summarizeBench(rows), null, 2)].join('\n'));
    expect(rows).toHaveLength(BENCH_TASKS.length * Math.max(1, REPEATS));
  }, 1_800_000);
});
