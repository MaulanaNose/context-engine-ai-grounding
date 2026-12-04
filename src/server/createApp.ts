/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Shared Express application factory for local/Node server.ts mounting:
 * - GET /api/health
 * - GET /api/proxy (SSRF-hardened CORS relay)
 */

import express, {type Express, type Request, type Response} from 'express';
import {fetchProxiedUrl} from './proxyLogic';

export function createContextEngineApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({status: 'ok', service: 'context-engine', version: '1.0.0'});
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
