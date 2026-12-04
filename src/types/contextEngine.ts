/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

export type PathwayId =
  | 'definition'
  | 'code'
  | 'academic'
  | 'opinion'
  | 'web'
  | 'news'
  | 'package'
  | 'stats'
  | 'health'
  | 'legal'
  | 'factcheck'
  | 'books'
  | 'geo';

export type TrustTier =
  | 'official'
  | 'academic'
  | 'reference'
  | 'open-data'
  | 'news'
  | 'community';

export type SourceAdapter =
  | 'wikipedia'
  | 'wiktionary'
  | 'wikidata'
  | 'wikimedia-sister'
  | 'openlibrary'
  | 'archive'
  | 'gutendex'
  | 'googlebooks'
  | 'loc'
  | 'europeana'
  | 'openalex'
  | 'semanticscholar'
  | 'crossref'
  | 'pubmed'
  | 'europepmc'
  | 'arxiv'
  | 'doaj'
  | 'orcid'
  | 'datacite'
  | 'zenodo'
  | 'ckan'
  | 'socrata'
  | 'worldbank'
  | 'who'
  | 'restcountries'
  | 'clinicaltrials'
  | 'openfda'
  | 'rss'
  | 'gdelt'
  | 'factcheck'
  | 'stackexchange'
  | 'github'
  | 'gitlab'
  | 'hn'
  | 'reddit'
  | 'devto'
  | 'lobsters'
  | 'npm'
  | 'pypi'
  | 'crates'
  | 'rubygems'
  | 'packagist'
  | 'dockerhub'
  | 'nominatim'
  | 'usgs'
  | 'nasa-images'
  | 'spaceflight'
  | 'musicbrainz'
  | 'datamuse'
  | 'dictionary'
  | 'courtlistener'
  | 'federalregister'
  | 'ddg-html'
  | 'ddg-ia'
  | 'brave-html'
  | 'mojeek-html'
  | 'searxng'
  | 'marginalia'
  | 'openserp'
  | 'json-map';

export interface JsonMapConfig {
  resultsPath: string;
  titleField: string;
  textFields: string[];
  urlField?: string;
  urlTemplate?: string;
  dateField?: string;
}

export interface SourceDefinition {
  id: string;
  name: string;
  cat: PathwayId;
  trust: TrustTier;
  adapter: SourceAdapter;
  arg: string;
  native: boolean;
  tier?: 1 | 2 | 3 | 4;
  enabled?: boolean;
  isCustom?: boolean;
  userTrusted?: boolean;
  registeredBy?: 'builtin' | 'user' | 'agent' | 'hash' | 'extension';
  headers?: Record<string, string>;
  mapping?: JsonMapConfig;
  lang?: string;
  description?: string;
}

export type ExtractionMode = 'fast' | 'deep';
export type ExportFormat = 'markdown' | 'xml' | 'json';
export type TokenBudget = 1000 | 2000 | 4000 | 8000 | 12000;
export type TransportMethod = 'native-cors' | 'byop-proxy' | 'local-proxy' | 'public-proxy' | 'jina-reader';

export interface SearchOptions {
  mode: ExtractionMode;
  budget: TokenBudget;
  format: ExportFormat;
  pathways?: PathwayId[];
  byopUrl?: string;
  openSerpUrl?: string;
  useLocalProxy?: boolean;
  mutedDomains?: string[];
  customSources?: SourceDefinition[];
  disabledSourceIds?: string[];
  bypassCache?: boolean;
}

export interface RouterDecision {
  originalQuery: string;
  normalizedQuery: string;
  subQueries: string[];
  isMultiHop: boolean;
  expandedTerms: string[];
  primaryPathway: PathwayId;
  secondaryPathway: PathwayId | null;
  isHybrid: boolean;
  activePathways: PathwayId[];
  pathwayScores: Record<PathwayId, number>;
  explicitOverride: boolean;
}

export interface GroundedResult {
  citationIndex: number;
  id: string;
  title: string;
  url: string;
  domain: string;
  sourceId: string;
  sourceName: string;
  pathway: PathwayId;
  trust: TrustTier;
  transport: TransportMethod;
  extractionTier: 'api' | 'readability' | 'jina' | 'snippet';
  content: string;
  rawChars: number;
  cleanChars: number;
  tokens: number;
  truncated: boolean;
  score: number;
  consensusCount: number;
  mergedDomains: string[];
  publishedAt?: string;
}

export interface EngineHealthEntry {
  sourceId: string;
  sourceName: string;
  status: 'healthy' | 'degraded' | 'circuit-open';
  failures: number;
  cooldownUntil: number;
  downgradedToProxy: boolean;
  lastLatencyMs?: number;
  lastError?: string;
}

export interface SearchEfficiencyStats {
  rawChars: number;
  cleanChars: number;
  rawEstimatedTokens: number;
  cleanTokens: number;
  budgetTokens: number;
  noiseRemovedPercent: number;
  totalCandidateResults: number;
  deduplicatedMergedCount: number;
  activeSourcesQueried: number;
  durationMs: number;
  cacheHit: boolean;
}

export interface SearchResponsePayload {
  requestId: string;
  query: string;
  router: RouterDecision;
  results: GroundedResult[];
  exports: {
    markdown: string;
    xml: string;
    json: string;
  };
  stats: SearchEfficiencyStats;
  engineHealth: EngineHealthEntry[];
  warnings: string[];
}

export interface RegistryAuditEntry {
  id: string;
  sourceId: string;
  sourceName: string;
  origin: 'user' | 'agent' | 'hash' | 'extension';
  action: 'registered' | 'rejected' | 'trusted' | 'removed';
  timestamp: string;
  details: string;
}

export interface SourceProbeResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  transport: TransportMethod;
  sampleTitle?: string;
  samplePreview?: string;
  error?: string;
}
