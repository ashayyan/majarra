/**
 * Majarra's own tools whose input is the person's content and not a path or a command. The policy
 * and God mode judge them by their full name: Majarra's bridge offers no connected app's tool under
 * a name that one of its own tools has.
 */

const DATA_TOOLS: ReadonlySet<string> = new Set(['mcp__majarra__boards__look', 'mcp__majarra__boards__draw']);

/**
 * A tool that only reads or changes a board: it reaches nobody and can be undone, so its labels,
 * cells and notes are not held against the floors.
 */
export const ownDataTool = (tool: string): boolean => DATA_TOOLS.has(tool);

const WRITERS: ReadonlySet<string> = new Set(['mcp__majarra__documents__write', 'mcp__majarra__sheets__write', 'mcp__majarra__sheets__edit']);
const WRITTEN: ReadonlySet<string> = new Set(['title', 'header', 'rows', 'cells', 'ops', 'blocks', 'slides']);

/** The fields of our own writers that hold what goes into the file. Null: this tool is not one of them. */
export const writtenCells = (tool: string): ReadonlySet<string> | null => (WRITERS.has(tool) ? WRITTEN : null);
