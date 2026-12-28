import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { caseServer } from './tools.mjs';

// For ACP agents that accept Streamable HTTP instead of MCP-over-ACP.
// One ephemeral listener, bearer and tool callback per conversation.
export async function openToolBridge(ask) {
  const secret = 'Bearer ' + randomUUID();
  const handler = createMcpHandler(() => caseServer(ask));
  const server = createServer(async (req, res) => {
    if (req.url !== '/mcp' || req.headers.origin || req.headers.authorization !== secret) {
      res.writeHead(403).end();
      return;
    }
    try {
      const response = await handler.fetch(new Request(url, {
        method: req.method, headers: req.headers,
        ...(req.method === 'POST' ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
      else res.end();
    } catch { res.writeHead(500).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp';
  return {
    declaration: { name: 'case', type: 'http', url, headers: [{ name: 'Authorization', value: secret }] },
    close() {
      server.close();
      server.closeAllConnections();
      return handler.close();
    },
  };
}
