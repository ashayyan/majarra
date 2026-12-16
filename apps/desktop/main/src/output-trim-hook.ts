import { trimCommandOutput } from '@majarra/core';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * P9-B3: Claude Code's PostToolUse hook answer for one Bash result. With the switch on, a
 * finished command's stdout and stderr are trimmed (trimCommandOutput) and every other field of
 * the result is kept. Anything else (switch off, another tool, a failed call, which arrives as a
 * string, an interrupted command or an image) gets `{}`, so the model reads the output as it was.
 * Output text is never logged.
 */
export function outputTrimHook(input: unknown, on: boolean): Record<string, unknown> {
  if (!on || !isObject(input) || input['tool_name'] !== 'Bash') return {};
  const response = input['tool_response'];
  if (!isObject(response) || response['interrupted'] === true || response['isImage'] === true) return {};
  const { stdout, stderr } = response;
  if (typeof stdout !== 'string' || typeof stderr !== 'string') return {};
  const toolInput = input['tool_input'];
  const command = isObject(toolInput) && typeof toolInput['command'] === 'string' ? toolInput['command'] : '';
  const out = trimCommandOutput({ command, stdout, stderr });
  if (!out.trimmed) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedToolOutput: { ...response, stdout: out.stdout, stderr: out.stderr },
    },
  };
}
