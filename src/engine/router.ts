/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Contextual Router & Multi-Hop Query Decomposition.
 * Runs 100% locally using regex, stopword filtering, contextual synonym
 * expansion, and weighted pathway classification across 13 pathways.
 */

import type {PathwayId, RouterDecision} from '../types/contextEngine';

const ALL_PATHWAYS: readonly PathwayId[] = [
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
];

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'about',
  'how', 'what', 'why', 'when', 'where', 'which', 'who', 'and', 'or',
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah',
]);

interface ContextualSynonymRule {
  token: RegExp;
  expansion: string;
  companions: RegExp;
}

const CONTEXTUAL_SYNONYMS: readonly ContextualSynonymRule[] = [
  {
    token: /\bml\b/i,
    expansion: 'machine learning',
    companions: /\b(model|dataset|ai|python|pytorch|tensorflow|neural|training|inference|classifier)\b/i,
  },
  {
    token: /\bllm\b/i,
    expansion: 'large language model',
    companions: /\b(prompt|token|rag|ai|agent|context|benchmark|gpt|claude|gemini|weights)\b/i,
  },
  {
    token: /\brag\b/i,
    expansion: 'retrieval augmented generation',
    companions: /\b(vector|embedding|llm|search|chunk|grounding|citation|database)\b/i,
  },
  {
    token: /\bk8s\b/i,
    expansion: 'kubernetes',
    companions: /\b(pod|cluster|docker|helm|container|deployment|ingress|node)\b/i,
  },
  {
    token: /\bts\b/i,
    expansion: 'typescript',
    companions: /\b(react|vite|node|javascript|compiler|type|interface|eslint)\b/i,
  },
];

const PATHWAY_PATTERNS: Record<PathwayId, Array<[RegExp, number]>> = {
  definition: [
    [/\b(what is|define|definition|meaning of|explain|overview|who is|apa itu|pengertian|definisi)\b/i, 6],
    [/\b(encyclopedia|etymology|history of|wikipedia|concept)\b/i, 4],
  ],
  code: [
    [/\b(error|exception|stacktrace|bug|debug|typescript|javascript|python|rust|react|vite|worker|api|regex|sql|css|html|git|docker|linux|bash)\b/i, 5],
    [/\b(implement|snippet|function|async|await|fetch|cors|algorithm|architecture|github|stackoverflow)\b/i, 4],
  ],
  academic: [
    [/\b(paper|study|studies|journal|peer-reviewed|research|arxiv|pubmed|doi|meta-analysis|citation|literature|benchmark|theorem|experiment)\b/i, 6],
    [/\b(transformer|neural|quantum|genomic|clinical study|empirical|methodology)\b/i, 4],
  ],
  opinion: [
    [/\b(opinion|debate|pros and cons|worth it|should i|experience|thoughts|reddit|hacker news|discussion|policy analysis|think tank)\b/i, 5],
    [/\b(best practices|trade-off|tradeoff|comparison|critique)\b/i, 3],
  ],
  web: [
    [/\b(official|website|guide|tutorial|documentation|docs|how to|overview)\b/i, 2],
  ],
  news: [
    [/\b(latest|today|2025|2026|breaking|news|announcement|release|released|update|recent|report|headline)\b/i, 5],
    [/\b(election|summit|policy|market|launch|acquisition)\b/i, 3],
  ],
  package: [
    [/\b(npm|pypi|pip|cargo|crates|gem|packagist|docker image|library|package|module|sdk|dependency|version|install)\b/i, 7],
  ],
  stats: [
    [/\b(gdp|population|inflation|statistics|dataset|open data|census|world bank|rate|percentage|growth|emissions|metric|data)\b/i, 6],
  ],
  health: [
    [/\b(symptom|treatment|clinical trial|drug|fda|who|cdc|nih|vaccine|disease|diagnosis|dosage|medicine|health|medical)\b/i, 7],
  ],
  legal: [
    [/\b(law|regulation|statute|court|case law|gdpr|compliance|license|apache|copyright|patent|federal register|act|constitutional)\b/i, 7],
  ],
  factcheck: [
    [/\b(fact check|factcheck|hoax|misinformation|debunk|is it true|rumor|claim|verified|snopes|politifact|cekfakta)\b/i, 8],
  ],
  books: [
    [/\b(book|author|isbn|novel|textbook|gutenberg|archive|monograph|edition|publisher|library)\b/i, 7],
  ],
  geo: [
    [/\b(earthquake|usgs|coordinates|latitude|longitude|map|city|country|population of|capital of|climate|volcano|bmkg|weather)\b/i, 6],
  ],
};

/**
 * Splits comparative or dual-topic queries into at most 2 parallel sub-queries.
 */
export function splitMultiHopQuery(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Pattern 1: "compare X and Y" / "bandingkan X dan Y" / "difference between X and Y"
  const compareMatch = trimmed.match(
    /^(?:compare|comparison of|difference between|differences between|bandingkan|perbedaan)\s+(.+?)\s+(?:and|vs\.?|versus|with|dan|dengan)\s+(.+)$/i,
  );
  if (compareMatch && compareMatch[1] && compareMatch[2]) {
    return [compareMatch[1].trim(), compareMatch[2].trim()];
  }

  // Pattern 2: "X vs Y" / "X versus Y"
  const vsMatch = trimmed.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i);
  if (vsMatch && vsMatch[1].length >= 2 && vsMatch[2].length >= 2) {
    return [vsMatch[1].trim(), vsMatch[2].trim()];
  }

  // Pattern 3: "X and its impact on Y" / "X dan dampaknya pada Y"
  const impactMatch = trimmed.match(
    /^(.+?)\s+(?:and (?:its|the) impact on|dan dampaknya (?:terhadap|pada))\s+(.+)$/i,
  );
  if (impactMatch && impactMatch[1] && impactMatch[2]) {
    return [impactMatch[1].trim(), `${impactMatch[1].trim()} ${impactMatch[2].trim()}`];
  }

  return [trimmed];
}

/**
 * Applies contextual synonym expansion only when disambiguating companion words appear.
 */
export function expandQuerySynonyms(query: string): {
  expandedQuery: string;
  expandedTerms: string[];
} {
  let expandedQuery = query.trim();
  const expandedTerms: string[] = [];

  for (const rule of CONTEXTUAL_SYNONYMS) {
    if (rule.token.test(expandedQuery) && rule.companions.test(expandedQuery)) {
      if (!expandedQuery.toLowerCase().includes(rule.expansion)) {
        expandedQuery = `${expandedQuery} ${rule.expansion}`;
        expandedTerms.push(rule.expansion);
      }
    }
  }

  return {expandedQuery, expandedTerms};
}

/**
 * Extracts significant search keywords (excluding stopwords) for relevance scoring.
 */
export function extractKeywords(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
        .split(/\s+/)
        .filter((token) => token.length >= 2 && !STOPWORDS.has(token)),
    ),
  );
}

/**
 * Routes a user or AI-agent query to 1–2 optimal pathways (Hybrid Mode when
 * the runner-up scores >= 60% of the top pathway) and optional sub-queries.
 */
export function routeQuery(rawQuery: string, explicitPathways?: PathwayId[]): RouterDecision {
  const normalizedQuery = rawQuery.trim().replace(/\s+/g, ' ');
  const subQueries = splitMultiHopQuery(normalizedQuery);
  const {expandedQuery, expandedTerms} = expandQuerySynonyms(normalizedQuery);

  const scores = Object.fromEntries(ALL_PATHWAYS.map((p) => [p, 0])) as Record<PathwayId, number>;
  scores.web = 2; // Baseline web fallback score

  for (const pathway of ALL_PATHWAYS) {
    for (const [pattern, weight] of PATHWAY_PATTERNS[pathway]) {
      if (pattern.test(expandedQuery)) {
        scores[pathway] += weight;
      }
    }
  }

  if (explicitPathways && explicitPathways.length > 0) {
    const primary = explicitPathways[0];
    const secondary = explicitPathways[1] ?? null;
    return {
      originalQuery: rawQuery,
      normalizedQuery,
      subQueries,
      isMultiHop: subQueries.length > 1,
      expandedTerms,
      primaryPathway: primary,
      secondaryPathway: secondary,
      isHybrid: Boolean(secondary),
      activePathways: explicitPathways.slice(0, 3),
      pathwayScores: scores,
      explicitOverride: true,
    };
  }

  const ranked = [...ALL_PATHWAYS].sort((a, b) => scores[b] - scores[a]);
  const primaryPathway = ranked[0] ?? 'web';
  const runnerUp = ranked[1] ?? null;

  const topScore = scores[primaryPathway];
  const runnerUpScore = runnerUp ? scores[runnerUp] : 0;
  const isHybrid = Boolean(
    runnerUp && topScore > 0 && runnerUpScore > 0 && runnerUpScore >= topScore * 0.6,
  );

  const activePathways: PathwayId[] = isHybrid && runnerUp
    ? [primaryPathway, runnerUp]
    : [primaryPathway];

  if (!activePathways.includes('web') && topScore < 5) {
    activePathways.push('web');
  }

  return {
    originalQuery: rawQuery,
    normalizedQuery,
    subQueries,
    isMultiHop: subQueries.length > 1,
    expandedTerms,
    primaryPathway,
    secondaryPathway: isHybrid ? runnerUp : null,
    isHybrid,
    activePathways,
    pathwayScores: scores,
    explicitOverride: false,
  };
}
