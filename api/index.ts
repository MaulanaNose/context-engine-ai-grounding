/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Vercel Serverless Function entrypoint serving /mcp, /api/proxy, and /api/health
 * on default Vercel deployments.
 */

import {createContextEngineApp} from '../src/server/createApp';

const app = createContextEngineApp();

export default app;
