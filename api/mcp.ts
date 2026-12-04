/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Vercel Serverless Function for the Lightweight MCP Server v1.0.0.
 * Handles GET (discovery metadata), POST (JSON-RPC 2.0), and OPTIONS (CORS preflight)
 * directly at /mcp and /api/mcp without path-rewrite mismatches.
 */

import type {IncomingMessage, ServerResponse} from 'node:http';
import {
  handleMcpJsonRpc,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_SERVER_INFO,
  MCP_TOOLS,
  type JsonRpcRequest,
} from '../src/mcp/mcpServer';

const MAX_BODY_BYTES = 256 * 1024;

interface VercelCompatibleRequest extends IncomingMessage {
  body?: unknown;
}

async function readJsonBody(req: VercelCompatibleRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return JSON.parse(req.body);
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request payload exceeds 256KB limit.');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return null;
  return JSON.parse(raw);
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id');
}

export default async function handler(
  req: VercelCompatibleRequest,
  res: ServerResponse,
): Promise<void> {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    const metadata = {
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
    };

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(metadata, null, 2));
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {code: -32600, message: 'Method not allowed. Use GET or POST.'},
      }),
    );
    return;
  }

  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: error instanceof Error ? error.message : 'Invalid JSON payload',
        },
      }),
    );
    return;
  }

  if (!body || typeof body !== 'object') {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {code: -32600, message: 'Invalid JSON-RPC payload'},
      }),
    );
    return;
  }

  if (Array.isArray(body)) {
    const responses = (
      await Promise.all(body.map((item) => handleMcpJsonRpc(item as JsonRpcRequest)))
    ).filter((r) => r !== null);

    if (responses.length === 0) {
      res.statusCode = 202;
      res.end();
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(responses));
    return;
  }

  const result = await handleMcpJsonRpc(body as JsonRpcRequest);
  if (result === null) {
    res.statusCode = 202;
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(result));
}
