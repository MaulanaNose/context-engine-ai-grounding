/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Dedicated Web Worker executing Context Engine's 6-stage retrieval pipeline:
 * 1. Contextual Routing & Multi-Hop Sub-Query Splitting
 * 2. Tier 1–4 Layered Source Dispatch (6 primary -> 4 backup -> Tier 4 Safety Net)
 * 3. 3-Tier Deep Read Full-Text Extraction (when mode === 'deep')
 * 4. URL Normalization, Blocklist Filtering & 3-Gram Jaccard Deduplication
 * 5. Multi-Factor Scoring & Diversity Cap
 * 6. Syntax-Aware Token-Budget Trimming & Multi-Format Export
 */

import {VERIFIED_SOURCES} from '../sources/catalogData';
import type {
  PathwayId,
  SearchOptions,
  SearchResponsePayload,
  SourceDefinition,
} from '../types/contextEngine';
import {
  enrichTopResultsDeepRead,
  getCircuitHealthSnapshot,
  isCircuitOpen,
  querySingleSource,
} from '../engine/adapters';
import {type CandidateDocument, deduplicateAndScore} from '../engine/dedupAndScore';
import {extractKeywords, routeQuery} from '../engine/router';
import {applyTokenBudgetAndExport} from '../engine/trimmer';

interface WorkerSearchMessage {
  type: 'SEARCH';
  requestId: string;
  query: string;
  options: SearchOptions;
}

const SAFETY_NET_IDS = new Set([
  'wikipedia_en',
  'wikidata_api',
  'hn_algolia',
  'internet_archive',
]);

/**
 * Selects Tier 1 primary (up to 6) and Tier 2/3 backup (up to 4) sources for
 * the active pathways, prioritizing custom user/agent sources so newly
 * attached data feeds participate immediately.
 */
function selectTieredSources(
  activePathways: PathwayId[],
  allSources: SourceDefinition[],
  disabledIds: Set<string>,
): {
  primary: SourceDefinition[];
  backup: SourceDefinition[];
  safetyNet: SourceDefinition[];
} {
  const pathwaySet = new Set(activePathways);
  const eligible = allSources.filter((s) => {
    if (s.enabled === false || disabledIds.has(s.id)) return false;
    if (isCircuitOpen(s.id)) return false;
    if (s.isCustom) return pathwaySet.has(s.cat) || activePathways.includes('web');
    if (s.cat === 'definition' && s.id.startsWith('wikipedia_') && s.id !== 'wikipedia_en' && s.id !== 'wikipedia_id') {
      return false;
    }
    if (s.id.startsWith('wiktionary_') && s.id !== 'wiktionary_en') {
      return false;
    }
    return pathwaySet.has(s.cat) || s.cat === 'web';
  });

  // Prioritize custom sources, then exact pathway matches, then Tier 1 -> Tier 2 -> Tier 3
  eligible.sort((a, b) => {
    if (Boolean(a.isCustom) !== Boolean(b.isCustom)) return a.isCustom ? -1 : 1;
    const aExact = pathwaySet.has(a.cat) ? 0 : 1;
    const bExact = pathwaySet.has(b.cat) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return (a.tier ?? 2) - (b.tier ?? 2);
  });

  const primary = eligible.slice(0, 6);
  const backup = eligible.slice(6, 10);
  const safetyNet = allSources.filter((s) => SAFETY_NET_IDS.has(s.id) && !disabledIds.has(s.id));

  return {primary, backup, safetyNet};
}

async function runSearchPipeline(
  requestId: string,
  query: string,
  options: SearchOptions,
): Promise<SearchResponsePayload> {
  const startTime = performance.now();
  const warnings: string[] = [];

  const router = routeQuery(query, options.pathways);
  const keywords = extractKeywords(
    router.expandedTerms.length > 0
      ? `${router.normalizedQuery} ${router.expandedTerms.join(' ')}`
      : router.normalizedQuery,
  );

  const disabledIds = new Set(options.disabledSourceIds ?? []);
  const combinedSources = [...(options.customSources ?? []), ...VERIFIED_SOURCES];
  const {primary, backup, safetyNet} = selectTieredSources(
    router.activePathways,
    combinedSources,
    disabledIds,
  );

  let activeSourcesQueried = 0;
  const allCandidates: CandidateDocument[] = [];

  // Execute each sub-query (1 for standard, up to 2 parallel for multi-hop comparison)
  const subQueryResults = await Promise.all(
    router.subQueries.map(async (subQ) => {
      const subKeywords = extractKeywords(subQ);
      const effectiveKeywords = subKeywords.length > 0 ? subKeywords : keywords;

      // Tier 1: Fire up to 6 primary sources in parallel (2.5-3s timeout)
      activeSourcesQueried += primary.length;
      const tier1Batches = await Promise.all(
        primary.map((src) => querySingleSource(src, subQ, effectiveKeywords, options, 3000)),
      );
      let collected = tier1Batches.flat();

      // Tier 2: If fewer than 4 candidates returned, fire 4 backup sources
      if (collected.length < 4 && backup.length > 0) {
        activeSourcesQueried += backup.length;
        const tier2Batches = await Promise.all(
          backup.map((src) => querySingleSource(src, subQ, effectiveKeywords, options, 3500)),
        );
        collected = collected.concat(tier2Batches.flat());
      }

      // Tier 4 Safety Net: Guarantee native CORS fallback if Tier 1-3 yielded empty results
      if (collected.length === 0 && safetyNet.length > 0) {
        warnings.push('Primary web sources timed out or were rate-limited; engaged Tier 4 native CORS Safety Net.');
        activeSourcesQueried += safetyNet.length;
        const safetyBatches = await Promise.all(
          safetyNet.map((src) => querySingleSource(src, subQ, effectiveKeywords, options, 4000)),
        );
        collected = collected.concat(safetyBatches.flat());
      }

      return collected;
    }),
  );

  allCandidates.push(...subQueryResults.flat());

  // Deep Read Mode: Enrich top 3 web candidates via Readability -> Jina Reader -> Snippet fallback
  if (options.mode === 'deep' && allCandidates.length > 0) {
    await enrichTopResultsDeepRead(allCandidates, options);
  }

  const {scored, mergedCount} = deduplicateAndScore(
    allCandidates,
    keywords,
    options.mutedDomains ?? [],
  );

  const budgeted = applyTokenBudgetAndExport(scored, options.budget, router);

  return {
    requestId,
    query,
    router,
    results: budgeted.results,
    exports: budgeted.exports,
    stats: {
      rawChars: budgeted.rawChars,
      cleanChars: budgeted.cleanChars,
      rawEstimatedTokens: budgeted.rawEstimatedTokens,
      cleanTokens: budgeted.cleanTokens,
      budgetTokens: options.budget,
      noiseRemovedPercent: budgeted.noiseRemovedPercent,
      totalCandidateResults: allCandidates.length,
      deduplicatedMergedCount: mergedCount,
      activeSourcesQueried,
      durationMs: Math.round(performance.now() - startTime),
      cacheHit: false,
    },
    engineHealth: getCircuitHealthSnapshot(),
    warnings,
  };
}

self.addEventListener('message', async (event: MessageEvent<WorkerSearchMessage>) => {
  const payload = event.data;
  if (!payload || payload.type !== 'SEARCH') return;

  try {
    const result = await runSearchPipeline(payload.requestId, payload.query, payload.options);
    self.postMessage({type: 'SEARCH_RESULT', payload: result});
  } catch (error) {
    self.postMessage({
      type: 'SEARCH_ERROR',
      requestId: payload.requestId,
      error: error instanceof Error ? error.message : 'Unexpected Web Worker pipeline error.',
    });
  }
});
