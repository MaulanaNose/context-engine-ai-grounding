/**
 * Copyright 2026 Context Engine Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request, type Response} from 'express';
import {createServer as createViteServer} from 'vite';
import {
  handleMcpJsonRpc,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_SERVER_INFO,
  MCP_TOOLS,
  type JsonRpcRequest,
} from './src/mcp/mcpServer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MAX_PROXY_BYTES = 2 * 1024 * 1024; // 2 MB cap per proxied document
const PROXY_TIMEOUT_MS = 10_000;

/**
 * Checks whether an IPv4 address falls inside loopback, private, link-local,
 * or carrier-grade NAT blocks to prevent SSRF against internal infrastructure.
 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata & link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Checks whether an IPv6 address is loopback, unique-local, link-local,
 * or an IPv4-mapped private address.
 */
function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isPrivateIPv4(mappedV4);
    }
  }
  return false;
}

function isRestrictedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

/**
 * Validates that a target URL uses http/https, avoids blocked local hostnames,
 * and resolves solely to public routable IP addresses.
 */
async function validateExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local and internal hostnames are blocked.');
  }

  if (net.isIP(hostname)) {
    if (isRestrictedIp(hostname)) {
      throw new Error('Private or loopback IP addresses are blocked.');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, {all: true});
  if (!records.length || records.some((record) => isRestrictedIp(record.address))) {
    throw new Error('Resolved target IP address is restricted.');
  }

  return parsed;
}

/**
 * Reads a Fetch Response body safely with a hard byte limit.
 */
async function readBoundedText(response: globalThis.Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value) {
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder('utf-8', {fatal: false}).decode(merged);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({status: 'ok', service: 'context-engine-proxy', version: '1.0.0'});
  });

  /**
   * Lightweight MCP Server v1.0.0 discovery & JSON-RPC 2.0 HTTP transport (/mcp).
   */
  app.get('/mcp', (_req: Request, res: Response) => {
    res.json({
      server: MCP_SERVER_INFO,
      protocolVersion: MCP_PROTOCOL_VERSION,
      transports: {
        http: '/mcp (POST JSON-RPC 2.0)',
        stdio: 'npm run mcp',
      },
      tools: MCP_TOOLS.map((t) => t.name),
      resources: MCP_RESOURCES.map((r) => r.uri),
    });
  });

  app.post('/mcp', express.json({limit: '256kb'}), async (req: Request, res: Response) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: {code: -32600, message: 'Invalid JSON-RPC payload'},
      });
      return;
    }

    if (Array.isArray(body)) {
      const responses = (
        await Promise.all(body.map((item) => handleMcpJsonRpc(item as JsonRpcRequest)))
      ).filter((r) => r !== null);

      if (responses.length === 0) {
        res.status(202).end();
        return;
      }
      res.json(responses);
      return;
    }

    const result = await handleMcpJsonRpc(body as JsonRpcRequest);
    if (result === null) {
      res.status(202).end();
      return;
    }
    res.json(result);
  });

  /**
   * Optional SSRF-hardened CORS relay used by the Web Worker when direct
   * browser CORS fails and no user BYOP worker is configured.
   */
  app.get('/api/proxy', async (req: Request, res: Response) => {
    const targetParam = req.query.url;
    if (typeof targetParam !== 'string' || targetParam.trim().length === 0) {
      res.status(400).json({error: 'Missing required "url" query parameter.'});
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = await validateExternalUrl(targetParam.trim());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid target URL.';
      res.status(403).json({error: message});
      return;
    }

    try {
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
        headers: {
          'User-Agent': 'ContextEngine/1.0 (+https://github.com/context-engine)',
          'Api-User-Agent': 'ContextEngine/1.0 (+https://github.com/context-engine)',
          Accept: 'application/json, text/html, application/xml, application/rss+xml, text/plain;q=0.9, */*;q=0.5',
        },
      });

      // Follow at most one validated redirect to prevent open-redirect SSRF bypasses.
      let activeResponse = upstream;
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (location) {
          const redirectedUrl = new URL(location, safeUrl);
          const validatedRedirect = await validateExternalUrl(redirectedUrl.toString());
          activeResponse = await fetch(validatedRedirect.toString(), {
            method: 'GET',
            redirect: 'error',
            signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
            headers: {
              'User-Agent': 'ContextEngine/1.0 (+https://github.com/context-engine)',
              'Api-User-Agent': 'ContextEngine/1.0 (+https://github.com/context-engine)',
              Accept: 'application/json, text/html, application/xml, application/rss+xml, text/plain;q=0.9, */*;q=0.5',
            },
          });
        }
      }

      const contentType = activeResponse.headers.get('content-type') || 'text/plain; charset=utf-8';
      const bodyText = await readBoundedText(activeResponse, MAX_PROXY_BYTES);

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Proxied-Status', String(activeResponse.status));
      res.setHeader('Content-Type', contentType);
      res.status(activeResponse.status).send(bodyText);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Upstream request failed.';
      res.status(502).json({error: `Proxy fetch failed: ${message}`});
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Context Engine server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Context Engine server:', err);
  process.exit(1);
});
