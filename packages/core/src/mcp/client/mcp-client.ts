import { Client, ProtocolError, SdkError, SdkErrorCode, type StandardSchemaV1 } from '@modelcontextprotocol/client';
import { withDeadline, type McpChannel } from './mcp-channel.js';
import { McpError } from './mcp-errors.js';

/**
 * Majarra's MCP client (P6-B1): connect to a server over a channel (stdio or Streamable HTTP),
 * list its tools, call one. The MCP SDK's Client speaks the protocol (the handshake, version
 * negotiation, matching answers to requests, answering a server's ping); Majarra checks every
 * answer before it is used, and everything a server says (tool names, descriptions, results) is
 * untrusted text: the client caps it and passes it on as data, never as an instruction to Majarra.
 */

/** The version the client asks for first, and the ones it accepts back. */
export const MCP_PROTOCOL_VERSION = '2025-11-25';
export const MCP_PROTOCOL_VERSIONS: readonly string[] = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);

export const MCP_TOOL_NAME = /^[A-Za-z0-9_.\-/]{1,128}$/;
export const MCP_MAX_TOOLS = 1000;
export const MCP_DESCRIPTION_MAX = 4000;
/** Text of one tool result kept for the bot; the rest is cut with a note. */
export const MCP_RESULT_TEXT_MAX = 100_000;
const MAX_LIST_PAGES = 50;

export interface McpClientOptions {
  /** Reported to the server as clientInfo. */
  readonly clientName?: string;
  readonly clientVersion?: string;
  /** Per request, default 60 s. */
  readonly timeoutMs?: number;
}

export interface McpServerInfo {
  readonly name: string;
  readonly version: string;
  readonly protocolVersion: string;
  /** Has the server's tools capability. */
  readonly tools: boolean;
  /** What the server says about itself: untrusted, capped. */
  readonly instructions?: string;
}

/** Hints a server gives about a tool (MCP ToolAnnotations). Untrusted: the policy decides, not these. */
export interface McpToolHints {
  readonly readOnly?: boolean;
  readonly destructive?: boolean;
  readonly idempotent?: boolean;
  readonly openWorld?: boolean;
}

export interface McpTool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly hints: McpToolHints;
}

export type McpContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image' | 'audio'; readonly mimeType: string; readonly bytes: number }
  | { readonly type: 'resource'; readonly uri: string; readonly text?: string }
  | { readonly type: 'resource_link'; readonly uri: string; readonly name?: string };

/** An image or audio part's bytes, kept only when the caller asked for them (callTool keepMediaBytes). */
export interface McpMedia {
  readonly type: 'image' | 'audio';
  readonly mimeType: string;
  readonly data: Buffer;
}

export interface McpToolResult {
  /** The tool itself failed (MCP isError); the call still went through. */
  readonly isError: boolean;
  readonly content: readonly McpContent[];
  /** The text parts joined, capped at MCP_RESULT_TEXT_MAX: what a bot reads. Untrusted. */
  readonly text: string;
  /** structuredContent, when the server sent an object. */
  readonly structured?: Readonly<Record<string, unknown>>;
  readonly truncated: boolean;
  /** Image and audio bytes, in order, when asked for; parts past the byte limit are left out. */
  readonly media?: readonly McpMedia[];
  /** True when a media part was left out for the byte limit. */
  readonly mediaCut?: boolean;
}

export interface ReadToolResultOptions {
  /** Keep image and audio bytes up to this many in all (decoded). Default 0: keep none. */
  readonly keepMediaBytes?: number;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

/** A checked tool from one tools/list entry, or null for an entry the client will not offer. */
export function readTool(raw: unknown): McpTool | null {
  if (!isObject(raw)) return null;
  const name = raw['name'];
  if (typeof name !== 'string' || !MCP_TOOL_NAME.test(name)) return null;
  const schema = raw['inputSchema'];
  if (!isObject(schema) || (schema['type'] !== undefined && schema['type'] !== 'object')) return null;
  const notes = isObject(raw['annotations']) ? raw['annotations'] : {};
  const hints: McpToolHints = {
    ...(bool(notes['readOnlyHint']) !== undefined && { readOnly: bool(notes['readOnlyHint']) as boolean }),
    ...(bool(notes['destructiveHint']) !== undefined && { destructive: bool(notes['destructiveHint']) as boolean }),
    ...(bool(notes['idempotentHint']) !== undefined && { idempotent: bool(notes['idempotentHint']) as boolean }),
    ...(bool(notes['openWorldHint']) !== undefined && { openWorld: bool(notes['openWorldHint']) as boolean }),
  };
  const title = str(raw['title'], 200) ?? str(notes['title'], 200);
  return {
    name,
    ...(title !== undefined && { title }),
    description: str(raw['description'], MCP_DESCRIPTION_MAX) ?? '',
    inputSchema: schema,
    hints,
  };
}

/** A checked tools/call result. */
export function readToolResult(raw: unknown, options: ReadToolResultOptions = {}): McpToolResult {
  if (!isObject(raw)) throw new McpError('PROTOCOL', 'A tool result that is not an object');
  const items = Array.isArray(raw['content']) ? raw['content'] : [];
  const content: McpContent[] = [];
  const texts: string[] = [];
  const media: McpMedia[] = [];
  let mediaLeft = Math.max(0, options.keepMediaBytes ?? 0);
  let mediaCut = false;
  for (const item of items) {
    if (!isObject(item)) continue;
    switch (item['type']) {
      case 'text':
        if (typeof item['text'] === 'string') {
          content.push({ type: 'text', text: item['text'] });
          texts.push(item['text']);
        }
        break;
      case 'image':
      case 'audio': {
        const data = typeof item['data'] === 'string' ? item['data'] : '';
        const mimeType = str(item['mimeType'], 100) ?? 'application/octet-stream';
        const bytes = Math.floor((data.length * 3) / 4);
        content.push({ type: item['type'], mimeType, bytes });
        if (options.keepMediaBytes !== undefined && options.keepMediaBytes > 0) {
          // Size is checked before decoding, so a huge part is never decoded.
          if (bytes > mediaLeft || !BASE64.test(data)) mediaCut = true;
          else {
            const decoded = Buffer.from(data, 'base64');
            mediaLeft -= decoded.length;
            media.push({ type: item['type'], mimeType, data: decoded });
          }
        }
        break;
      }
      case 'resource': {
        const res = isObject(item['resource']) ? item['resource'] : {};
        const uri = str(res['uri'], 2000);
        if (uri === undefined) break;
        const text = typeof res['text'] === 'string' ? res['text'] : undefined;
        content.push({ type: 'resource', uri, ...(text !== undefined && { text }) });
        if (text !== undefined) texts.push(text);
        break;
      }
      case 'resource_link': {
        const uri = str(item['uri'], 2000);
        if (uri === undefined) break;
        const name = str(item['name'], 200);
        content.push({ type: 'resource_link', uri, ...(name !== undefined && { name }) });
        break;
      }
      default:
        break;
    }
  }
  const joined = texts.join('\n');
  const truncated = joined.length > MCP_RESULT_TEXT_MAX;
  const structured = isObject(raw['structuredContent']) ? raw['structuredContent'] : undefined;
  return {
    isError: raw['isError'] === true,
    content,
    text: truncated ? `${joined.slice(0, MCP_RESULT_TEXT_MAX)}\n[cut: ${joined.length - MCP_RESULT_TEXT_MAX} more characters]` : joined,
    ...(structured !== undefined && { structured }),
    truncated,
    ...(options.keepMediaBytes !== undefined && options.keepMediaBytes > 0 && { media, mediaCut }),
  };
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The SDK checks each answer against a schema; this one passes any value through untouched, so the
 * client's own readers (readTool, readToolResult) decide what to keep, as they always have.
 */
const ANY_RESULT: StandardSchemaV1<unknown, unknown> = {
  '~standard': { version: 1, vendor: 'majarra', validate: (value: unknown) => ({ value }) },
};

/** The SDK's and the channel's failures, as the codes the rest of Majarra knows. */
function toMcpError(error: unknown, channel: McpChannel): McpError {
  if (error instanceof McpError) return error;
  if (error instanceof ProtocolError) {
    return new McpError('RPC', 'The server answered with an error', { rpcCode: error.code, detail: error.message });
  }
  if (error instanceof SdkError) {
    switch (error.code) {
      case SdkErrorCode.RequestTimeout:
        return new McpError('TIMEOUT', 'No answer in time');
      case SdkErrorCode.ConnectionClosed:
      case SdkErrorCode.NotConnected:
      case SdkErrorCode.SendFailed:
        return channel.fault ?? new McpError('CLOSED', 'The server stopped');
      default:
        return new McpError('PROTOCOL', 'The server sent something unexpected');
    }
  }
  if (channel.closed) return channel.fault ?? new McpError('CLOSED', 'The server stopped');
  return new McpError('PROTOCOL', 'The server sent something unexpected');
}

export class McpClient {
  readonly #client: Client;
  readonly #channel: McpChannel;
  readonly #timeoutMs: number;
  readonly server: McpServerInfo;

  private constructor(client: Client, channel: McpChannel, server: McpServerInfo, timeoutMs: number) {
    this.#client = client;
    this.#channel = channel;
    this.server = server;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * initialize, check the answer, then notifications/initialized. A server that answers badly or
   * names a version the client does not speak is closed and the call rejects.
   */
  static async connect(channel: McpChannel, options: McpClientOptions = {}, signal?: AbortSignal): Promise<McpClient> {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const client = new Client(
      { name: options.clientName ?? 'majarra', version: options.clientVersion ?? '0.0.0' },
      // No sampling, roots or elicitation: a server cannot ask Majarra to run a model or read files.
      // The one request a server may make of the client is ping, which the SDK answers.
      // The SDK's own logger is left silent: its lines could carry a server's words, which never reach a log.
      { capabilities: {}, supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS], logger: {} },
    );
    try {
      await withDeadline((s) => McpClient.#handshake(client, channel, s, timeoutMs), timeoutMs, signal);
      const version = client.getNegotiatedProtocolVersion();
      if (version === undefined || !MCP_PROTOCOL_VERSIONS.includes(version)) {
        throw new McpError('PROTOCOL', 'The server speaks a protocol version the client does not');
      }
      const info = client.getServerVersion();
      const capabilities = client.getServerCapabilities();
      const instructions = str(client.getInstructions(), MCP_DESCRIPTION_MAX);
      const server: McpServerInfo = {
        name: str(info?.name, 200) ?? '',
        version: str(info?.version, 100) ?? '',
        protocolVersion: version,
        tools: isObject(capabilities?.tools),
        ...(instructions !== undefined && { instructions }),
      };
      return new McpClient(client, channel, server, timeoutMs);
    } catch (error) {
      await client.close().catch(() => undefined);
      await channel.close().catch(() => undefined);
      throw toMcpError(error, channel);
    }
  }

  static async #handshake(client: Client, channel: McpChannel, signal: AbortSignal, timeoutMs: number): Promise<void> {
    try {
      // The SDK's own deadline sits past ours, so ours decides; ours stopping cancels the SDK's.
      await client.connect(channel, { signal, timeout: timeoutMs + 1000 });
    } catch (error) {
      // An unknown version is refused by the SDK in its own words: here it is PROTOCOL.
      if (error instanceof SdkError || error instanceof ProtocolError || error instanceof McpError) throw error;
      throw new McpError('PROTOCOL', 'The server speaks a protocol version the client does not');
    }
  }

  get closed(): boolean {
    return this.#channel.closed;
  }

  /** Every tool the server offers (all pages), checked; entries the client cannot use are left out. */
  async listTools(signal?: AbortSignal): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    const names = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const raw = await this.#request('tools/list', cursor === undefined ? {} : { cursor }, signal);
      if (!isObject(raw) || !Array.isArray(raw['tools'])) throw new McpError('PROTOCOL', 'A tools/list answer without tools');
      for (const entry of raw['tools']) {
        const tool = readTool(entry);
        // A repeated name would make a call ambiguous: the first one wins.
        if (!tool || names.has(tool.name)) continue;
        names.add(tool.name);
        tools.push(tool);
        if (tools.length >= MCP_MAX_TOOLS) return tools;
      }
      const next = raw['nextCursor'];
      if (typeof next !== 'string' || next === '' || next === cursor) return tools;
      cursor = next;
    }
    return tools;
  }

  /** Call one tool. A failing tool is a result with isError; a failing call rejects with McpError. */
  async callTool(
    name: string,
    args: Readonly<Record<string, unknown>> = {},
    options: { signal?: AbortSignal; timeoutMs?: number; keepMediaBytes?: number } = {},
  ): Promise<McpToolResult> {
    if (!MCP_TOOL_NAME.test(name)) throw new McpError('PROTOCOL', 'Not a tool name');
    const raw = await this.#request('tools/call', { name, arguments: args }, options.signal, options.timeoutMs);
    return readToolResult(raw, options.keepMediaBytes === undefined ? {} : { keepMediaBytes: options.keepMediaBytes });
  }

  /** Tell `listener` when the server's tool list changes. */
  onToolsChanged(listener: () => void): () => void {
    return this.#channel.onNotification((method) => {
      if (method === 'notifications/tools/list_changed') listener();
    });
  }

  async ping(signal?: AbortSignal): Promise<void> {
    await this.#request('ping', {}, signal);
  }

  async close(): Promise<void> {
    await this.#client.close().catch(() => undefined);
    await this.#channel.close();
  }

  #request(method: string, params: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (this.#channel.closed) return Promise.reject(this.#channel.fault ?? new McpError('CLOSED', 'The connection is closed'));
    const ms = timeoutMs ?? this.#timeoutMs;
    return withDeadline(
      (s) =>
        this.#client.request({ method, params } as Parameters<Client['request']>[0], ANY_RESULT, { signal: s, timeout: ms + 1000 }).catch((error: unknown) => {
          throw toMcpError(error, this.#channel);
        }),
      ms,
      signal,
    );
  }
}
