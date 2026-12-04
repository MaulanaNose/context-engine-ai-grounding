/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Lightweight Model Context Protocol (MCP) Server v1.0.0 handler.
 * Implements JSON-RPC 2.0 for both stdio and HTTP (/mcp) transports with zero
 * external SDK dependencies, exposing grounded search, query routing, and
 * verified source catalog inspection tools.
 */

import dns from 'node:dns/promises';
import net from 'node:net';
import {enrichTopResultsDeepRead, isCircuitOpen, querySingleSource} from '../engine/adapters';
import {type CandidateDocument, deduplicateAndScore} from '../engine/dedupAndScore';
import {extractKeywords, routeQuery} from '../engine/router';
import {applyTokenBudgetAndExport} from '../engine/trimmer';
import {VERIFIED_SOURCES} from '../sources/catalogData';
import type {
  ExportFormat,
  ExtractionMode,
  PathwayId,
  SearchOptions,
  SourceDefinition,
  TokenBudget,
  TrustTier,
} from '../types/contextEngine';

export const MCP_SERVER_INFO = {
  name: 'context-engine-mcp',
  version: '1.0.0',
} as const;

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export interface JsonRpcRequest {
  jsonrpc: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const VALID_PATHWAYS = new Set<PathwayId>([
  'definition', 'code', 'academic', 'opinion', 'web', 'news',
  'package', 'stats', 'health', 'legal', 'factcheck', 'books', 'geo',
]);

const VALID_BUDGETS = new Set<TokenBudget>([1000, 2000, 4000, 8000, 12000]);

const SAFETY_NET_IDS = new Set([
  'wikipedia_en',
  'wikidata_api',
  'hn_algolia',
  'internet_archive',
]);

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  }
  return false;
}

/**
 * Filters out any candidate URLs pointing to local/private IP space before Deep Read
 * fetches full pages on the server.
 */
async function filterSafePublicCandidates(
  candidates: CandidateDocument[],
): Promise<CandidateDocument[]> {
  const safe: CandidateDocument[] = [];
  for (const doc of candidates) {
    try {
      const parsed = new URL(doc.url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const host = parsed.hostname.toLowerCase();
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) continue;
      if (net.isIP(host)) {
        if (isPrivateIp(host)) continue;
      } else {
        const resolved = await dns.lookup(host, {all: true}).catch(() => []);
        if (!resolved.length || resolved.some((r) => isPrivateIp(r.address))) continue;
      }
      safe.push(doc);
    } catch {
      continue;
    }
  }
  return safe;
}

function selectMcpSources(activePathways: PathwayId[]): {
  primary: SourceDefinition[];
  backup: SourceDefinition[];
  safetyNet: SourceDefinition[];
} {
  const pathwaySet = new Set(activePathways);
  const eligible = VERIFIED_SOURCES.filter((s) => {
    if (s.enabled === false || isCircuitOpen(s.id)) return false;
    if (s.id.startsWith('wikipedia_') && s.id !== 'wikipedia_en' && s.id !== 'wikipedia_id') {
      return false;
    }
    if (s.id.startsWith('wiktionary_') && s.id !== 'wiktionary_en') return false;
    return pathwaySet.has(s.cat) || s.cat === 'web';
  });

  eligible.sort((a, b) => {
    const aExact = pathwaySet.has(a.cat) ? 0 : 1;
    const bExact = pathwaySet.has(b.cat) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return (a.tier ?? 2) - (b.tier ?? 2);
  });

  return {
    primary: eligible.slice(0, 6),
    backup: eligible.slice(6, 10),
    safetyNet: VERIFIED_SOURCES.filter((s) => SAFETY_NET_IDS.has(s.id)),
  };
}

export const MCP_TOOLS = [
  {
    name: 'search_context',
    description:
      'Retrieve verified, deduplicated, citation-tagged grounding context from 400+ web, academic, code, news, fact-check, and open-data sources, trimmed to a strict token budget.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query or comparative multi-hop question.',
        },
        mode: {
          type: 'string',
          enum: ['fast', 'deep'],
          description: 'fast (snippets + structured APIs) or deep (3-tier full-text extraction).',
        },
        budget: {
          type: 'number',
          enum: [1000, 2000, 4000, 8000, 12000],
          description: 'Maximum output token budget (estimated at 3.6 chars/token).',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'xml', 'json'],
          description: 'Grounded export format.',
        },
        pathways: {
          type: 'array',
          items: {type: 'string'},
          description: 'Optional explicit pathway overrides (e.g. ["academic", "code"]).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'route_query',
    description:
      'Inspect how Context Engine decomposes a query into sub-queries, contextual synonym expansions, and 13-pathway classifications without performing network calls.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {type: 'string', description: 'Query text to analyze.'},
        pathways: {
          type: 'array',
          items: {type: 'string'},
          description: 'Optional explicit pathway overrides.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_sources',
    description:
      'Filter and inspect the verified catalog of 400+ search engines, encyclopedias, academic indexes, open-data portals, and developer registries.',
    inputSchema: {
      type: 'object',
      properties: {
        pathway: {type: 'string', description: 'Filter by pathway (e.g. academic, code, factcheck).'},
        trust: {
          type: 'string',
          enum: ['official', 'academic', 'reference', 'open-data', 'news', 'community'],
          description: 'Filter by trust tier.',
        },
        search: {type: 'string', description: 'Substring filter against source name, ID, or URL.'},
        limit: {type: 'number', description: 'Max entries to return (1–100, default 40).'},
      },
    },
  },
] as const;

export const MCP_RESOURCES = [
  {
    uri: 'context-engine://catalog/summary',
    name: 'Verified Source Catalog Summary',
    description: 'Counts of verified sources grouped by pathway and trust tier.',
    mimeType: 'application/json',
  },
  {
    uri: 'context-engine://architecture/spec',
    name: 'Context Engine v1.0 Grounding Specification',
    description: 'Summary of routing, deduplication, token budgeting, and citation rules.',
    mimeType: 'text/markdown',
  },
] as const;

async function executeSearchContext(args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query || query.length > 500) {
    throw new Error('Argument "query" must be a non-empty string up to 500 characters.');
  }

  const mode: ExtractionMode = args.mode === 'deep' ? 'deep' : 'fast';
  const budgetCandidate = Number(args.budget) as TokenBudget;
  const budget: TokenBudget = VALID_BUDGETS.has(budgetCandidate) ? budgetCandidate : 4000;
  const format: ExportFormat =
    args.format === 'xml' || args.format === 'json' || args.format === 'markdown'
      ? args.format
      : 'markdown';

  const explicitPathways = Array.isArray(args.pathways)
    ? args.pathways.filter((p): p is PathwayId => typeof p === 'string' && VALID_PATHWAYS.has(p as PathwayId))
    : undefined;

  const router = routeQuery(query, explicitPathways);
  const keywords = extractKeywords(
    router.expandedTerms.length > 0
      ? `${router.normalizedQuery} ${router.expandedTerms.join(' ')}`
      : router.normalizedQuery,
  );

  const {primary, backup, safetyNet} = selectMcpSources(router.activePathways);
  const searchOptions: SearchOptions = {
    mode,
    budget,
    format,
    pathways: explicitPathways,
    useLocalProxy: false,
    mutedDomains: [],
  };

  const batches = await Promise.all(
    router.subQueries.map(async (subQ) => {
      const subKw = extractKeywords(subQ);
      const effKw = subKw.length > 0 ? subKw : keywords;
      let collected = (
        await Promise.all(primary.map((src) => querySingleSource(src, subQ, effKw, searchOptions, 3500)))
      ).flat();

      if (collected.length < 4 && backup.length > 0) {
        const backupDocs = (
          await Promise.all(backup.map((src) => querySingleSource(src, subQ, effKw, searchOptions, 3500)))
        ).flat();
        collected = collected.concat(backupDocs);
      }

      if (collected.length === 0 && safetyNet.length > 0) {
        const safetyDocs = (
          await Promise.all(safetyNet.map((src) => querySingleSource(src, subQ, effKw, searchOptions, 4000)))
        ).flat();
        collected = collected.concat(safetyDocs);
      }

      return collected;
    }),
  );

  let candidates = batches.flat();
  if (mode === 'deep' && candidates.length > 0) {
    candidates = await filterSafePublicCandidates(candidates);
    await enrichTopResultsDeepRead(candidates, searchOptions);
  }

  const {scored} = deduplicateAndScore(candidates, keywords, []);
  const budgeted = applyTokenBudgetAndExport(scored, budget, router);

  return {
    content: [
      {
        type: 'text',
        text: budgeted.exports[format],
      },
    ],
  };
}

function executeRouteQuery(args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) {
    throw new Error('Argument "query" is required.');
  }
  const explicitPathways = Array.isArray(args.pathways)
    ? args.pathways.filter((p): p is PathwayId => typeof p === 'string' && VALID_PATHWAYS.has(p as PathwayId))
    : undefined;

  const decision = routeQuery(query, explicitPathways);
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(decision, null, 2),
      },
    ],
  };
}

function executeListSources(args: Record<string, unknown>) {
  const pathway = typeof args.pathway === 'string' ? args.pathway.trim() : '';
  const trust = typeof args.trust === 'string' ? args.trust.trim() : '';
  const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
  const rawLimit = Number(args.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 40;

  const matches = VERIFIED_SOURCES.filter((src) => {
    if (pathway && src.cat !== pathway) return false;
    if (trust && src.trust !== (trust as TrustTier)) return false;
    if (search) {
      const hay = `${src.id} ${src.name} ${src.arg}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const payload = {
    totalCatalogCount: VERIFIED_SOURCES.length,
    matchedCount: matches.length,
    returnedCount: Math.min(limit, matches.length),
    sources: matches.slice(0, limit).map((s) => ({
      id: s.id,
      name: s.name,
      pathway: s.cat,
      trust: s.trust,
      adapter: s.adapter,
      nativeCors: s.native,
      endpoint: s.arg,
    })),
  };

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function readMcpResource(uri: string) {
  if (uri === 'context-engine://catalog/summary') {
    const byPathway: Record<string, number> = {};
    const byTrust: Record<string, number> = {};
    for (const s of VERIFIED_SOURCES) {
      byPathway[s.cat] = (byPathway[s.cat] ?? 0) + 1;
      byTrust[s.trust] = (byTrust[s.trust] ?? 0) + 1;
    }
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              version: MCP_SERVER_INFO.version,
              totalSources: VERIFIED_SOURCES.length,
              byPathway,
              byTrust,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (uri === 'context-engine://architecture/spec') {
    return {
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: [
            '# Context Engine v1.0.0 MCP Grounding Rules',
            '- Token Estimation: 3.6 characters per token (budgets: 1k–12k).',
            '- Semantic Deduplication: 3-gram Jaccard similarity >75% merges cross-domain syndication with +12 Consensus Boost.',
            '- Diversity Cap: Max 2 results per domain.',
            '- Citation Standard: Inline [1], [2], [3] mapped to ## Sources or XML <source id="n">.',
          ].join('\n'),
        },
      ],
    };
  }

  throw new Error(`Unknown resource URI: ${uri}`);
}

/**
 * Processes a single MCP JSON-RPC 2.0 request. Returns `null` for notifications
 * (requests without an `id`) per JSON-RPC 2.0 rules.
 */
export async function handleMcpJsonRpc(
  request: JsonRpcRequest,
): Promise<JsonRpcResponse | null> {
  const isNotification = request.id === undefined;
  const id = request.id ?? null;

  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: {code: -32600, message: 'Invalid JSON-RPC 2.0 Request'},
    };
  }

  // Notifications require no response body
  if (request.method.startsWith('notifications/') || isNotification) {
    if (request.method === 'notifications/initialized') {
      return null;
    }
  }

  try {
    switch (request.method) {
      case 'initialize': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {listChanged: false},
              resources: {subscribe: false, listChanged: false},
            },
            serverInfo: MCP_SERVER_INFO,
          },
        };
      }

      case 'ping':
        return {jsonrpc: '2.0', id, result: {}};

      case 'tools/list':
        return {jsonrpc: '2.0', id, result: {tools: MCP_TOOLS}};

      case 'tools/call': {
        const params = request.params ?? {};
        const toolName = typeof params.name === 'string' ? params.name : '';
        const args =
          params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};

        if (toolName === 'search_context') {
          return {jsonrpc: '2.0', id, result: await executeSearchContext(args)};
        }
        if (toolName === 'route_query') {
          return {jsonrpc: '2.0', id, result: executeRouteQuery(args)};
        }
        if (toolName === 'list_sources') {
          return {jsonrpc: '2.0', id, result: executeListSources(args)};
        }

        return {
          jsonrpc: '2.0',
          id,
          error: {code: -32601, message: `Unknown tool: ${toolName}`},
        };
      }

      case 'resources/list':
        return {jsonrpc: '2.0', id, result: {resources: MCP_RESOURCES}};

      case 'resources/read': {
        const uri = typeof request.params?.uri === 'string' ? request.params.uri : '';
        return {jsonrpc: '2.0', id, result: readMcpResource(uri)};
      }

      default:
        return {
          jsonrpc: '2.0',
          id,
          error: {code: -32601, message: `Method not found: ${request.method}`},
        };
    }
  } catch (error) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32602,
        message: error instanceof Error ? error.message : 'Tool execution error',
      },
    };
  }
}
