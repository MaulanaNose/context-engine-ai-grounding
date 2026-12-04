/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Vercel Serverless Function for /api/health.
 */

import type {IncomingMessage, ServerResponse} from 'node:http';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      status: 'ok',
      service: 'context-engine',
      version: '1.0.0',
    }),
  );
}
