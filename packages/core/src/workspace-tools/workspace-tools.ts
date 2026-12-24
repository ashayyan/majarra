import { z } from 'zod';
import { riskFor, type PolicyRisk } from '../policy/approval-policy.js';
import { COMMAND_INPUT, COMMAND_TIMEOUT_MS, commandText, type CommandRunner } from './command-runner.js';
import { isQuietRead, WORKSPACE_INPUTS, type FileTools, type WorkspaceFileTool, type WorkspaceResult } from './file-tools.js';
import { createChatGuard, isOtherChats, type PathProblem } from './path-guard.js';

/**
 * The files and commands an engine without tools of its own offers its model. A call is prepared
 * first: its input is checked and its path followed to the real place, so the policy, the card and
 * the tool all judge and use the same one. Whether it may run is the policy's question; no rule
 * about risk is written here.
 */

/** Where a chat's tools work, and which of the two kinds it has. */
export interface WorkspaceScope {
  /** The chat's folder on this PC: its git copy when it has one. */
  readonly folder: string;
  /** False when the chat works on a machine whose files this PC cannot open. */
  readonly files: boolean;
  readonly commands: boolean;
}

export interface PreparedCall {
  /** As the policy and the card see it: every path absolute and followed to its real place. */
  readonly input: Readonly<Record<string, unknown>>;
  readonly risk: PolicyRisk;
  readonly summary: string;
  /** A read inside the folder with no floor: it runs without asking, unless the bot asks for every step. */
  readonly quiet: boolean;
  /** It changes files when it works, so what was looked at before may read differently now. */
  readonly changes: boolean;
  run(signal: AbortSignal, more?: { readonly seesPictures?: boolean; readonly onOutput?: (text: string) => void }): Promise<WorkspaceResult>;
}

export interface WorkspaceTools {
  list(threadId: string): readonly { readonly name: string; readonly description: string; readonly inputSchema: Readonly<Record<string, unknown>> }[];
  prepare(threadId: string, name: string, args: unknown): Promise<PreparedCall | { readonly problem: string }>;
}

export interface WorkspaceToolsDeps {
  /** Null for a thread that is no chat (a background job, a side question) and for a chat that has these tools turned off. */
  readonly scopeOf: (threadId: string) => WorkspaceScope | null;
  readonly files: FileTools;
  readonly commands: CommandRunner;
  /** The bots' workspace: the folder of every chat without a copy of its own, with the copies of the others in it. */
  readonly workDir: string;
  /** Token savings: keeps a long output for the chat and gives its summary, or null to show it as it is. Absent: off. */
  readonly keepOutput?: (threadId: string, tool: string, text: string) => string | null;
}

/** The tools that only look: all a turn with `access: 'read'` is offered. */
export const WORKSPACE_READS: ReadonlySet<string> = new Set<WorkspaceFileTool>(['Read', 'Glob', 'Grep']);

const HERE = "A path starts at this chat's folder unless it is a whole one.";
const FILE_TOOLS: Readonly<Record<WorkspaceFileTool, string>> = {
  Read: `Read a file. Lines come back with their numbers. Give offset and limit to read a part of a long one. ${HERE}`,
  Write: `Write a whole file, new or over an old one. Read a file that exists before you write over it. ${HERE}`,
  Edit: `Change a part of a file: old_string is swapped for new_string and must be in the file exactly once, unless replace_all is set. Read the file first. ${HERE}`,
  Glob: `Find files by name, the newest first, such as **/*.ts. ${HERE}`,
  Grep: `Find lines in files by a regular expression. Use glob to look only in some files, such as *.ts. ${HERE}`,
};
const COMMAND_TOOLS = {
  Bash: "Run a command with bash in this chat's folder. Each call is a new shell: a cd or a variable does not last to the next one. It cannot answer questions, and what it starts ends with it.",
  PowerShell: "Run a command with Windows PowerShell in this chat's folder. Each call is a new shell: a cd or a variable does not last to the next one. It cannot answer questions.",
} as const;

const PATH_PROBLEMS: Readonly<Record<PathProblem, string>> = {
  bad_name: 'that is not a name these tools open. Use an ordinary path.',
  network_path: 'folders on the network cannot be opened from here.',
  unreadable: 'the path cannot be followed: a link on the way leads nowhere, or this PC does not allow it.',
};

const schemaOf = (input: z.ZodType): Readonly<Record<string, unknown>> => z.toJSONSchema(input, { io: 'input' });

function wrongInput(name: string, error: z.ZodError): { readonly problem: string } {
  const why = error.issues.slice(0, 3).map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message));
  return { problem: `${name} was not given what it takes. ${why.join('. ')}.` };
}

export function createWorkspaceTools(deps: WorkspaceToolsDeps): WorkspaceTools {
  async function prepareFile(tool: WorkspaceFileTool, threadId: string, folder: string, args: unknown): Promise<PreparedCall | { readonly problem: string }> {
    const parsed = WORKSPACE_INPUTS[tool].safeParse(args);
    if (!parsed.success) return wrongInput(tool, parsed.error);
    const given = parsed.data;
    const guard = createChatGuard(folder, deps.workDir);
    const found = await guard.place('file_path' in given ? given.file_path : (given.path ?? '.'));
    if (!found.ok) return { problem: `${tool} did nothing: ${PATH_PROBLEMS[found.problem]}` };
    const place = found.path;
    if (await isOtherChats(place, deps.workDir)) return { problem: `${tool} did nothing: that place belongs to another chat.` };
    const input = { ...given, ['file_path' in given ? 'file_path' : 'path']: place.real };
    return {
      input,
      risk: riskFor({ tool, engineRisk: 'low', input }, [folder]),
      summary: 'pattern' in given ? `${given.pattern} in ${place.real}` : place.real,
      quiet: isQuietRead(tool, place, [folder]),
      changes: !WORKSPACE_READS.has(tool),
      run: (signal, more) => deps.files.run(tool, given, place, { threadId, guard, shared: folder === deps.workDir, signal, seesPictures: more?.seesPictures === true }),
    };
  }

  function prepareCommand(tool: 'Bash' | 'PowerShell', threadId: string, folder: string, args: unknown): PreparedCall | { readonly problem: string } {
    const parsed = COMMAND_INPUT.safeParse(args);
    if (!parsed.success) return wrongInput(tool, parsed.error);
    const input = parsed.data;
    const { command, timeout_ms: timeoutMs = COMMAND_TIMEOUT_MS } = input;
    return {
      input,
      risk: riskFor({ tool, engineRisk: 'high', input }, [folder]),
      summary: command,
      quiet: false,
      changes: false,
      run: async (signal, more) => {
        const result = await deps.commands.run(threadId, command, timeoutMs, signal, more?.onOutput);
        const { keepOutput } = deps;
        return commandText({ command, timeoutMs }, result, keepOutput && ((text) => keepOutput(threadId, tool, text)));
      },
    };
  }

  return {
    list(threadId) {
      const scope = deps.scopeOf(threadId);
      if (scope === null) return [];
      const shell = deps.commands.toolFor(threadId);
      return [
        ...(scope.files ? (Object.keys(FILE_TOOLS) as WorkspaceFileTool[]).map((name) => ({ name, description: FILE_TOOLS[name], inputSchema: schemaOf(WORKSPACE_INPUTS[name]) })) : []),
        ...(scope.commands ? [{ name: shell, description: COMMAND_TOOLS[shell], inputSchema: schemaOf(COMMAND_INPUT) }] : []),
      ];
    },
    async prepare(threadId, name, args) {
      const scope = deps.scopeOf(threadId);
      if (scope?.files === true && Object.hasOwn(WORKSPACE_INPUTS, name)) return prepareFile(name as WorkspaceFileTool, threadId, scope.folder, args);
      const shell = deps.commands.toolFor(threadId);
      if (scope?.commands === true && name === shell) return prepareCommand(shell, threadId, scope.folder, args);
      return { problem: `there is no tool named ${name} in this chat.` };
    },
  };
}
