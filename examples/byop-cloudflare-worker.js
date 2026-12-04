/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Minimal Bring-Your-Own-Proxy (BYOP) Cloudflare Worker for Context Engine.
 * Deploy this script to Cloudflare Workers (free tier: 100,000 requests/day)
 * and paste your Worker URL into Context Engine -> Settings -> BYOP Proxy URL.
 */

export default {
  async fetch(request) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Api-User-Agent',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers: corsHeaders});
    }

    if (request.method !== 'GET') {
      return new Response(JSON.stringify({error: 'Only GET requests are allowed.'}), {
        status: 405,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      });
    }

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    if (!target) {
      return new Response(JSON.stringify({error: 'Missing ?url= query parameter.'}), {
        status: 400,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      });
    }

    let parsedTarget;
    try {
      parsedTarget = new URL(target);
      if (parsedTarget.protocol !== 'https:' && parsedTarget.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      return new Response(JSON.stringify({error: 'Invalid target URL.'}), {
        status: 400,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      });
    }

    try {
      const upstream = await fetch(parsedTarget.toString(), {
        headers: {
          'User-Agent': 'ContextEngine-BYOP/1.0',
          'Api-User-Agent': 'ContextEngine/1.0',
          Accept: 'application/json, text/html, application/xml, text/plain;q=0.9, */*;q=0.5',
        },
      });

      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: {
          ...corsHeaders,
          'Content-Type': upstream.headers.get('content-type') || 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (error) {
      return new Response(JSON.stringify({error: String(error)}), {
        status: 502,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      });
    }
  },
};
