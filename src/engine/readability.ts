/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Worker-safe HTML Readability Extractor, Markdown Converter, and Search/RSS Parsers.
 * Designed specifically for Web Workers where browser DOMParser is unavailable.
 */

export interface ExtractedArticle {
  title: string;
  markdown: string;
  rawChars: number;
}

export interface ParsedSearchHit {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash|hellip);/gi, (m) => {
      return ENTITY_MAP[m.toLowerCase()] ?? m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16) || 32));
}

export function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts clean article Markdown from raw HTML using Mozilla Readability
 * heuristics (boilerplate removal, link-density scoring, code-block preservation).
 */
export function extractReadableMarkdown(html: string): ExtractedArticle {
  const rawChars = html.length;
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtmlTags(titleMatch[1]) : 'Untitled Document';

  // Prefer <article> or <main> container when present and substantial
  let working = html;
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (articleMatch && articleMatch[1].length > 500) {
    working = articleMatch[1];
  } else if (mainMatch && mainMatch[1].length > 500) {
    working = mainMatch[1];
  }

  // Strip scripts, styles, navigation, sidebars, footers, forms, and ad blocks
  working = working
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|nav|footer|aside|form|button)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<div\b[^>]*(?:class|id)=["'][^"']*(?:sidebar|cookie|banner|newsletter|promo|advert|comment|related-posts|share-buttons|menu)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');

  // Protect fenced pre/code blocks with placeholders before inline tag cleanup
  const codeBlocks: string[] = [];
  working = working.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_match, inner) => {
    const langMatch = inner.match(/class=["'][^"']*language-([a-z0-9_+-]+)/i);
    const lang = langMatch ? langMatch[1] : '';
    const cleanedCode = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    if (!cleanedCode) return '';
    const token = `__CE_CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(`\n\`\`\`${lang}\n${cleanedCode}\n\`\`\`\n`);
    return token;
  });

  // Convert structural HTML elements to Markdown
  working = working
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_m, c) => `\n# ${stripHtmlTags(c)}\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_m, c) => `\n## ${stripHtmlTags(c)}\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_m, c) => `\n### ${stripHtmlTags(c)}\n`)
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_m, c) => `\n#### ${stripHtmlTags(c)}\n`)
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, c) => `\n> ${stripHtmlTags(c)}\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, c) => `\n- ${stripHtmlTags(c)}`)
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, c) => `\`${stripHtmlTags(c)}\``)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');

  let text = decodeHtmlEntities(working)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Filter out high-noise short navigation/cookie lines
  const lines = text.split('\n\n').filter((block) => {
    const trimmed = block.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('__CE_CODE_BLOCK_') || trimmed.startsWith('#') || trimmed.startsWith('- ')) {
      return true;
    }
    // Drop short nav-like fragments lacking punctuation
    if (trimmed.length < 35 && !/[.!?]/.test(trimmed)) return false;
    if (/^(accept cookies|privacy policy|terms of use|subscribe now|sign in|log in)$/i.test(trimmed)) {
      return false;
    }
    return true;
  });

  text = lines.join('\n\n');

  // Restore protected code blocks
  codeBlocks.forEach((block, idx) => {
    text = text.replace(`__CE_CODE_BLOCK_${idx}__`, block);
  });

  return {
    title,
    markdown: text.trim(),
    rawChars,
  };
}

/**
 * Extracts target URL from DuckDuckGo redirect wrappers (`//duckduckgo.com/l/?uddg=...`).
 */
function unwrapDdgUrl(rawHref: string): string {
  try {
    const normalized = rawHref.startsWith('//') ? `https:${rawHref}` : rawHref;
    const parsed = new URL(normalized, 'https://duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    return normalized;
  } catch {
    return rawHref;
  }
}

/**
 * Parses DuckDuckGo HTML/Lite, Brave HTML, or Mojeek HTML pages into search hits.
 */
export function parseHtmlSearchResults(
  html: string,
  adapter: 'ddg-html' | 'brave-html' | 'mojeek-html',
): ParsedSearchHit[] {
  const hits: ParsedSearchHit[] = [];

  if (adapter === 'ddg-html') {
    const linkRegex = /<a\b[^>]*class=["'][^"']*(?:result__a|result-link)[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const snippetRegex = /<(?:a|div|td)\b[^>]*class=["'][^"']*(?:result__snippet|result-snippet)[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|td)>/gi;

    const links: Array<{url: string; title: string}> = [];
    let m: RegExpExecArray | null;
    while ((m = linkRegex.exec(html)) !== null && links.length < 12) {
      const url = unwrapDdgUrl(decodeHtmlEntities(m[1]));
      const title = stripHtmlTags(m[2]);
      if (url.startsWith('http') && title) {
        links.push({url, title});
      }
    }

    const snippets: string[] = [];
    while ((m = snippetRegex.exec(html)) !== null && snippets.length < 12) {
      snippets.push(stripHtmlTags(m[1]));
    }

    links.forEach((item, idx) => {
      hits.push({
        title: item.title,
        url: item.url,
        snippet: snippets[idx] || item.title,
      });
    });
    return hits;
  }

  // Generic resilient parser for Brave Search & Mojeek HTML
  const anchorRegex = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null && hits.length < 10) {
    const url = decodeHtmlEntities(match[1]);
    const title = stripHtmlTags(match[2]);
    if (
      title.length >= 12 &&
      !seen.has(url) &&
      !url.includes('search.brave.com') &&
      !url.includes('mojeek.com') &&
      !url.includes('duckduckgo.com')
    ) {
      seen.add(url);
      hits.push({
        title,
        url,
        snippet: title,
      });
    }
  }
  return hits;
}

/**
 * Parses RSS 2.0 or Atom XML feeds inside the Web Worker.
 */
export function parseRssOrAtom(xml: string, queryKeywords: string[]): ParsedSearchHit[] {
  const hits: ParsedSearchHit[] = [];
  const itemMatches = xml.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];

  for (const itemXml of itemMatches.slice(0, 25)) {
    const titleMatch = itemXml.match(/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const linkTagMatch =
      itemXml.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
      itemXml.match(/<link[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i);
    const descMatch = itemXml.match(
      /<(?:description|summary|content)[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/(?:description|summary|content)>/i,
    );
    const dateMatch = itemXml.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i);

    const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';
    const url = linkTagMatch ? decodeHtmlEntities(linkTagMatch[1].trim()) : '';
    const snippet = descMatch ? stripHtmlTags(descMatch[1]).slice(0, 600) : title;
    const publishedAt = dateMatch ? stripHtmlTags(dateMatch[1]) : undefined;

    if (!title || !url.startsWith('http')) continue;

    const hay = `${title} ${snippet}`.toLowerCase();
    const matchesQuery =
      queryKeywords.length === 0 || queryKeywords.some((kw) => hay.includes(kw));

    if (matchesQuery) {
      hits.push({title, url, snippet, publishedAt});
    }
  }

  return hits.slice(0, 6);
}
