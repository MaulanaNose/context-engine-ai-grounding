/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Vercel Serverless Function for the SSRF-hardened CORS relay (/api/proxy).
 */

import type {IncomingMessage, ServerResponse} from 'node:http';
import {fetchProxiedUrl} from '../src/server/proxyLogic';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: 'Only GET requests are permitted.'}));
    return;
  }

  const parsedReqUrl = new URL(req.url || '/api/proxy', 'http://localhost');
  const targetParam = parsedReqUrl.searchParams.get('url');

  if (!targetParam || targetParam.trim().length === 0) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: 'Missing required "url" query parameter.'}));
    return;
  }

  try {
    const proxied = await fetchProxiedUrl(targetParam);
    res.statusCode = proxied.status;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Proxied-Status', String(proxied.status));
    res.setHeader('Content-Type', proxied.contentType);
    res.end(proxied.body);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Proxy fetch failed.';
    const isBlocked =
      message.includes('blocked') ||
      message.includes('restricted') ||
      message.includes('permitted');
    res.statusCode = isBlocked ? 403 : 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: message}));
  }
}
