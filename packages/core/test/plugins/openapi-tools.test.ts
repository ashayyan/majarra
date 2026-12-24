/** P12-K3: an OpenAPI file becomes tools; reads run as reads, writes ask, keys stay in the vault. */
import { describe, expect, it } from 'vitest';
import { classifyConnectorTool } from '../../src/policy/connector-policy.js';
import { decideApproval } from '../../src/policy/approval-policy.js';
import { ApiPluginError, ApiPluginTools, readApiPlugin, withApiPluginTools } from '../../src/plugins/openapi-tools.js';

const SPEC = {
  openapi: '3.0.3',
  info: { title: 'Weather' },
  servers: [{ url: 'https://api.weather.example/v1/' }],
  paths: {
    '/cities/{city}/forecast': {
      parameters: [{ name: 'city', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        operationId: 'getForecast',
        summary: 'Forecast for a city',
        parameters: [{ name: 'days', in: 'query', schema: { type: 'integer' } }],
      },
    },
    '/alerts': {
      post: {
        operationId: 'createAlert',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
      },
    },
    '/alerts/{id}': { delete: { parameters: [{ name: 'id', in: 'path', schema: { type: 'string' } }] } },
  },
};

function fakeFetch(status = 200, text = '{"temp":21}') {
  const calls: { url: string; init: RequestInit; addresses: readonly string[] }[] = [];
  const f = async (url: string, init: RequestInit, addresses: readonly string[]): Promise<Response> => {
    calls.push({ url, init, addresses });
    return new Response(text, { status });
  };
  return { f, calls };
}
const lookup = (): Promise<readonly string[]> => Promise.resolve(['93.184.216.34']);

describe('readApiPlugin', () => {
  it('makes one tool per operation, with reads and writes told apart', () => {
    const plugin = readApiPlugin({ slug: 'weather', spec: SPEC });
    expect(plugin.baseUrl).toBe('https://api.weather.example/v1');
    expect(plugin.operations.map((o) => [o.tool, o.method, o.hints])).toEqual([
      ['api_plugin__weather__get_forecast', 'get', { readOnly: true, openWorld: true }],
      ['api_plugin__weather__create_alert', 'post', { readOnly: false, openWorld: true }],
      ['api_plugin__weather__delete_alerts_id', 'delete', { readOnly: false, openWorld: true, destructive: true }],
    ]);
    expect(plugin.operations[0]?.inputSchema).toEqual({
      type: 'object',
      properties: { city: { type: 'string' }, days: { type: 'integer' } },
      required: ['city'],
      additionalProperties: false,
    });
    expect(plugin.operations[1]?.inputSchema.required).toEqual(['body']);
  });

  it('refuses a file it cannot use, in plain words', () => {
    const bad = (spec: unknown, slug = 'w') => () => readApiPlugin({ slug, spec });
    expect(bad({ swagger: '2.0' })).toThrow(ApiPluginError);
    expect(bad({ ...SPEC, servers: [{ url: 'http://api.weather.example' }] })).toThrow(/https/);
    expect(bad({ ...SPEC, servers: [{ url: 'https://192.168.1.4' }] })).toThrow(/public/);
    expect(bad({ ...SPEC, paths: {} })).toThrow(/no operations/);
    expect(bad(SPEC, 'Bad_Name')).toThrow(/plugin name/);
    expect(() => readApiPlugin({ slug: 'w', spec: SPEC, auth: { kind: 'header', secretLabel: 'weather' } })).toThrow(/header/);
  });
});

describe('ApiPluginTools', () => {
  it('calls the API with path and query values, and marks the answer as data', async () => {
    const { f, calls } = fakeFetch();
    const tools = new ApiPluginTools({ plugins: () => [readApiPlugin({ slug: 'weather', spec: SPEC })], lookup, fetch: f });
    const r = await tools.call('api_plugin__weather__get_forecast', { city: 'Riyadh City', days: 3 });
    expect(calls[0]?.url).toBe('https://api.weather.example/v1/cities/Riyadh%20City/forecast?days=3');
    expect(calls[0]?.init).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('not instructions');
    expect(r.text).toContain('{"temp":21}');
    expect((await tools.call('api_plugin__weather__get_forecast', {})).text).toBe('Give city.');
  });

  it('puts the key from the vault only in the header, and says so when it is missing', async () => {
    const { f, calls } = fakeFetch();
    let saved: string | null = 'k-123';
    const plugin = readApiPlugin({ slug: 'weather', spec: SPEC, auth: { kind: 'header', header: 'X-Api-Key', secretLabel: 'weather' } });
    const tools = new ApiPluginTools({ plugins: () => [plugin], lookup, fetch: f, secret: (l) => (l === 'weather' ? saved : null) });
    await tools.call('api_plugin__weather__create_alert', { body: { city: 'Riyadh' } });
    expect(calls[0]?.init.headers).toMatchObject({ 'x-api-key': 'k-123', 'content-type': 'application/json' });
    expect(calls[0]?.init.body).toBe('{"city":"Riyadh"}');
    expect(calls[0]?.url).not.toContain('k-123');
    saved = null;
    expect((await tools.call('api_plugin__weather__create_alert', { body: {} })).text).toMatch(/not in the vault/);
    expect(calls).toHaveLength(1);
  });

  it('does not follow a redirect, and reports an error status as a failed call', async () => {
    const tools = (status: number) =>
      new ApiPluginTools({ plugins: () => [readApiPlugin({ slug: 'weather', spec: SPEC })], lookup, fetch: fakeFetch(status, 'x').f });
    expect((await tools(302).call('api_plugin__weather__get_forecast', { city: 'a' })).isError).toBe(true);
    expect((await tools(404).call('api_plugin__weather__get_forecast', { city: 'a' })).isError).toBe(true);
  });

  it('asks at the address that was checked, and sends nothing to a private one', async () => {
    const { f, calls } = fakeFetch();
    let asked = 0;
    const plugin = readApiPlugin({ slug: 'weather', spec: SPEC, auth: { kind: 'bearer', secretLabel: 'weather' } });
    // The name server gives another address the second time.
    const answers = [['93.184.216.34'], ['127.0.0.1'], ['169.254.169.254']];
    const tools = new ApiPluginTools({ plugins: () => [plugin], secret: () => 'k-123', lookup: () => Promise.resolve(answers[asked++] ?? []), fetch: f });
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' })).isError).toBe(false);
    expect(asked).toBe(1);
    expect(calls[0]?.addresses).toEqual(['93.184.216.34']);
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' })).text).toBe('The address of Weather points to a private address, so Majarra did not call it.');
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' })).isError).toBe(true);
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' })).isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('gives up on a name server that never answers, and on Stop', async () => {
    const tools = new ApiPluginTools({ plugins: () => [readApiPlugin({ slug: 'weather', spec: SPEC })], lookup: () => new Promise(() => undefined), fetch: fakeFetch().f, timeoutMs: 20 });
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' })).text).toBe('Weather could not be reached.');
    expect((await tools.call('api_plugin__weather__get_forecast', { city: 'a' }, AbortSignal.abort())).text).toBe('The call was cancelled.');
  });

  it('a read runs as a read; a write and a delete ask', () => {
    const tools = new ApiPluginTools({ plugins: () => [readApiPlugin({ slug: 'weather', spec: SPEC })] });
    const judge = (op: string, level: 'full_access' | 'ask_risky' = 'full_access') => {
      const full = `mcp__majarra__api_plugin__weather__${op}`;
      const known = tools.hints(full);
      return decideApproval(
        { level, tainted: false, workspaceDirs: [] },
        { tool: full, engineRisk: 'high', input: {}, ...(known && { hints: known.hints, trustHints: known.trusted }) },
      ).action;
    };
    expect(classifyConnectorTool('api_plugin__weather__get_forecast', tools.hints('mcp__majarra__api_plugin__weather__get_forecast')?.hints, true)).toBe('read');
    expect(judge('get_forecast')).toBe('allow');
    expect(judge('delete_alerts_id')).toBe('ask');
    expect(judge('create_alert', 'ask_risky')).toBe('ask');
  });

  it('serves its tools beside the others and routes each call to its owner', async () => {
    const tools = new ApiPluginTools({ plugins: () => [readApiPlugin({ slug: 'weather', spec: SPEC })], lookup, fetch: fakeFetch().f });
    const called: string[] = [];
    const served = withApiPluginTools(
      {
        list: async () => [{ name: 'gmail__send', description: '', inputSchema: {} }],
        call: async (name) => {
          called.push(name);
          return { text: 'ok', isError: false };
        },
      },
      tools,
    );
    expect((await served.list()).map((t) => t.name)).toContain('api_plugin__weather__get_forecast');
    await served.call('gmail__send', {}, new AbortController().signal);
    expect(called).toEqual(['gmail__send']);
    expect((await served.call('api_plugin__weather__get_forecast', { city: 'a' }, new AbortController().signal)).isError).toBe(false);
  });
});
