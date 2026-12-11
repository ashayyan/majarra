/**
 * Why an MCP call did not go through (P6-B1). Codes only cross into logs: a server's own words can
 * hold anything, so they stay in `detail`, which is never logged.
 */
export type McpErrorCode =
  /** The server answered with a JSON-RPC error; `rpcCode` has its number. */
  | 'RPC'
  /** No answer in time. */
  | 'TIMEOUT'
  /** The caller's signal stopped the call. */
  | 'ABORTED'
  /** The connection or the process ended. */
  | 'CLOSED'
  /** The process could not be started. */
  | 'SPAWN_FAILED'
  /** The server wants a sign-in (HTTP 401); `resourceMetadata` says where OAuth starts (RFC 9728). */
  | 'AUTH_REQUIRED'
  /** The server signed in the client but refuses this (HTTP 403, for example a missing scope). */
  | 'FORBIDDEN'
  /** The server forgot the session (HTTP 404 after one was given): connect again. */
  | 'SESSION_EXPIRED'
  /** Any other HTTP status. */
  | 'HTTP'
  /** An answer bigger than the client takes. */
  | 'TOO_LARGE'
  /** An answer that is not MCP: bad JSON, missing fields, an unknown protocol version. */
  | 'PROTOCOL'
  /** An address the client refuses to reach (not http(s), plain http off this machine). */
  | 'BAD_URL';

export class McpError extends Error {
  override readonly name = 'McpError';
  constructor(
    readonly code: McpErrorCode,
    message: string,
    readonly extra: {
      /** JSON-RPC error number, for RPC. */
      readonly rpcCode?: number;
      /** HTTP status, for the HTTP codes. */
      readonly status?: number;
      /** RFC 9728 protected resource metadata URL from WWW-Authenticate, for AUTH_REQUIRED. */
      readonly resourceMetadata?: string;
      /** The server's own message: untrusted text, never logged. */
      readonly detail?: string;
    } = {},
  ) {
    super(message);
  }
}
