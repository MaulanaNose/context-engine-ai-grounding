/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Shared Express application factory for local/Node server.ts mounting:
 * - GET /api/health
 * - GET/POST/OPTIONS /mcp (Lightweight MCP Server v1.0.0)
 * - GET /api/proxy (SSRF-hardened CORS relay)
 */

import express, {type Express, type Request, type Response} from 'express';
import {
  handleMcpJsonRpc,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_SERVER_INFO,
  MCP_TOOLS,
  type JsonRpcRequest,
} from '../mcp/mcpServer';
import {fetchProxiedUrl} from './proxyLogic';

export function createContextEngineApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({status: 'ok', service: 'context-engine', version: '1.0.0'});
  });

  // Lightweight MCP Server v1.0.0 discovery & JSON-RPC 2.0 HTTP transport
  app.options('/mcp', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id');
    res.status(204).end();
  });

  app.get('/mcp', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(
      JSON.stringify(
        {
          server: MCP_SERVER_INFO,
          protocolVersion: MCP_PROTOCOL_VERSION,
          status: 'ready',
          transports: {
            http: 'POST /mcp (JSON-RPC 2.0)',
            stdio: 'npm run mcp',
          },
          tools: MCP_TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
          })),
          resources: MCP_RESOURCES.map((r) => ({
            uri: r.uri,
            name: r.name,
          })),
          exampleRequest: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'search_context',
              arguments: {
                query: 'WebAssembly vs WebGPU',
                mode: 'fast',
                budget: 4000,
                format: 'markdown',
              },
            },
          },
        },
        null,
        2,
      ),
    );
  });

  app.post('/mcp', express.json({limit: '256kb'}), async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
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

  // SSRF-hardened CORS relay for Web Worker fallback
  app.get('/api/proxy', async (req: Request, res: Response) => {
    const targetParam = req.query.url;
    if (typeof targetParam !== 'string' || targetParam.trim().length === 0) {
      res.status(400).json({error: 'Missing required "url" query parameter.'});
      return;
    }

    try {
      const proxied = await fetchProxiedUrl(targetParam);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Proxied-Status', String(proxied.status));
      res.setHeader('Content-Type', proxied.contentType);
      res.status(proxied.status).send(proxied.body);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Proxy fetch failed.';
      const isBlocked =
        message.includes('blocked') ||
        message.includes('restricted') ||
        message.includes('permitted');
      res.status(isBlocked ? 403 : 502).json({error: message});
    }
  });

  return app;
}
