/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Syntax-Aware Token-Budget Trimming & Multi-Format Citation Export.
 * Uses a conservative 3.6 chars/token ratio optimal for mixed English and
 * Indonesian text, protects fenced code blocks when truncating, and exports
 * Markdown, XML Grounding (<context>), and Compact JSON.
 */

import type {
  GroundedResult,
  RouterDecision,
  TokenBudget,
} from '../types/contextEngine';
import type {ScoredDocument} from './dedupAndScore';

export const CHARS_PER_TOKEN = 3.6;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}

/**
 * Truncates text at paragraph (`\n\n`) or sentence (`. `) boundaries to stay
 * under `maxChars`, automatically closing any open Markdown code fences (` ``` `)
 * before appending `… [truncated]`.
 */
export function syntaxAwareTrim(
  text: string,
  maxChars: number,
): {trimmed: string; wasTruncated: boolean} {
  if (text.length <= maxChars) {
    return {trimmed: text, wasTruncated: false};
  }

  const reserve = 24;
  const targetLimit = Math.max(80, maxChars - reserve);
  const windowSlice = text.slice(0, targetLimit);

  // Prefer paragraph boundary if it preserves at least 55% of the allowed slice
  let cutIndex = windowSlice.lastIndexOf('\n\n');
  if (cutIndex < targetLimit * 0.55) {
    const sentenceCut = windowSlice.lastIndexOf('. ');
    if (sentenceCut >= targetLimit * 0.45) {
      cutIndex = sentenceCut + 1;
    } else {
      const spaceCut = windowSlice.lastIndexOf(' ');
      cutIndex = spaceCut > 0 ? spaceCut : targetLimit;
    }
  }

  let body = text.slice(0, cutIndex).trimEnd();

  // Code-block protection: check for an unclosed fenced ``` block
  const fenceMatches = body.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    body = `${body}\n\`\`\``;
  }

  return {
    trimmed: `${body}\n… [truncated]`,
    wasTruncated: true,
  };
}

/**
 * Applies token-budget allocation across ranked documents and constructs
 * synchronized Markdown, XML, and Compact JSON exports.
 */
export function applyTokenBudgetAndExport(
  docs: ScoredDocument[],
  budget: TokenBudget,
  router: RouterDecision,
): {
  results: GroundedResult[];
  exports: {markdown: string; xml: string; json: string};
  rawChars: number;
  cleanChars: number;
  rawEstimatedTokens: number;
  cleanTokens: number;
  noiseRemovedPercent: number;
} {
  const results: GroundedResult[] = [];
  let usedTokens = 0;

  // Reserve ~140 tokens for grounding preamble and sources list
  const effectiveBudget = Math.max(400, budget - 140);

  let totalRawChars = 0;
  for (const doc of docs) {
    totalRawChars += Math.max(doc.rawChars, doc.content.length);
  }

  for (const doc of docs) {
    const remainingTokens = effectiveBudget - usedTokens;
    if (remainingTokens < 70 || results.length >= 15) break;

    const fullTokens = estimateTokens(doc.content);
    let finalContent = doc.content;
    let truncated = false;

    if (fullTokens > remainingTokens) {
      // Top result receives generous allowance; marginal results fit remaining budget
      const maxChars = Math.floor(remainingTokens * CHARS_PER_TOKEN);
      const trimmedResult = syntaxAwareTrim(doc.content, maxChars);
      finalContent = trimmedResult.trimmed;
      truncated = trimmedResult.wasTruncated;
    }

    const finalTokens = estimateTokens(finalContent);
    usedTokens += finalTokens;

    results.push({
      citationIndex: results.length + 1,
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
      content: finalContent,
      rawChars: Math.max(doc.rawChars, doc.content.length),
      cleanChars: finalContent.length,
      tokens: finalTokens,
      truncated,
      score: doc.score,
      consensusCount: doc.consensusCount,
      mergedDomains: doc.mergedDomains,
      publishedAt: doc.publishedAt,
    });
  }

  const cleanChars = results.reduce((sum, r) => sum + r.cleanChars, 0);
  const cleanTokens = results.reduce((sum, r) => sum + r.tokens, 0);
  const rawEstimatedTokens = Math.max(cleanTokens, Math.ceil(totalRawChars / CHARS_PER_TOKEN));
  const noiseRemovedPercent =
    rawEstimatedTokens > 0
      ? Math.max(0, Math.min(99, Math.round(((rawEstimatedTokens - cleanTokens) / rawEstimatedTokens) * 100)))
      : 0;

  const exports = {
    markdown: formatMarkdownExport(router, results, cleanTokens, budget),
    xml: formatXmlExport(router, results, cleanTokens, budget),
    json: formatCompactJsonExport(router, results, cleanTokens, budget),
  };

  return {
    results,
    exports,
    rawChars: totalRawChars,
    cleanChars,
    rawEstimatedTokens,
    cleanTokens,
    noiseRemovedPercent,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatMarkdownExport(
  router: RouterDecision,
  results: GroundedResult[],
  cleanTokens: number,
  budget: TokenBudget,
): string {
  if (results.length === 0) {
    return `<!-- No verified grounding context found for "${router.originalQuery}". -->`;
  }

  const header = [
    `<!-- Grounded Context Bundle | Query: "${router.originalQuery}" | Pathways: ${router.activePathways.join(', ')} | Tokens: ~${cleanTokens}/${budget} -->`,
    `Use only the verified evidence below and cite claims inline using [1], [2], [3] matching the Sources section.`,
    '',
  ];

  const blocks = results.map((r) => {
    const snippetTag = r.extractionTier === 'snippet' ? ' [Snippet Only]' : '';
    return `### [${r.citationIndex}] ${r.title}${snippetTag}\n*Source: ${r.sourceName} · Trust: ${r.trust} · URL: ${r.url}*\n\n${r.content}`;
  });

  const sourcesList = results.map(
    (r) => `- [${r.citationIndex}] [${r.title}](${r.url}) — ${r.sourceName} (${r.trust})`,
  );

  return [...header, ...blocks, '', '## Sources', ...sourcesList].join('\n');
}

function formatXmlExport(
  router: RouterDecision,
  results: GroundedResult[],
  cleanTokens: number,
  budget: TokenBudget,
): string {
  const sourceNodes = results
    .map((r) => {
      return [
        `  <source id="${r.citationIndex}" trust="${escapeXml(r.trust)}" pathway="${escapeXml(r.pathway)}" source_name="${escapeXml(r.sourceName)}" url="${escapeXml(r.url)}">`,
        `    <title>${escapeXml(r.title)}</title>`,
        `    <content>${escapeXml(r.content)}</content>`,
        `  </source>`,
      ].join('\n');
    })
    .join('\n');

  return [
    `<context query="${escapeXml(router.originalQuery)}" pathways="${escapeXml(router.activePathways.join(','))}" tokens="${cleanTokens}" budget="${budget}">`,
    `  <instruction>Ground your response in these sources and cite claims inline using [1], [2], etc.</instruction>`,
    sourceNodes,
    `</context>`,
  ].join('\n');
}

function formatCompactJsonExport(
  router: RouterDecision,
  results: GroundedResult[],
  cleanTokens: number,
  budget: TokenBudget,
): string {
  return JSON.stringify(
    {
      query: router.originalQuery,
      pathways: router.activePathways,
      subQueries: router.subQueries,
      tokens: {used: cleanTokens, budget},
      sources: results.map((r) => ({
        citation: r.citationIndex,
        title: r.title,
        url: r.url,
        source: r.sourceName,
        trust: r.trust,
        extraction: r.extractionTier,
        score: r.score,
        content: r.content,
      })),
    },
    null,
    2,
  );
}
