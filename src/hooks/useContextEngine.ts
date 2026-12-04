/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * React controller hook managing the Web Worker pipeline, IndexedDB cache,
 * user preferences, Global Runtime API (`window.ContextEngine`), URL hash
 * `#register=` confirmation flow, bookmarklet `?q=` launch, and postMessage bridge.
 */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {VERIFIED_SOURCES} from '../sources/catalogData';
import {
  checkRegistrationRateLimit,
  computeRegistryHash,
  createAuditEntry,
  getAllBuiltinIds,
  probeSourceDefinition,
  recordRegistrationTimestamp,
  validateSourceCandidate,
} from '../sources/registry';
import {
  buildCacheKey,
  clearSearchCache,
  getCachedSearchBundle,
  loadPreferences,
  savePreferences,
  setCachedSearchBundle,
  type UserPreferences,
} from '../storage/persistence';
import type {
  ExportFormat,
  ExtractionMode,
  PathwayId,
  RegistryAuditEntry,
  SearchOptions,
  SearchResponsePayload,
  SourceDefinition,
  SourceProbeResult,
  TokenBudget,
} from '../types/contextEngine';

export interface PendingExternalRegistration {
  candidate: SourceDefinition;
  origin: 'agent' | 'hash' | 'extension';
  rawJson: string;
}

interface PendingResolver {
  resolve: (value: SearchResponsePayload) => void;
  reject: (reason?: unknown) => void;
}

declare global {
  interface Window {
    ContextEngine?: {
      version: string;
      search: (
        query: string,
        opts?: Partial<Pick<SearchOptions, 'mode' | 'budget' | 'format' | 'pathways' | 'bypassCache'>>,
      ) => Promise<SearchResponsePayload>;
      registerSource: (config: unknown) => Promise<{accepted: boolean; pendingConfirmation?: boolean; errors?: string[]}>;
      testSource: (config: unknown) => Promise<SourceProbeResult & {validationErrors?: string[]}>;
      getRegistryLog: () => RegistryAuditEntry[];
      getSources: () => SourceDefinition[];
    };
  }
}

export function useContextEngine() {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());
  const [query, setQuery] = useState<string>('');
  const [explicitPathways, setExplicitPathways] = useState<PathwayId[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [response, setResponse] = useState<SearchResponsePayload | null>(null);
  const [pendingRegistration, setPendingRegistration] =
    useState<PendingExternalRegistration | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const pendingRequestsRef = useRef<Map<string, PendingResolver>>(new Map());
  const prefsRef = useRef<UserPreferences>(prefs);
  prefsRef.current = prefs;

  const allSources = useMemo(
    () => [...prefs.customSources, ...VERIFIED_SOURCES],
    [prefs.customSources],
  );

  const registryHash = useMemo(
    () => computeRegistryHash(allSources, prefs.mutedDomains, prefs.disabledSourceIds),
    [allSources, prefs.mutedDomains, prefs.disabledSourceIds],
  );

  // Initialize dedicated Web Worker
  useEffect(() => {
    const worker = new Worker(new URL('../workers/engine.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (
      event: MessageEvent<
        | {type: 'SEARCH_RESULT'; payload: SearchResponsePayload}
        | {type: 'SEARCH_ERROR'; requestId: string; error: string}
      >,
    ) => {
      const msg = event.data;
      if (msg.type === 'SEARCH_RESULT') {
        const resolver = pendingRequestsRef.current.get(msg.payload.requestId);
        if (resolver) {
          pendingRequestsRef.current.delete(msg.payload.requestId);
          resolver.resolve(msg.payload);
        }
      } else if (msg.type === 'SEARCH_ERROR') {
        const resolver = pendingRequestsRef.current.get(msg.requestId);
        if (resolver) {
          pendingRequestsRef.current.delete(msg.requestId);
          resolver.reject(new Error(msg.error));
        }
      }
    };

    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => {
      const next = {...prev, ...patch};
      savePreferences(patch);
      return next;
    });
  }, []);

  const appendAudit = useCallback(
    (entry: RegistryAuditEntry) => {
      setPrefs((prev) => {
        const nextLog = [entry, ...prev.auditLog].slice(0, 100);
        savePreferences({auditLog: nextLog});
        return {...prev, auditLog: nextLog};
      });
    },
    [],
  );

  const runSearch = useCallback(
    async (
      rawQuery: string,
      overrideOpts?: Partial<
        Pick<SearchOptions, 'mode' | 'budget' | 'format' | 'pathways' | 'bypassCache'>
      >,
    ): Promise<SearchResponsePayload> => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        throw new Error('Please enter a search query.');
      }

      const activePrefs = prefsRef.current;
      const mode: ExtractionMode = overrideOpts?.mode ?? activePrefs.mode;
      const budget: TokenBudget = overrideOpts?.budget ?? activePrefs.budget;
      const pathways = overrideOpts?.pathways ?? explicitPathways;
      const pathwaysKey = pathways.length > 0 ? pathways.join(',') : 'auto';

      const currentAllSources = [...activePrefs.customSources, ...VERIFIED_SOURCES];
      const currentRegHash = computeRegistryHash(
        currentAllSources,
        activePrefs.mutedDomains,
        activePrefs.disabledSourceIds,
      );
      const cacheKey = buildCacheKey(trimmed, budget, mode, pathwaysKey, currentRegHash);

      setQuery(trimmed);
      setIsSearching(true);
      setSearchError(null);

      try {
        if (!overrideOpts?.bypassCache) {
          const cached = await getCachedSearchBundle(cacheKey);
          if (cached) {
            setResponse(cached);
            setIsSearching(false);
            return cached;
          }
        }

        const worker = workerRef.current;
        if (!worker) {
          throw new Error('Search Web Worker is not initialized.');
        }

        const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const searchPromise = new Promise<SearchResponsePayload>((resolve, reject) => {
          pendingRequestsRef.current.set(requestId, {resolve, reject});
        });

        const options: SearchOptions = {
          mode,
          budget,
          format: overrideOpts?.format ?? activePrefs.format,
          pathways: pathways.length > 0 ? pathways : undefined,
          byopUrl: activePrefs.byopUrl || undefined,
          openSerpUrl: activePrefs.openSerpUrl || undefined,
          useLocalProxy: activePrefs.useLocalProxy,
          mutedDomains: activePrefs.mutedDomains,
          customSources: activePrefs.customSources,
          disabledSourceIds: activePrefs.disabledSourceIds,
          bypassCache: overrideOpts?.bypassCache,
        };

        worker.postMessage({
          type: 'SEARCH',
          requestId,
          query: trimmed,
          options,
        });

        const result = await searchPromise;
        await setCachedSearchBundle(cacheKey, result);
        setResponse(result);
        setIsSearching(false);
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Search failed.';
        setSearchError(message);
        setIsSearching(false);
        throw err;
      }
    },
    [explicitPathways],
  );

  const queueExternalSource = useCallback(
    (
      rawConfig: unknown,
      origin: 'agent' | 'hash' | 'extension',
    ): {accepted: boolean; pendingConfirmation?: boolean; errors?: string[]} => {
      const rate = checkRegistrationRateLimit();
      if (!rate.allowed) {
        const err = 'Registration rate limit reached (max 5 new sources per 10 minutes).';
        appendAudit(
          createAuditEntry('rate_limited', 'External Source', origin, 'rejected', err),
        );
        return {accepted: false, errors: [err]};
      }

      const existingIds = getAllBuiltinIds();
      for (const s of prefsRef.current.customSources) existingIds.add(s.id);

      const validation = validateSourceCandidate(rawConfig, origin, existingIds);
      if (!validation.valid || !validation.sanitized) {
        appendAudit(
          createAuditEntry(
            'invalid_candidate',
            'Invalid Source',
            origin,
            'rejected',
            validation.errors.join(' '),
          ),
        );
        return {accepted: false, errors: validation.errors};
      }

      setPendingRegistration({
        candidate: validation.sanitized,
        origin,
        rawJson: JSON.stringify(validation.sanitized, null, 2),
      });

      return {accepted: true, pendingConfirmation: true};
    },
    [appendAudit],
  );

  const confirmSaveSource = useCallback(
    (source: SourceDefinition, origin: 'user' | 'agent' | 'hash' | 'extension') => {
      if (origin !== 'user') {
        recordRegistrationTimestamp();
      }
      const nextCustom = [source, ...prefsRef.current.customSources.filter((s) => s.id !== source.id)];
      updatePrefs({customSources: nextCustom});
      appendAudit(
        createAuditEntry(
          source.id,
          source.name,
          origin,
          'registered',
          `Added declarative ${source.adapter} source (${source.cat}, trust=${source.trust}).`,
        ),
      );
      setPendingRegistration(null);
    },
    [appendAudit, updatePrefs],
  );

  const rejectPendingSource = useCallback(() => {
    if (pendingRegistration) {
      appendAudit(
        createAuditEntry(
          pendingRegistration.candidate.id,
          pendingRegistration.candidate.name,
          pendingRegistration.origin,
          'rejected',
          'User declined confirmation prompt.',
        ),
      );
    }
    setPendingRegistration(null);
  }, [appendAudit, pendingRegistration]);

  const removeCustomSource = useCallback(
    (sourceId: string) => {
      const target = prefsRef.current.customSources.find((s) => s.id === sourceId);
      updatePrefs({
        customSources: prefsRef.current.customSources.filter((s) => s.id !== sourceId),
      });
      if (target) {
        appendAudit(
          createAuditEntry(target.id, target.name, 'user', 'removed', 'Removed from local registry.'),
        );
      }
    },
    [appendAudit, updatePrefs],
  );

  const toggleTrustCustomSource = useCallback(
    (sourceId: string) => {
      const next = prefsRef.current.customSources.map((s) => {
        if (s.id !== sourceId) return s;
        const nextTrusted = !s.userTrusted;
        return {
          ...s,
          userTrusted: nextTrusted,
          trust: nextTrusted ? ('reference' as const) : ('community' as const),
        };
      });
      updatePrefs({customSources: next});
      const updated = next.find((s) => s.id === sourceId);
      if (updated) {
        appendAudit(
          createAuditEntry(
            updated.id,
            updated.name,
            'user',
            'trusted',
            updated.userTrusted ? 'Promoted to user-trusted reference tier.' : 'Reverted to community tier.',
          ),
        );
      }
    },
    [appendAudit, updatePrefs],
  );

  const muteDomain = useCallback(
    (domain: string) => {
      const clean = domain.trim().toLowerCase();
      if (!clean || prefsRef.current.mutedDomains.includes(clean)) return;
      const nextMuted = [...prefsRef.current.mutedDomains, clean];
      updatePrefs({mutedDomains: nextMuted});
      // Immediately filter current visible results if present
      setResponse((prev) => {
        if (!prev) return prev;
        const filtered = prev.results.filter(
          (r) => r.domain !== clean && !r.domain.endsWith(`.${clean}`),
        );
        return {...prev, results: filtered};
      });
    },
    [updatePrefs],
  );

  const unmuteDomain = useCallback(
    (domain: string) => {
      updatePrefs({
        mutedDomains: prefsRef.current.mutedDomains.filter((d) => d !== domain),
      });
    },
    [updatePrefs],
  );

  const toggleSourceEnabled = useCallback(
    (sourceId: string) => {
      const set = new Set(prefsRef.current.disabledSourceIds);
      if (set.has(sourceId)) set.delete(sourceId);
      else set.add(sourceId);
      updatePrefs({disabledSourceIds: Array.from(set)});
    },
    [updatePrefs],
  );

  const testSource = useCallback(
    async (rawConfig: unknown): Promise<SourceProbeResult & {validationErrors?: string[]}> => {
      const existingIds = getAllBuiltinIds();
      for (const s of prefsRef.current.customSources) existingIds.add(s.id);
      // Allow testing an existing custom id when re-probing
      const candidateId =
        rawConfig && typeof rawConfig === 'object' && 'id' in rawConfig
          ? String((rawConfig as {id: unknown}).id)
          : '';
      existingIds.delete(candidateId);

      const validation = validateSourceCandidate(rawConfig, 'user', existingIds);
      if (!validation.valid || !validation.sanitized) {
        return {
          ok: false,
          status: 0,
          latencyMs: 0,
          transport: 'native-cors',
          validationErrors: validation.errors,
          error: validation.errors.join(' '),
        };
      }
      return probeSourceDefinition(
        validation.sanitized,
        prefsRef.current.byopUrl,
        prefsRef.current.useLocalProxy,
      );
    },
    [],
  );

  // Expose Global Runtime API (`window.ContextEngine`) and postMessage bridge
  useEffect(() => {
    window.ContextEngine = {
      version: '1.0.0-hardened',
      search: (q, opts) => runSearch(q, opts),
      registerSource: async (config) => queueExternalSource(config, 'agent'),
      testSource: (config) => testSource(config),
      getRegistryLog: () => prefsRef.current.auditLog,
      getSources: () => [...prefsRef.current.customSources, ...VERIFIED_SOURCES],
    };

    const handlePostMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'CONTEXT_ENGINE_REGISTER_SOURCE' && event.data.source) {
        queueExternalSource(event.data.source, 'extension');
      }
    };

    window.addEventListener('message', handlePostMessage);
    return () => {
      window.removeEventListener('message', handlePostMessage);
    };
  }, [queueExternalSource, runSearch, testSource]);

  // Handle `#register=<base64_json>` hash trigger and `?q=` Bookmarklet launch
  useEffect(() => {
    const inspectHash = () => {
      const hash = window.location.hash;
      if (hash.startsWith('#register=')) {
        const encoded = hash.slice('#register='.length);
        try {
          const decoded = atob(decodeURIComponent(encoded));
          const parsed = JSON.parse(decoded);
          queueExternalSource(parsed, 'hash');
        } catch {
          appendAudit(
            createAuditEntry(
              'malformed_hash',
              'Hash Registration',
              'hash',
              'rejected',
              'Malformed base64 JSON in #register= URL hash.',
            ),
          );
        }
        // Clear hash without page reload so refresh does not re-trigger
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    };

    inspectHash();
    window.addEventListener('hashchange', inspectHash);

    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get('q');
    if (initialQuery && initialQuery.trim()) {
      void runSearch(initialQuery.trim()).catch(() => {});
    }

    return () => {
      window.removeEventListener('hashchange', inspectHash);
    };
  }, [appendAudit, queueExternalSource, runSearch]);

  const setBudget = useCallback((budget: TokenBudget) => updatePrefs({budget}), [updatePrefs]);
  const setFormat = useCallback((format: ExportFormat) => updatePrefs({format}), [updatePrefs]);
  const setMode = useCallback((mode: ExtractionMode) => updatePrefs({mode}), [updatePrefs]);

  return {
    prefs,
    allSources,
    registryHash,
    query,
    setQuery,
    explicitPathways,
    setExplicitPathways,
    isSearching,
    searchError,
    response,
    pendingRegistration,
    runSearch,
    setBudget,
    setFormat,
    setMode,
    updatePrefs,
    confirmSaveSource,
    rejectPendingSource,
    removeCustomSource,
    toggleTrustCustomSource,
    muteDomain,
    unmuteDomain,
    toggleSourceEnabled,
    testSource,
    clearCache: clearSearchCache,
  };
}
