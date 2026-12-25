import {
  CommandRunner,
  createWorkspaceTools,
  FileTools,
  launcherFor,
  runsPrograms,
  SeenFiles,
  type ServedTools,
  type WorkspaceScope,
  type WorkspaceTools,
  type WorkspaceToolsDeps,
} from '@majarra/core';
import type { Machine } from '@majarra/shared';

/**
 * Files and commands for the models on an API key, wherever the chat works. On this PC both. In WSL
 * the files are this PC's own, so the file tools stay here and only the commands go through it. On a
 * server or in a container only the commands: a file tool would change this PC's files instead.
 */

/** This part's entry in a chat's list of apps, which a chat can turn off like any other. */
export const WORKSPACE_TOOL_ID = 'workspace';

/** The chat behind an engine's thread: a room's member has one of its own, named after both. */
export const chatOfThread = (threadId: string): string => threadId.slice(0, 36);

/** The tools as a chat's own: a room's member uses them for the room's chat. */
export function forItsChat(tools: ServedTools): ServedTools {
  const own = <C extends { readonly threadId?: string }>(context: C | undefined): C | undefined =>
    context?.threadId === undefined ? context : { ...context, threadId: chatOfThread(context.threadId) };
  return {
    list: (context) => tools.list(own(context)),
    call: (name, args, signal, context) => tools.call(name, args, signal, own(context)),
  };
}

export interface ChatWorkspaceDeps {
  /** `search-worker.cjs`, next to main in the app. */
  readonly workerFile: string | URL;
  readonly workDir: string;
  /** The chat's folder on this PC: its git copy when it has one. */
  readonly folderOf: (threadId: string) => string;
  readonly machineOf: (threadId: string) => Machine | null;
  /** False for a chat that was deleted, and for a thread that is no chat. */
  readonly isChat: (threadId: string) => boolean;
  /** Whether the person turned these tools off for the chat. */
  readonly off: (threadId: string) => boolean;
  readonly keepOutput: NonNullable<WorkspaceToolsDeps['keepOutput']>;
}

export interface ChatWorkspace {
  readonly tools: WorkspaceTools;
  /** What a model with these tools can do in a chat. */
  can(threadId: string): { readonly files: boolean; readonly commands: boolean };
  /** Ends every command that is running. */
  stopAll(): void;
}

export function createChatWorkspace(deps: ChatWorkspaceDeps): ChatWorkspace {
  const runner = new CommandRunner({
    cwdFor: (threadId) => deps.folderOf(chatOfThread(threadId)),
    machineFor: (threadId) => {
      const machine = deps.machineOf(chatOfThread(threadId));
      return machine && launcherFor(machine);
    },
  });
  const scopeOf = (threadId: string): WorkspaceScope | null => {
    const chat = chatOfThread(threadId);
    if (!deps.isChat(chat) || deps.off(chat)) return null;
    const machine = deps.machineOf(chat);
    return { folder: deps.folderOf(chat), files: machine === null || machine.kind === 'wsl', commands: runsPrograms(machine) };
  };
  return {
    tools: createWorkspaceTools({
      scopeOf,
      files: new FileTools({ workerFile: deps.workerFile, seen: new SeenFiles() }),
      commands: runner,
      workDir: deps.workDir,
      keepOutput: (threadId, tool, text) => deps.keepOutput(chatOfThread(threadId), tool, text),
    }),
    can(threadId) {
      const { files, commands } = scopeOf(threadId) ?? { files: false, commands: false };
      return { files, commands };
    },
    stopAll: () => runner.stopAll(),
  };
}
