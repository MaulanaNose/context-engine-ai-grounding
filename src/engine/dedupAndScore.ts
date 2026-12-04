/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * URL Normalization, Noise Domain Filtering, Fast Semantic Content Deduplication
 * (3-gram Jaccard Similarity on first 500 characters), and Multi-Factor Scoring.
 */

import {DEFAULT_NOISE_DOMAIN_BLOCKLIST} from '../sources/catalogData';
import type {PathwayId, TransportMethod, TrustTier} from '../types/contextEngine';

export interface CandidateDocument {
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
  publishedAt?: string;
}

export interface ScoredDocument extends CandidateDocument {
  score: number;
  consensusCount: number;
  mergedDomains: string[];
}

const TRUST_WEIGHTS: Record<TrustTier, number> = {
  official: 6,
  academic: 5,
  reference: 4,
  'open-data': 3,
  news: 2,
  community: 1,
};

const TRACKING_PARAM_PREFIXES = ['utm_', 'mc_', 'fbclid', 'gclid', 'igshid', 'ref', 'ref_src', 'spm'];

/**
 * Strips common analytics & referral tracking parameters and normalizes trailing slashes.
 */
export function normalizeUrl(rawUrl: string): {normalized: string; domain: string} {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (TRACKING_PARAM_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = '';
    let path = parsed.pathname.replace(/\/+$/, '') || '/';
    parsed.pathname = path;
    const domain = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    return {normalized: parsed.toString(), domain};
  } catch {
    return {normalized: rawUrl, domain: 'unknown'};
  }
}

/**
 * Checks whether a domain belongs to the built-in noise blocklist or user muted domains.
 */
export function isDomainBlocked(domain: string, mutedDomains: string[]): boolean {
  const normalized = domain.toLowerCase();
  const combined = [...DEFAULT_NOISE_DOMAIN_BLOCKLIST, ...mutedDomains.map((d) => d.toLowerCase())];
  return combined.some(
    (blocked) => normalized === blocked || normalized.endsWith(`.${blocked}`),
  );
}

/**
 * Builds character 3-gram shingles over the first 500 characters (title + opening paragraphs)
 * for rapid cross-domain syndication detection inside the Web Worker.
 */
function build3GramShingles(text: string): Set<string> {
  const normalized = text
    .slice(0, 500)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const shingles = new Set<string>();
  if (normalized.length < 3) {
    if (normalized) shingles.add(normalized);
    return shingles;
  }

  for (let i = 0; i <= normalized.length - 3; i++) {
    shingles.add(normalized.slice(i, i + 3));
  }
  return shingles;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const gram of smaller) {
    if (larger.has(gram)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Deduplicates normalized URLs and syndicated cross-domain copies (>75% 3-gram
 * Jaccard similarity), applying a +12 Consensus Boost and capping each domain
 * at max 2 results to preserve source diversity.
 */
export function deduplicateAndScore(
  candidates: CandidateDocument[],
  keywords: string[],
  mutedDomains: string[],
): {
  scored: ScoredDocument[];
  mergedCount: number;
} {
  // Step 1: URL normalization & blocklist filtering
  const urlDeduplicated: Array<CandidateDocument & {shingles: Set<string>}> = [];
  const seenUrls = new Set<string>();

  for (const item of candidates) {
    const {normalized, domain} = normalizeUrl(item.url);
    if (isDomainBlocked(domain, mutedDomains)) continue;
    if (seenUrls.has(normalized)) continue;
    seenUrls.add(normalized);

    urlDeduplicated.push({
      ...item,
      url: normalized,
      domain,
      shingles: build3GramShingles(`${item.title} ${item.content}`),
    });
  }

  // Step 2: Semantic 3-gram Jaccard deduplication (>75% similarity merges & grants Consensus Boost)
  const clusters: Array<{
    primary: CandidateDocument & {shingles: Set<string>};
    mergedDomains: Set<string>;
    consensusCount: number;
  }> = [];

  let mergedCount = 0;

  for (const doc of urlDeduplicated) {
    let matchedCluster: (typeof clusters)[number] | null = null;

    for (const cluster of clusters) {
      const sim = jaccardSimilarity(doc.shingles, cluster.primary.shingles);
      if (sim > 0.75) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      mergedCount++;
      matchedCluster.consensusCount++;
      matchedCluster.mergedDomains.add(doc.domain);

      // Upgrade cluster primary if the duplicate has richer content or higher trust
      const currentScore = TRUST_WEIGHTS[matchedCluster.primary.trust];
      const nextScore = TRUST_WEIGHTS[doc.trust];
      if (
        doc.content.length > matchedCluster.primary.content.length * 1.25 ||
        nextScore > currentScore
      ) {
        matchedCluster.primary = doc;
      }
    } else {
      clusters.push({
        primary: doc,
        mergedDomains: new Set([doc.domain]),
        consensusCount: 1,
      });
    }
  }

  // Step 3: Multi-factor scoring
  const now = Date.now();
  const scoredAll: ScoredDocument[] = clusters.map((cluster) => {
    const doc = cluster.primary;
    const titleLower = doc.title.toLowerCase();
    const bodyLower = doc.content.toLowerCase();

    let keywordScore = 0;
    for (const kw of keywords) {
      if (titleLower.includes(kw)) keywordScore += 8;
      if (bodyLower.includes(kw)) keywordScore += 2;
    }

    const trustBonus = TRUST_WEIGHTS[doc.trust] ?? 1;
    const consensusBoost = cluster.consensusCount > 1 ? 12 : 0;

    let freshnessBonus = 0;
    if (doc.publishedAt) {
      const ts = Date.parse(doc.publishedAt);
      if (!Number.isNaN(ts)) {
        const ageDays = Math.max(0, (now - ts) / (1000 * 60 * 60 * 24));
        if (ageDays <= 7) freshnessBonus = 4;
        else if (ageDays <= 30) freshnessBonus = 2;
        else if (ageDays <= 180) freshnessBonus = 1;
      }
    }

    const extractionBonus =
      doc.extractionTier === 'readability' || doc.extractionTier === 'jina'
        ? 3
        : doc.extractionTier === 'api'
          ? 2
          : 0;

    const score = Number(
      (keywordScore + trustBonus + consensusBoost + freshnessBonus + extractionBonus).toFixed(1),
    );

    return {
      id: doc.id,
      title: doc.title,
      url: doc.url,
      domain: doc.domain,
      sourceId: doc.sourceId,
      sourceName: doc.sourceName,
      pathway: doc.pathway,
      trust: doc.trust,
      transport: doc.transport,
      extractionTier: doc.extractionTier,
      content: doc.content,
      rawChars: doc.rawChars,
      publishedAt: doc.publishedAt,
      score,
      consensusCount: cluster.consensusCount,
      mergedDomains: Array.from(cluster.mergedDomains),
    };
  });

  scoredAll.sort((a, b) => b.score - a.score);

  // Step 4: Diversity Cap (max 2 results per domain)
  const domainCounts = new Map<string, number>();
  const diverse: ScoredDocument[] = [];
  for (const item of scoredAll) {
    const count = domainCounts.get(item.domain) ?? 0;
    if (count >= 2) continue;
    domainCounts.set(item.domain, count + 1);
    diverse.push(item);
  }

  return {
    scored: diverse,
    mergedCount,
  };
}
