import { looksLikeError } from '../mcp/tool-output-store.js';

/** What a shell command printed, as Claude Code's Bash tool hands it back. */
export interface CommandOutput {
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
}

export interface TrimmedOutput {
  readonly stdout: string;
  readonly stderr: string;
  /** False: both streams are exactly what was given. */
  readonly trimmed: boolean;
  readonly savedChars: number;
}

/** Output shorter than this is left alone: trimming it would save next to nothing. */
const SMALL_CHARS = 2_000;
/** A trim that saves less than this share is not worth changing what the model reads. */
const MIN_SAVING = 0.1;
/** A stream over CAP lines keeps its first HEAD and last TAIL lines, plus every line worth keeping. */
const CAP = 200;
const HEAD = 40;
const TAIL = 60;
/** Identical lines in a row: more than this many become one line and a count. */
const REPEAT_MIN = 3;

// eslint-disable-next-line no-control-regex -- the point is to remove terminal escape codes
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\\-_])/g;

/** Besides errors: lines a person reading a failure would want, which looksLikeError does not catch. */
const ALSO_KEEP = /warn|assert|expected|received|exit(?:ed)? (?:with )?(?:code|status)|exit code|undefined reference|unresolved external|multiple definition|ld returned|\bFAIL|[✗×✘]/i;

/** Each command a shell line runs, without leading `VAR=value` settings. */
const commandsOf = (command: string): string[] =>
  command.split(/&&|[|][|]|[;|\n]/).map((part) => part.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, ''));
/** A command starts with the tool itself, by name or path, or reaches it through `pnpm exec`, `npx`, `python -m` or `uv`. */
const VIA = String.raw`^(?:(?:pnpm|npm|yarn|bun)\s+(?:exec|run|x|dlx)\s+|npx\s+|bunx\s+|python3?\s+-m\s+|py\s+-m\s+|uv\s+(?:run\s+)?)?(?:\S*[/\\])?`;
const TEST_RUNNER = new RegExp(
  VIA + String.raw`(?:vitest|jest|mocha|pytest|unittest|cargo\s+test|go\s+test|dotnet\s+test|playwright\s+test|(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test)\b`,
  'i',
);
/** A line that reports one passing test. */
const PASSING_TEST = /^\s*(?:[✓√✔]|PASS\b|ok\s)|\.\.\.\s*ok\s*$|\bPASSED\b/;

const INSTALL = new RegExp(
  VIA + String.raw`(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci|update|up)|pip3?\s+install|cargo\s+(?:install|build|fetch|update))\b`,
  'i',
);
/** Whether one of the commands on the line is `rx`'s tool, not just a line that names it (`grep PASSED pytest.log`). */
const runs = (rx: RegExp, command: string): boolean => commandsOf(command).some((c) => rx.test(c));
/** Progress and download chatter from package managers. */
const INSTALL_NOISE =
  /^\s*(?:Progress:|Downloading|Downloaded|Fetching|Fetched|Resolving|Resolved|Collecting|Using cached|Requirement already satisfied|Compiling|Checking|Locking|Updating(?: crates| index)|Unpacking|Preparing metadata|Building wheel|npm (?:http|sill|verb|timing)\b|[|/-]\s*$|\[[#=>.\s-]+\]|[+\-=#.]{8,}\s*$)/;

export const keepLine = (line: string): boolean => looksLikeError(line) || ALSO_KEEP.test(line);

/** Escape codes out, and for each line what a carriage return left showing, plus any error it covered. */
function cleanLines(text: string): string[] {
  return text
    .replace(ANSI, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .flatMap((line) => {
      const parts = line.split('\r').filter((part) => part.length > 0);
      if (parts.length === 0) return [''];
      // A warning or error a progress update wrote over still counts.
      return [...parts.slice(0, -1).filter(keepLine), parts[parts.length - 1] ?? ''];
    });
}

function trimStream(text: string, command: string): string {
  if (text.length === 0) return text;
  const tests = runs(TEST_RUNNER, command);
  const install = runs(INSTALL, command);
  let dropped = 0;
  const kept: string[] = [];
  for (const line of cleanLines(text)) {
    if (!keepLine(line) && ((tests && PASSING_TEST.test(line)) || (install && INSTALL_NOISE.test(line)))) {
      dropped++;
      continue;
    }
    kept.push(line);
  }

  const collapsed: string[] = [];
  for (let i = 0; i < kept.length; ) {
    const line = kept[i] ?? '';
    let j = i + 1;
    while (j < kept.length && kept[j] === line) j++;
    const run = j - i;
    if (run >= REPEAT_MIN && line.trim() !== '' && !keepLine(line)) {
      collapsed.push(line, `[the line above repeated ${String(run - 1)} more times]`);
    } else {
      for (let k = i; k < j; k++) collapsed.push(line);
    }
    i = j;
  }

  let out = collapsed;
  if (collapsed.length > CAP) {
    out = [];
    let gap = 0;
    collapsed.forEach((line, i) => {
      if (i < HEAD || i >= collapsed.length - TAIL || keepLine(line)) {
        if (gap > 0) out.push(`[Majarra trimmed ${String(gap)} lines here; error lines kept]`);
        gap = 0;
        out.push(line);
      } else {
        gap++;
      }
    });
  }
  if (dropped > 0) out.push(`[Majarra left out ${String(dropped)} lines of passing tests or progress; error lines kept]`);
  return out.join('\n');
}

/**
 * P9-B3: shortens a shell command's output before the model reads it, on rtk's idea (passing
 * tests, progress bars, repeats and the long middle of a log go; errors stay) but with our own
 * rules. Every error-looking line and every exit-code line is kept as it was printed. Small
 * output, a trim that saves under 10 % and any failure in here give back the input unchanged.
 */
export function trimCommandOutput(output: CommandOutput): TrimmedOutput {
  const unchanged: TrimmedOutput = { stdout: output.stdout, stderr: output.stderr, trimmed: false, savedChars: 0 };
  const before = output.stdout.length + output.stderr.length;
  if (before < SMALL_CHARS) return unchanged;
  try {
    const stdout = trimStream(output.stdout, output.command);
    const stderr = trimStream(output.stderr, output.command);
    const saved = before - stdout.length - stderr.length;
    if (saved < before * MIN_SAVING) return unchanged;
    return { stdout, stderr, trimmed: true, savedChars: saved };
  } catch {
    return unchanged;
  }
}
