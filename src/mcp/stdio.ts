/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Lightweight stdio transport entry point for the Context Engine MCP Server (v1.0.0).
 * Reads newline-delimited JSON-RPC 2.0 requests from stdin and writes responses to stdout.
 */

import readline from 'node:readline';
import {handleMcpJsonRpc, type JsonRpcRequest} from './mcpServer';

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed: JsonRpcRequest;
  try {
    parsed = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {code: -32700, message: 'Parse error'},
      })}\n`,
    );
    return;
  }

  const response = await handleMcpJsonRpc(parsed);
  if (response !== null) {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
});

rl.on('close', () => {
  process.exit(0);
});
