import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { imageFormatOf, sizeWords } from '../attachments/attachment-store.js';
import type { ServedTools } from '../browser/browser-tools.js';
import { providerPreset } from '../engines/api/providers.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import type { BridgeCallContext, BridgeToolResult } from '../mcp/mcp-bridge.js';
import { createChatGuard } from '../workspace-tools/path-guard.js';
import { putFile } from '../workspace-tools/put-file.js';
import { PICTURE_SHAPES, type PictureApi, type PictureChoice, type PictureProblem, type PictureRequest } from './picture-api.js';
import type { PictureSpend } from './picture-spend.js';

/**
 * Making and changing pictures on the MCP bridge, for every engine, with the person's own key.
 * It asks as a write, because it costs money. A picture is saved in the chat's folder under a name
 * no file has yet; an edit saves beside the picture it changed, which stays as it was.
 */

export const PICTURE_TOOL_PREFIX = 'pictures__';
const GENERATE = `${PICTURE_TOOL_PREFIX}generate`;
const EDIT = `${PICTURE_TOOL_PREFIX}edit`;
const HINTS: McpToolHints = { readOnly: false, destructive: false, idempotent: false, openWorld: true };

const PROMPT_MAX = 4_000;
const NAME_MAX = 80;
const SOURCE_BYTES_MAX = 20 * 1024 * 1024;
/** Bytes of a picture an engine takes back: under 5 MB as base64. */
const SHOWN_BYTES_MAX = 3_500_000;
const NAMES_TRIED = 1_000;
const ENDINGS = { PNG: 'png', JPEG: 'jpg', GIF: 'gif', WebP: 'webp' } as const;
/** What both vendors take as a picture to change. */
const SOURCES = { PNG: 'image/png', JPEG: 'image/jpeg', WebP: 'image/webp' } as const;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?:\.|$)/i;

const prompt = z.string().trim().min(1).max(PROMPT_MAX);
const name = z.string().min(1).max(NAME_MAX);
const generateInput = z.strictObject({ prompt, name: name.optional(), shape: z.enum(PICTURE_SHAPES).optional() });
const editInput = z.strictObject({ prompt, file_path: z.string().min(1).max(4_096), name: name.optional() });

const failed = (text: string): BridgeToolResult => ({ text, isError: true });
const CANCELLED = 'The call was cancelled.';
const HERE_ONLY = 'Pictures are made in a chat that works in a folder on this PC.';

/** A file name without a folder or an ending, or null when it is not a plain name. */
function plainName(asked: string): string | null {
  const base = asked.replace(/\.(?:png|jpe?g|webp|gif)$/i, '');
  // eslint-disable-next-line no-control-regex -- such a name is refused
  return base.trim() === '' || /[\\/:<>"|?*\u0000-\u001f\u007f]/.test(base) || /^[. ]|[. ]$/.test(base) || DEVICE_NAME.test(base) ? null : base;
}

const nameFrom = (words: string): string => plainName((words.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 6).join(' ').slice(0, 60).trim()) ?? 'picture';

function sayProblem(problem: PictureProblem, choice: PictureChoice): string {
  const vendor = providerPreset(choice.provider)?.label ?? choice.provider;
  return {
    key: `${vendor} refused the key, or the key may not make pictures. The person can look at it in Settings.`,
    model: `${vendor} does not have the model ${choice.model} for this key. The person can pick another in Settings, under Making pictures.`,
    limit: `The key has reached its limit at ${vendor}. Wait a little, or tell the person to look at their ${vendor} account.`,
    rules: `${vendor} did not give the picture, because it is against its rules. Try other words.`,
    slow: `${vendor} took too long. It may still count the picture on the person's bill, so ask them before you try again.`,
    offline: `${vendor} could not be reached. Check that this PC is online, then try again.`,
    bad_answer: `${vendor} did not answer the way it should. Try again a little later.`,
    cancelled: CANCELLED,
  }[problem];
}

export interface PictureToolsOptions {
  readonly api: PictureApi;
  /** The provider and model the person picked, with their key; null when off or without a key. */
  readonly choice: () => Promise<PictureChoice | null>;
  /** The chat's folder on this PC; null for a chat on another machine or without one. */
  readonly folderFor: (threadId: string) => string | null;
  /** The bots' workspace: the folder of every chat without a copy of its own, with the copies of the others in it. */
  readonly workDir: string;
  readonly spend: PictureSpend;
  /** A picture was saved, so the library can list it. */
  readonly onSaved?: (picture: { readonly threadId: string; readonly file: string }) => void;
}

export class PictureTools {
  readonly #o: PictureToolsOptions;

  constructor(options: PictureToolsOptions) {
    this.#o = options;
  }

  async list(context?: BridgeCallContext): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    const threadId = context?.threadId;
    if (threadId === undefined || this.#o.folderFor(threadId) === null || (await this.#choice()) === null) return [];
    const words = { type: 'string', minLength: 1, maxLength: PROMPT_MAX };
    const called = { type: 'string', minLength: 1, maxLength: NAME_MAX, description: 'A file name without a folder. Left out, it is taken from the words.' };
    return [
      {
        name: GENERATE,
        description: "Make a picture from words and save it in this chat's folder. It costs the person money for each picture, so make one at a time.",
        inputSchema: { type: 'object', properties: { prompt: words, name: called, shape: { enum: PICTURE_SHAPES } }, required: ['prompt'], additionalProperties: false },
      },
      {
        name: EDIT,
        description: "Change a PNG, JPEG or WebP picture in this chat's folder as the words say, and save the result as a new file beside it. It costs the person money for each picture.",
        inputSchema: { type: 'object', properties: { prompt: words, file_path: { type: 'string', minLength: 1, maxLength: 4_096 }, name: called }, required: ['prompt', 'file_path'], additionalProperties: false },
      },
    ];
  }

  owns(tool: string): boolean {
    return tool === GENERATE || tool === EDIT;
  }

  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    return fullName === `mcp__majarra__${GENERATE}` || fullName === `mcp__majarra__${EDIT}` ? { hints: HINTS, trusted: true } : undefined;
  }

  #choice(): Promise<PictureChoice | null> {
    return this.#o.choice().catch(() => null);
  }

  async call(tool: string, args: Readonly<Record<string, unknown>>, signal: AbortSignal, context?: BridgeCallContext): Promise<BridgeToolResult> {
    if (!this.owns(tool)) return failed('Majarra has no such picture tool.');
    if (signal.aborted) return failed(CANCELLED);
    const threadId = context?.threadId;
    const folder = threadId === undefined ? null : this.#o.folderFor(threadId);
    if (threadId === undefined || folder === null) return failed(HERE_ONLY);

    const input = tool === EDIT ? editInput.safeParse(args) : generateInput.safeParse(args);
    if (!input.success) return failed(`No picture was made: give a prompt of 1 to ${PROMPT_MAX.toLocaleString('en-US')} characters${tool === EDIT ? ', a file_path' : ''} and, if you like, a name of up to ${String(NAME_MAX)} characters${tool === EDIT ? '' : ' and a shape (square, wide or tall)'}.`);
    const asked = input.data;
    const named = asked.name === undefined ? undefined : plainName(asked.name);
    if (named === null) return failed('No picture was made: the name must be a plain file name, without a folder or any of \\ / : * ? " < > |.');

    const choice = await this.#choice();
    if (choice === null) return failed('No picture was made: the person has not turned this on. They can pick OpenAI or xAI in Settings, under Making pictures.');
    if (this.#o.spend.capReached(threadId)) return failed('No picture was made: the daily cap is reached. The person can raise it, or it starts again tomorrow.');

    const source = 'file_path' in asked ? await this.#source(folder, asked.file_path) : null;
    if (source !== null && 'problem' in source) return failed(`No picture was made: ${source.problem}`);
    const request: PictureRequest = {
      ...choice,
      prompt: asked.prompt,
      ...('shape' in asked && asked.shape !== undefined && { shape: asked.shape }),
      ...(source && { from: source }),
    };
    const made = await this.#o.api.make(request, signal);
    if ('problem' in made) return failed(sayProblem(made.problem, choice));
    if ('refused' in made) {
      const said = made.refused.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 300);
      return failed(`${providerPreset(choice.provider)?.label ?? choice.provider} refused it: "${said}"`);
    }
    this.#o.spend.record(threadId, choice.provider, choice.model, made);
    const cost = made.costUsd === null ? 'Its cost is not known.' : `It cost about $${made.costUsd.toFixed(made.costUsd < 0.01 ? 4 : 2)}.`;

    const format = imageFormatOf(made.bytes);
    if (format === null) return failed(`Nothing was saved: what came back is not a picture. ${cost}`);
    const dir = source === null ? folder : path.dirname(source.file);
    const file = await this.#save(folder, dir, named ?? (source === null ? nameFrom(asked.prompt) : path.parse(source.file).name), ENDINGS[format], made.bytes);
    if (file === null) return failed(`The picture was made but could not be saved in the folder. ${cost}`);
    this.#o.onSaved?.({ threadId, file: file.real });
    return {
      text: `Saved the picture as ${file.shown} (${sizeWords(made.bytes.length)}). ${cost}`,
      isError: false,
      ...(format === 'PNG' && made.bytes.length <= SHOWN_BYTES_MAX && { image: { data: made.bytes.toString('base64'), mimeType: 'image/png' as const } }),
    };
  }

  /** The picture to change, read from inside the chat's folder only. */
  async #source(folder: string, asked: string): Promise<{ readonly file: string; readonly bytes: Buffer; readonly mimeType: string } | { readonly problem: string }> {
    const guard = createChatGuard(folder, this.#o.workDir);
    const placed = await guard.place(asked);
    if (!placed.ok) return { problem: 'that path cannot be opened.' };
    const { real, shown, inside } = placed.path;
    if (!inside) return { problem: `${shown} is outside this chat's folder.` };
    try {
      const look = await stat(real);
      if (!look.isFile()) return { problem: `${shown} is not a file.` };
      if (look.size > SOURCE_BYTES_MAX) return { problem: `${shown} is over ${sizeWords(SOURCE_BYTES_MAX)}.` };
      if (!(await guard.still(placed.path))) return { problem: `${shown} leads somewhere else now.` };
      const bytes = await readFile(real);
      const format = imageFormatOf(bytes);
      return format === null || format === 'GIF' ? { problem: `${shown} is not a PNG, JPEG or WebP picture.` } : { file: real, bytes, mimeType: SOURCES[format] };
    } catch {
      return { problem: `${shown} is not there or cannot be read.` };
    }
  }

  /** Saves under the name, or the name with the first free number after it. */
  async #save(folder: string, dir: string, base: string, ending: string, bytes: Buffer): Promise<{ readonly real: string; readonly shown: string } | null> {
    const guard = createChatGuard(folder, this.#o.workDir);
    try {
      for (let n = 1; n <= NAMES_TRIED; n += 1) {
        const placed = await guard.place(path.join(dir, `${base}${n === 1 ? '' : ` ${String(n)}`}.${ending}`));
        if (!placed.ok || !placed.path.inside) return null;
        if (placed.path.exists) continue;
        const put = await putFile(guard, placed.path, bytes, { over: false });
        if (put === 'done') return placed.path;
        if (put === 'moved') return null;
      }
    } catch {
      // A full or read-only disk: the caller says that nothing was saved.
    }
    return null;
  }
}

/** The picture tools beside the ones already served, in chats that can use them. */
export function withPictureTools(rest: ServedTools, pictures: PictureTools): ServedTools {
  return {
    async list(context) {
      const own = await pictures.list(context);
      const theirs = await rest.list(context).catch((): Awaited<ReturnType<ServedTools['list']>> => []);
      return [...own, ...theirs.filter((t) => !pictures.owns(t.name))];
    },
    call(tool, args, signal, context) {
      return pictures.owns(tool) ? pictures.call(tool, args, signal, context) : rest.call(tool, args, signal, context);
    },
  };
}
