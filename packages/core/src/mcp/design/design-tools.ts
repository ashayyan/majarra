import { z } from 'zod';
import type { ServedTools } from '../../browser/browser-tools.js';
import type { McpToolHints } from '../client/mcp-client.js';
import { McpError } from '../client/mcp-errors.js';
import { DesignError, type DesignAssets, type DesignToolCaller, type SavedDesignFile } from './design-assets.js';

/**
 * P11-B7 wired into goal mode: `DesignAssets` on Majarra's own bridge, so a job step such as "use
 * the hero frame from my Figma" ends with a file the job checks itself ({"kind": "file"} under
 * `design/`), not the bot's word. The bot names a link and a file name; main reaches the design app
 * through the person's own connection (the token never leaves main) and saves only what
 * DesignAssets accepts. A tool is listed only while its app is connected.
 *
 * Each call reads the design and writes a file into the workspace, so the tools carry
 * `readOnly: false` and a "save" name: the PolicyEngine judges them as writes, by the bot's level.
 */

export type DesignApp = 'figma' | 'canva';

export const DESIGN_TOOL_PREFIX = 'design__';
const FIGMA_FRAME = `${DESIGN_TOOL_PREFIX}save_figma_frame`;
const FIGMA_VARIABLES = `${DESIGN_TOOL_PREFIX}save_figma_variables`;
const CANVA_DESIGN = `${DESIGN_TOOL_PREFIX}save_canva_design`;
const HINTS: McpToolHints = { readOnly: false, destructive: false, idempotent: true, openWorld: true };
const APP_NAME: Record<DesignApp, string> = { figma: 'Figma', canva: 'Canva' };

type Result = { readonly text: string; readonly isError: boolean };
const failed = (text: string): Result => ({ text, isError: true });

/** The vetted servers (P11-B3 catalogue): https on the vendor's own MCP host, nothing else. */
const serverHostIs =
  (host: string) =>
  (serverUrl: string): boolean => {
    try {
      const url = new URL(serverUrl);
      return url.protocol === 'https:' && url.hostname.toLowerCase() === host && url.username === '' && url.password === '';
    } catch {
      return false;
    }
  };
export const isFigmaServer = serverHostIs('mcp.figma.com');
export const isCanvaServer = serverHostIs('mcp.canva.com');

const NAME_HELP = 'The file name to save under design/: lower-case letters, digits and dashes, starting with a letter or digit.';
const name = z.string().min(1).max(60);
const figmaArgs = z.strictObject({ link: z.string().min(1).max(2_000), name });
const canvaArgs = z.strictObject({
  design: z.string().min(1).max(2_000),
  type: z.enum(['png', 'jpg', 'gif', 'pdf']),
  name,
  pages: z.array(z.number().int().min(1)).min(1).max(20).optional(),
});

const FIGMA_SCHEMA = {
  type: 'object',
  properties: {
    link: { type: 'string', maxLength: 2000, description: "A Figma link to the frame or layer, with its node-id (copy it from Figma's Share or the address bar)." },
    name: { type: 'string', maxLength: 60, description: NAME_HELP },
  },
  required: ['link', 'name'],
  additionalProperties: false,
} as const;

const CANVA_SCHEMA = {
  type: 'object',
  properties: {
    design: { type: 'string', maxLength: 2000, description: 'The Canva design id (starts with D) or its canva.com/design link.' },
    type: { enum: ['png', 'jpg', 'gif', 'pdf'] },
    name: { type: 'string', maxLength: 60, description: NAME_HELP },
    pages: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 20, description: 'Only these pages; leave out for all.' },
  },
  required: ['design', 'type', 'name'],
  additionalProperties: false,
} as const;

const proof = (path: string): string => `{"kind": "file", "path": "${path}"}`;
const PROOF_HELP = `To prove a job step with it, use evidence ${proof('design/<name>.<type>')} with the path this tool answers.`;

export interface DesignToolsOptions {
  /** Saves into the bots' workspace (the folder job evidence is checked in). */
  readonly assets: DesignAssets;
  /** The person's connected design app, as a raw caller; null while it is not connected. */
  readonly caller: (app: DesignApp) => DesignToolCaller | null;
}

export class DesignTools {
  readonly #assets: DesignAssets;
  readonly #caller: DesignToolsOptions['caller'];

  constructor(options: DesignToolsOptions) {
    this.#assets = options.assets;
    this.#caller = options.caller;
  }

  /** The tools of the design apps connected now. Never throws. */
  list(): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    const tools: { name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[] = [];
    if (this.#connected('figma')) {
      tools.push(
        {
          name: FIGMA_FRAME,
          description: `Save a picture of a Figma frame from the person's connected Figma into the workspace as design/<name>.png (read only: the design is never changed). ${PROOF_HELP}`,
          inputSchema: FIGMA_SCHEMA,
        },
        {
          name: FIGMA_VARIABLES,
          description: `Save the colours, type and spacing a Figma frame uses into the workspace as design/<name>.json, marked as data from Figma (read only). ${PROOF_HELP}`,
          inputSchema: FIGMA_SCHEMA,
        },
      );
    }
    if (this.#connected('canva')) {
      tools.push({
        name: CANVA_DESIGN,
        description: `Export a design from the person's connected Canva into the workspace as design/<name>.<type> (one file per page when there are several; read only). ${PROOF_HELP}`,
        inputSchema: CANVA_SCHEMA,
      });
    }
    return Promise.resolve(tools);
  }

  owns(toolName: string): boolean {
    return toolName === FIGMA_FRAME || toolName === FIGMA_VARIABLES || toolName === CANVA_DESIGN;
  }

  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    const match = /^mcp__majarra__(.+)$/.exec(fullName);
    return match?.[1] !== undefined && this.owns(match[1]) ? { hints: HINTS, trusted: true } : undefined;
  }

  async call(toolName: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<Result> {
    if (!this.owns(toolName)) return failed('Majarra has no such design tool.');
    const app: DesignApp = toolName === CANVA_DESIGN ? 'canva' : 'figma';
    const caller = this.#callerOf(app);
    if (caller === null) return failed(`${APP_NAME[app]} is not connected. The person can connect it on the connected apps screen.`);
    try {
      let saved: readonly SavedDesignFile[];
      if (app === 'canva') {
        const parsed = canvaArgs.safeParse(args);
        if (!parsed.success) return failed('Give design, type (png, jpg, gif or pdf) and name, and pages only as whole numbers from 1.');
        const { design, type, name: fileName, pages } = parsed.data;
        saved = await this.#assets.canvaExport(caller, design, type, fileName, { ...(pages !== undefined && { pages }), ...(signal && { signal }) });
      } else {
        const parsed = figmaArgs.safeParse(args);
        if (!parsed.success) return failed('Give link and name only.');
        const { link, name: fileName } = parsed.data;
        saved = [
          toolName === FIGMA_FRAME
            ? await this.#assets.figmaFrame(caller, link, fileName, signal)
            : await this.#assets.figmaVariables(caller, link, fileName, signal),
        ];
      }
      const lines = saved.map((f) => `- ${f.path} (${f.type.toUpperCase()}, ${f.bytes} bytes)`);
      return {
        text: [`Saved from ${APP_NAME[app]} into the workspace:`, ...lines, '', `To prove a job step with it, use evidence ${proof(saved[0]?.path ?? '')}.`].join('\n'),
        isError: false,
      };
    } catch (error) {
      if (error instanceof DesignError) return failed(`Nothing was saved (${error.code}): ${error.message}.`);
      const code = error instanceof McpError ? error.code : 'UNKNOWN';
      return failed(`${APP_NAME[app]} could not be reached (${code}). Nothing was saved.`);
    }
  }

  #connected(app: DesignApp): boolean {
    return this.#callerOf(app) !== null;
  }

  #callerOf(app: DesignApp): DesignToolCaller | null {
    try {
      return this.#caller(app);
    } catch {
      return null;
    }
  }
}

/**
 * The design tools served with the rest of the bridge: a design name goes to the design tools
 * and anything else on. A failing list elsewhere still offers the design tools.
 */
export function withDesignTools(rest: ServedTools, design: DesignTools): ServedTools {
  return {
    async list(context) {
      const own = await design.list();
      const theirs = await rest.list(context).catch((): Awaited<ReturnType<ServedTools['list']>> => []);
      return [...own, ...theirs.filter((t) => !design.owns(t.name))];
    },
    call(toolName, args, signal, context) {
      return design.owns(toolName) ? design.call(toolName, args, signal) : rest.call(toolName, args, signal, context);
    },
  };
}
