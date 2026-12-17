/**
 * A stand-in for Devin's API v3, answering in the shapes Cognition documents (docs.devin.ai
 * api-reference v3, read 2026-12-17): `GET /v3/self` (pat_user), SessionResponse from create,
 * get, send message and terminate, and PaginatedResponse[SessionMessage] from the message list.
 * The ids, times and ACU counts are made up. Each scenario is a list of session states the
 * engine sees, one per look, and the messages Devin has written by then.
 */

export interface DevinState {
  readonly status: 'new' | 'claimed' | 'running' | 'exit' | 'error' | 'suspended' | 'resuming';
  readonly status_detail?: string | null;
  readonly acus_consumed?: number;
  /** Devin's messages written by the time of this look. */
  readonly say?: readonly string[];
}

export interface FakeDevinOptions {
  /** States the session goes through, one per look; the last one repeats. */
  readonly states: readonly DevinState[];
  /** The session page Devin gives. */
  readonly url?: string;
  /** What `GET /v3/self` answers. */
  readonly self?: Record<string, unknown> | { readonly status: number };
  /** HTTP status for a message sent to the session (e.g. 410 once it has ended). */
  readonly messageStatus?: number;
}

export interface Request {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly redirect: RequestInit['redirect'];
}

// Built at run time so no token-shaped text sits in the source (secret scanners).
export const KEY = ['cog', 'test', 'NOTAREALTOKEN0000000000000'].join('_');
export const ORG = 'org-abc123def456';
export const SESSION = 'devin-abc123def456';
export const SESSION_URL = 'https://app.devin.ai/sessions/abc123def456';

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' } });

const problem = (status: number, title: string): Response => json(status, { type: 'about:blank', title, status, detail: `${title} (made up)` });

export function sessionResponse(state: DevinState, id = SESSION, url = SESSION_URL): Record<string, unknown> {
  return {
    session_id: id,
    url,
    status: state.status,
    status_detail: state.status_detail ?? null,
    tags: [],
    org_id: ORG,
    created_at: 1765540000,
    updated_at: 1765540100,
    acus_consumed: state.acus_consumed ?? 0,
    pull_requests: [],
    title: 'A made-up session',
    is_archived: false,
  };
}

export function fakeDevin(options: FakeDevinOptions) {
  const requests: Request[] = [];
  let look = 0;
  let sessions = 0;
  /** Every message in the session, the person's and Devin's, oldest first. */
  const messages: { event_id: string; source: 'devin' | 'user'; message: string; created_at: number }[] = [];
  const said = new Set<string>();
  let event = 0;
  const add = (source: 'devin' | 'user', message: string): void => {
    event += 1;
    messages.push({ event_id: `evt-${String(event)}`, source, message, created_at: 1765540000 + event });
  };
  const state = (): DevinState => options.states[Math.min(look, options.states.length - 1)] ?? { status: 'running' };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    requests.push({ method, url: url.toString(), path: url.pathname, headers, body, redirect: init?.redirect });
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (url.origin !== 'https://api.devin.ai') return problem(404, 'Not Found');
    if (headers['authorization'] !== `Bearer ${KEY}`) return problem(401, 'Unauthorized');

    if (method === 'GET' && url.pathname === '/v3/self') {
      const self = options.self ?? {
        principal_type: 'pat_user',
        org_id: null,
        user_id: 'user-1',
        user_name: 'Someone',
        api_key_id: 'key-1',
        api_key_name: 'Majarra',
        devin_sessions_org_id: ORG,
        primary_billing_org_id: ORG,
      };
      return 'status' in self && typeof self.status === 'number' ? problem(self.status, 'Refused') : json(200, self);
    }
    const base = `/v3/organizations/${ORG}/sessions`;
    if (method === 'POST' && url.pathname === base) {
      sessions += 1;
      const prompt = (body as { prompt?: string } | undefined)?.prompt ?? '';
      add('user', prompt);
      return json(200, sessionResponse({ status: 'new', acus_consumed: 0 }, sessions === 1 ? SESSION : `${SESSION}${String(sessions)}`, options.url ?? SESSION_URL));
    }
    const id = sessions <= 1 ? SESSION : `${SESSION}${String(sessions)}`;
    if (url.pathname === `${base}/${id}/messages` && method === 'POST') {
      if (options.messageStatus !== undefined && options.messageStatus >= 400) return problem(options.messageStatus, 'Gone');
      add('user', (body as { message?: string } | undefined)?.message ?? '');
      return json(200, sessionResponse(state()));
    }
    if (url.pathname === `${base}/${id}/messages` && method === 'GET') {
      const after = url.searchParams.get('after');
      const first = Number(url.searchParams.get('first') ?? '100');
      const start = after === null ? 0 : messages.findIndex((m) => m.event_id === after) + 1;
      const items = messages.slice(start, start + first);
      const more = start + first < messages.length;
      return json(200, { items, end_cursor: items.at(-1)?.event_id ?? after, has_next_page: more });
    }
    if (url.pathname === `${base}/${id}` && method === 'GET') {
      const now = state();
      for (const text of now.say ?? []) {
        if (!said.has(text)) {
          said.add(text);
          add('devin', text);
        }
      }
      look += 1;
      return json(200, sessionResponse(now));
    }
    if (url.pathname === `${base}/${id}` && method === 'DELETE') {
      return json(200, sessionResponse({ status: 'exit', status_detail: null, acus_consumed: state().acus_consumed ?? 0 }));
    }
    return problem(404, 'Not Found');
  };
  return { fetch, requests, messages, looks: () => look };
}

