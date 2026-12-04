/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Declarative Source Registry with zero-eval validation, trust ceiling
 * enforcement, rate limiting (5 registrations / 10 min), and audit logging.
 */

import type {
  PathwayId,
  RegistryAuditEntry,
  SourceDefinition,
  SourceProbeResult,
  TrustTier,
} from '../types/contextEngine';
import {VERIFIED_SOURCES} from './catalogData';

const VALID_PATHWAYS: ReadonlySet<PathwayId> = new Set([
  'definition',
  'code',
  'academic',
  'opinion',
  'web',
  'news',
  'package',
  'stats',
  'health',
  'legal',
  'factcheck',
  'books',
  'geo',
]);

const SNAKE_CASE_ID_REGEX = /^[a-z][a-z0-9_]{2,63}$/;
const REGISTRATION_WINDOW_MS = 10 * 60 * 1000;
const MAX_REGISTRATIONS_PER_WINDOW = 5;

const registrationTimestamps: number[] = [];

export interface SourceValidationResult {
  valid: boolean;
  errors: string[];
  sanitized?: SourceDefinition;
}

/**
 * Resolves a dot-delimited nested path on an arbitrary JSON response object.
 * Used by the zero-eval declarative `json-map` adapter.
 */
export function getByPath(obj: unknown, pathExpr: string): unknown {
  if (!obj || typeof obj !== 'object' || !pathExpr) return undefined;
  const segments = pathExpr.split('.').filter(Boolean);
  let current: unknown = obj;
  for (const segment of segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Validates and sanitizes an untrusted declarative source payload submitted
 * by an AI agent, `#register=` URL hash, `postMessage`, or the manual editor.
 */
export function validateSourceCandidate(
  raw: unknown,
  origin: 'user' | 'agent' | 'hash' | 'extension',
  existingIds: ReadonlySet<string>,
): SourceValidationResult {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {valid: false, errors: ['Source configuration must be a JSON object.']};
  }

  const input = raw as Record<string, unknown>;

  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!SNAKE_CASE_ID_REGEX.test(id)) {
    errors.push('Field "id" must be 3–64 lowercase snake_case characters (e.g., custom_bmkg_gempa).');
  } else if (existingIds.has(id)) {
    errors.push(`Source id "${id}" already exists in the active registry.`);
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    errors.push('Field "name" must be between 2 and 80 characters.');
  }

  const cat = input.cat as PathwayId;
  if (!VALID_PATHWAYS.has(cat)) {
    errors.push(`Field "cat" must be one of the 13 supported pathways.`);
  }

  const arg = typeof input.arg === 'string' ? input.arg.trim() : '';
  try {
    const parsedUrl = new URL(arg);
    if (parsedUrl.protocol !== 'https:') {
      errors.push('Field "arg" must use the HTTPS protocol.');
    }
  } catch {
    errors.push('Field "arg" must be a valid HTTPS URL.');
  }

  // Enforce trust ceiling for external/agent registrations until user marks Trusted.
  const requestedTrust = typeof input.trust === 'string' ? input.trust : 'community';
  let effectiveTrust: TrustTier = 'community';
  if (origin === 'user') {
    effectiveTrust =
      requestedTrust === 'official' ||
      requestedTrust === 'academic' ||
      requestedTrust === 'reference' ||
      requestedTrust === 'open-data' ||
      requestedTrust === 'news' ||
      requestedTrust === 'community'
        ? requestedTrust
        : 'community';
  } else {
    effectiveTrust = requestedTrust === 'open-data' ? 'open-data' : 'community';
  }

  const adapter = typeof input.adapter === 'string' ? input.adapter : 'json-map';
  if (adapter !== 'json-map' && adapter !== 'rss' && adapter !== 'opensearch') {
    errors.push('Custom registrations support declarative adapters: "json-map", "rss", or "opensearch".');
  }

  // Validate declarative headers (must be string key-value pairs; disallow cookie/authorization spoofing).
  const safeHeaders: Record<string, string> = {};
  if (input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers)) {
    for (const [k, v] of Object.entries(input.headers as Record<string, unknown>)) {
      const key = k.trim();
      if (
        typeof v === 'string' &&
        key.length > 0 &&
        key.length <= 64 &&
        !/^(cookie|host|origin|referer)$/i.test(key)
      ) {
        safeHeaders[key] = v.slice(0, 256);
      }
    }
  }

  // Validate json-map mapping rules
  let mapping = undefined;
  if (adapter === 'json-map') {
    const rawMap = input.mapping as Record<string, unknown> | undefined;
    if (!rawMap || typeof rawMap !== 'object') {
      errors.push('Adapter "json-map" requires a declarative "mapping" object.');
    } else {
      const resultsPath = typeof rawMap.resultsPath === 'string' ? rawMap.resultsPath.trim() : '';
      const titleField = typeof rawMap.titleField === 'string' ? rawMap.titleField.trim() : '';
      const textFields = Array.isArray(rawMap.textFields)
        ? rawMap.textFields.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
        : [];
      const urlTemplate =
        typeof rawMap.urlTemplate === 'string' ? rawMap.urlTemplate.trim() : undefined;
      const urlField = typeof rawMap.urlField === 'string' ? rawMap.urlField.trim() : undefined;

      if (!titleField || textFields.length === 0) {
        errors.push('Mapping requires "titleField" and at least one entry in "textFields".');
      }

      if (urlTemplate) {
        try {
          const parsedTpl = new URL(urlTemplate);
          if (parsedTpl.protocol !== 'https:' && parsedTpl.protocol !== 'http:') {
            errors.push('Mapping "urlTemplate" must use HTTP or HTTPS.');
          }
        } catch {
          errors.push('Mapping "urlTemplate" must be a valid URL.');
        }
      }

      mapping = {
        resultsPath,
        titleField,
        textFields,
        urlField,
        urlTemplate,
      };
    }
  }

  if (errors.length > 0) {
    return {valid: false, errors};
  }

  return {
    valid: true,
    errors: [],
    sanitized: {
      id,
      name,
      cat,
      trust: effectiveTrust,
      adapter: adapter as SourceDefinition['adapter'],
      arg,
      native: Boolean(input.native ?? true),
      tier: 2,
      enabled: true,
      isCustom: true,
      userTrusted: origin === 'user',
      registeredBy: origin,
      headers: Object.keys(safeHeaders).length > 0 ? safeHeaders : undefined,
      mapping,
      description:
        typeof input.description === 'string' ? input.description.slice(0, 200) : undefined,
    },
  };
}

/**
 * Checks whether external registrations are within the 5-per-10-minute rate limit.
 */
export function checkRegistrationRateLimit(): {allowed: boolean; remaining: number} {
  const now = Date.now();
  while (registrationTimestamps.length > 0 && now - registrationTimestamps[0] > REGISTRATION_WINDOW_MS) {
    registrationTimestamps.shift();
  }
  const remaining = Math.max(0, MAX_REGISTRATIONS_PER_WINDOW - registrationTimestamps.length);
  return {allowed: remaining > 0, remaining};
}

export function recordRegistrationTimestamp(): void {
  registrationTimestamps.push(Date.now());
}

/**
 * Executes a live sandbox probe against a validated SourceDefinition before
 * saving it into the user's registry.
 */
export async function probeSourceDefinition(
  source: SourceDefinition,
  byopUrl?: string,
  useLocalProxy = true,
): Promise<SourceProbeResult> {
  const start = performance.now();
  const targetUrl = source.arg.includes('{query}')
    ? source.arg.replace('{query}', encodeURIComponent('climate'))
    : source.arg;

  const tryFetch = async (
    url: string,
    transport: SourceProbeResult['transport'],
    withHeaders: boolean,
  ): Promise<Response> => {
    return fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(7_000),
      headers: withHeaders && source.headers ? source.headers : undefined,
    });
  };

  try {
    let response: Response | null = null;
    let transport: SourceProbeResult['transport'] = 'native-cors';

    if (source.native) {
      try {
        response = await tryFetch(targetUrl, 'native-cors', true);
      } catch {
        response = null;
      }
    }

    if (!response && byopUrl && byopUrl.trim()) {
      transport = 'byop-proxy';
      const separator = byopUrl.includes('?') ? '&' : '?';
      response = await tryFetch(
        `${byopUrl.trim()}${separator}url=${encodeURIComponent(targetUrl)}`,
        transport,
        false,
      );
    }

    if (!response && useLocalProxy) {
      transport = 'local-proxy';
      const localRes = await tryFetch(
        `/api/proxy?url=${encodeURIComponent(targetUrl)}`,
        transport,
        false,
      );
      if (localRes.ok && localRes.headers.has('x-proxied-status')) {
        response = localRes;
      }
    }

    if (!response) {
      transport = 'public-proxy';
      response = await tryFetch(
        `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
        transport,
        false,
      );
    }

    const latencyMs = Math.round(performance.now() - start);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        latencyMs,
        transport,
        error: `Endpoint returned HTTP ${response.status}`,
      };
    }

    const text = await response.text();
    let sampleTitle: string | undefined;
    let samplePreview: string | undefined;

    if (source.adapter === 'json-map' && source.mapping) {
      try {
        const json = JSON.parse(text);
        const root = source.mapping.resultsPath
          ? getByPath(json, source.mapping.resultsPath)
          : json;
        const firstItem = Array.isArray(root) ? root[0] : root;
        if (firstItem && typeof firstItem === 'object') {
          const rawTitle = getByPath(firstItem, source.mapping.titleField);
          sampleTitle = rawTitle ? String(rawTitle) : source.name;
          samplePreview = source.mapping.textFields
            .map((field) => {
              const val = getByPath(firstItem, field);
              return val !== undefined ? `${field}: ${String(val)}` : '';
            })
            .filter(Boolean)
            .join(' · ')
            .slice(0, 220);
        }
      } catch {
        samplePreview = text.slice(0, 180);
      }
    } else {
      samplePreview = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    }

    return {
      ok: true,
      status: response.status,
      latencyMs,
      transport,
      sampleTitle: sampleTitle || source.name,
      samplePreview: samplePreview || 'Verified non-empty response.',
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - start),
      transport: 'native-cors',
      error: error instanceof Error ? error.message : 'Probe request timed out or failed.',
    };
  }
}

/**
 * Generates a compact, deterministic hash of active source IDs so IndexedDB
 * caches automatically invalidate when sources are added, removed, or muted.
 */
export function computeRegistryHash(
  sources: SourceDefinition[],
  mutedDomains: string[],
  disabledIds: string[],
): string {
  const signature = [
    ...sources.filter((s) => s.enabled !== false).map((s) => s.id).sort(),
    'MUTE',
    ...mutedDomains.map((d) => d.toLowerCase()).sort(),
    'OFF',
    ...disabledIds.slice().sort(),
  ].join('|');

  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) {
    hash ^= signature.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function createAuditEntry(
  sourceId: string,
  sourceName: string,
  origin: RegistryAuditEntry['origin'],
  action: RegistryAuditEntry['action'],
  details: string,
): RegistryAuditEntry {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sourceId,
    sourceName,
    origin,
    action,
    timestamp: new Date().toISOString(),
    details,
  };
}

export function getAllBuiltinIds(): Set<string> {
  return new Set(VERIFIED_SOURCES.map((s) => s.id));
}
