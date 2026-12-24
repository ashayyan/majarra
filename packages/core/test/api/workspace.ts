import path from 'node:path';
import { createWorkspaceTools, CommandRunner, FileTools, SeenFiles, type WorkspaceScope, type WorkspaceTools } from '../../src/index.js';

/** Real workspace tools on one folder, for the engine tests. A thread id that starts with `job-` is no chat. */
export function workspaceOn(folder: string, scope: Partial<WorkspaceScope> = {}, workDir = path.dirname(folder)): { tools: WorkspaceTools; commands: CommandRunner } {
  const commands = new CommandRunner({ cwdFor: () => folder, machineFor: () => null });
  const files = new FileTools({ workerFile: new URL('../../src/workspace-tools/search-worker.ts', import.meta.url), seen: new SeenFiles() });
  const tools = createWorkspaceTools({
    scopeOf: (threadId) => (threadId.startsWith('job-') ? null : { folder, files: true, commands: true, ...scope }),
    files,
    commands,
    workDir,
  });
  return { tools, commands };
}
