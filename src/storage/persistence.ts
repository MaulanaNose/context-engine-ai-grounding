/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Persistence layer combining:
 * - IndexedDB (20-minute TTL search result cache keyed by Dynamic Registry Hash)
 * - localStorage (custom sources, muted domains, budget, format, BYOP URL, audit log)
 */

import type {
  ExportFormat,
  ExtractionMode,
  RegistryAuditEntry,
  SearchResponsePayload,
  SourceDefinition,
  TokenBudget,
} from '../types/contextEngine';

const DB_NAME = 'context_engine_cache_v1';
const STORE_NAME = 'search_bundles';
const CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes

const LS_KEYS = {
  CUSTOM_SOURCES: 'ce_custom_sources_v1',
  MUTED_DOMAINS: 'ce_muted_domains_v1',
  DISABLED_SOURCES: 'ce_disabled_sources_v1',
  BUDGET: 'ce_token_budget_v1',
  FORMAT: 'ce_export_format_v1',
  MODE: 'ce_extraction_mode_v1',
  BYOP_URL: 'ce_byop_url_v1',
  OPENSERP_URL: 'ce_openserp_url_v1',
  USE_LOCAL_PROXY: 'ce_use_local_proxy_v1',
  AUDIT_LOG: 'ce_registry_audit_v1',
};

export interface UserPreferences {
  budget: TokenBudget;
  format: ExportFormat;
  mode: ExtractionMode;
  byopUrl: string;
  openSerpUrl: string;
  useLocalProxy: boolean;
  mutedDomains: string[];
  disabledSourceIds: string[];
  customSources: SourceDefinition[];
  auditLog: RegistryAuditEntry[];
}

export function loadPreferences(): UserPreferences {
  const safeParse = <T,>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };

  const budgetRaw = Number(localStorage.getItem(LS_KEYS.BUDGET));
  const validBudgets: TokenBudget[] = [1000, 2000, 4000, 8000, 12000];
  const budget: TokenBudget = validBudgets.includes(budgetRaw as TokenBudget)
    ? (budgetRaw as TokenBudget)
    : 4000;

  const formatRaw = localStorage.getItem(LS_KEYS.FORMAT);
  const format: ExportFormat =
    formatRaw === 'xml' || formatRaw === 'json' || formatRaw === 'markdown' ? formatRaw : 'markdown';

  const modeRaw = localStorage.getItem(LS_KEYS.MODE);
  const mode: ExtractionMode = modeRaw === 'deep' ? 'deep' : 'fast';

  const localProxyRaw = localStorage.getItem(LS_KEYS.USE_LOCAL_PROXY);
  const useLocalProxy = localProxyRaw === null ? true : localProxyRaw === 'true';

  return {
    budget,
    format,
    mode,
    byopUrl: localStorage.getItem(LS_KEYS.BYOP_URL) || '',
    openSerpUrl: localStorage.getItem(LS_KEYS.OPENSERP_URL) || '',
    useLocalProxy,
    mutedDomains: safeParse<string[]>(LS_KEYS.MUTED_DOMAINS, []),
    disabledSourceIds: safeParse<string[]>(LS_KEYS.DISABLED_SOURCES, []),
    customSources: safeParse<SourceDefinition[]>(LS_KEYS.CUSTOM_SOURCES, []),
    auditLog: safeParse<RegistryAuditEntry[]>(LS_KEYS.AUDIT_LOG, []),
  };
}

export function savePreferences(prefs: Partial<UserPreferences>): void {
  if (prefs.budget !== undefined) localStorage.setItem(LS_KEYS.BUDGET, String(prefs.budget));
  if (prefs.format !== undefined) localStorage.setItem(LS_KEYS.FORMAT, prefs.format);
  if (prefs.mode !== undefined) localStorage.setItem(LS_KEYS.MODE, prefs.mode);
  if (prefs.byopUrl !== undefined) localStorage.setItem(LS_KEYS.BYOP_URL, prefs.byopUrl);
  if (prefs.openSerpUrl !== undefined) localStorage.setItem(LS_KEYS.OPENSERP_URL, prefs.openSerpUrl);
  if (prefs.useLocalProxy !== undefined) {
    localStorage.setItem(LS_KEYS.USE_LOCAL_PROXY, String(prefs.useLocalProxy));
  }
  if (prefs.mutedDomains !== undefined) {
    localStorage.setItem(LS_KEYS.MUTED_DOMAINS, JSON.stringify(prefs.mutedDomains));
  }
  if (prefs.disabledSourceIds !== undefined) {
    localStorage.setItem(LS_KEYS.DISABLED_SOURCES, JSON.stringify(prefs.disabledSourceIds));
  }
  if (prefs.customSources !== undefined) {
    localStorage.setItem(LS_KEYS.CUSTOM_SOURCES, JSON.stringify(prefs.customSources));
  }
  if (prefs.auditLog !== undefined) {
    localStorage.setItem(LS_KEYS.AUDIT_LOG, JSON.stringify(prefs.auditLog.slice(0, 100)));
  }
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'cacheKey'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function buildCacheKey(
  normalizedQuery: string,
  budget: TokenBudget,
  mode: ExtractionMode,
  pathwaysKey: string,
  registryHash: string,
): string {
  return `${normalizedQuery.toLowerCase()}::b=${budget}::m=${mode}::p=${pathwaysKey}::r=${registryHash}`;
}

export async function getCachedSearchBundle(
  cacheKey: string,
): Promise<SearchResponsePayload | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const entry = req.result as {cacheKey: string; savedAt: number; payload: SearchResponsePayload} | undefined;
        if (!entry || Date.now() - entry.savedAt > CACHE_TTL_MS) {
          resolve(null);
          return;
        }
        resolve({
          ...entry.payload,
          stats: {
            ...entry.payload.stats,
            cacheHit: true,
          },
        });
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function setCachedSearchBundle(
  cacheKey: string,
  payload: SearchResponsePayload,
): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        cacheKey,
        savedAt: Date.now(),
        payload,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Cache writes fail silently if storage quota is restricted
  }
}

export async function clearSearchCache(): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
