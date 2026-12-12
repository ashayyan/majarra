/* global process */
// A small MCP server over stdio for the client tests (P6-B1). Behaviour per MCP_TEST_MODE.
import { createInterface } from 'node:readline';

const mode = process.env.MCP_TEST_MODE ?? 'normal';
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
process.stderr.write('server log line\n');

const tools = [
  { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'send_mail', description: 'Send a mail', inputSchema: { type: 'object' }, annotations: { destructiveHint: true, openWorldHint: true } },
  { name: 'bad name!', description: 'Not a valid name', inputSchema: { type: 'object' } },
  { name: 'no_schema', description: 'Missing inputSchema' },
  { name: 'echo', description: 'A second echo', inputSchema: { type: 'object' } },
];

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) {
    if (msg.method === 'notifications/initialized' && mode === 'notify') {
      send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }
    return;
  }
  switch (msg.method) {
    case 'initialize':
      if (mode === 'old-version') return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2023-01-01', capabilities: {}, serverInfo: { name: 'x', version: '1' } } });
      return send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: msg.params.protocolVersion,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'test-stdio', version: '1.2.3' },
          instructions: 'Use echo for tests.',
          env: { SECRET_FROM_APP: process.env.SECRET_FROM_APP ?? null, SERVER_KEY: process.env.SERVER_KEY ?? null },
        },
      });
    case 'tools/list': {
      const page = msg.params?.cursor === 'p2' ? 1 : 0;
      if (page === 0) return send({ jsonrpc: '2.0', id: msg.id, result: { tools: tools.slice(0, 2), nextCursor: 'p2' } });
      return send({ jsonrpc: '2.0', id: msg.id, result: { tools: tools.slice(2) } });
    }
    case 'tools/call': {
      const { name, arguments: args } = msg.params;
      if (name === 'echo') return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `echo: ${args.text}` }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] } });
      if (name === 'slow') return; // never answers
      if (name === 'fails') return send({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: 'it broke' }] } });
      if (name === 'env') return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify({ app: process.env.SECRET_FROM_APP ?? null, key: process.env.SERVER_KEY ?? null }) }] } });
      if (name === 'exit') process.exit(3);
      if (name === 'big') return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'x'.repeat(3000) }] } });
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool ${name}` } });
    }
    case 'ping':
      return send({ jsonrpc: '2.0', id: msg.id, result: {} });
    default:
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  }
});
