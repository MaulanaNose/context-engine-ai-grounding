/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Layered Network Dispatcher, Circuit Breaker, Auto-Downgrade CORS,
 * Public Proxy Pool Rotation, Source Adapters, and 3-Tier Deep Read Fetch.
 */

import {PUBLIC_CORS_PROXY_POOL} from '../sources/catalogData';
import {getByPath} from '../sources/registry';
import type {
  EngineHealthEntry,
  SearchOptions,
  SourceDefinition,
  TransportMethod,
} from '../types/contextEngine';
import type {CandidateDocument} from './dedupAndScore';
import {
  extractReadableMarkdown,
  parseHtmlSearchResults,
  parseRssOrAtom,
  stripHtmlTags,
} from './readability';

interface CircuitState {
  sourceId: string;
  sourceName: string;
  failures: number;
  cooldownUntil: number;
  downgradedToProxy: boolean;
  lastLatencyMs?: number;
  lastError?: string;
}

const circuitRegistry = new Map<string, CircuitState>();
const proxyCooldowns = new Map<string, number>();

export function isCircuitOpen(sourceId: string): boolean {
  const entry = circuitRegistry.get(sourceId);
  if (!entry) return false;
  return Date.now() < entry.cooldownUntil;
}

export function recordSourceSuccess(
  source: SourceDefinition,
  latencyMs: number,
  downgraded = false,
): void {
  circuitRegistry.set(source.id, {
    sourceId: source.id,
    sourceName: source.name,
    failures: 0,
    cooldownUntil: 0,
    downgradedToProxy: downgraded,
    lastLatencyMs: latencyMs,
  });
}

export function recordSourceFailure(
  source: SourceDefinition,
  errorMsg: string,
  downgraded = false,
): void {
  const prev = circuitRegistry.get(source.id);
  const failures = (prev?.failures ?? 0) + 1;
  // Exponential backoff starting at 60s, capped at 5 minutes (300s)
  const backoffMs = Math.min(300_000, 60_000 * Math.pow(2, Math.max(0, failures - 1)));
  circuitRegistry.set(source.id, {
    sourceId: source.id,
    sourceName: source.name,
    failures,
    cooldownUntil: failures >= 2 ? Date.now() + backoffMs : 0,
    downgradedToProxy: downgraded || Boolean(prev?.downgradedToProxy),
    lastError: errorMsg,
  });
}

export function getCircuitHealthSnapshot(): EngineHealthEntry[] {
  const now = Date.now();
  return Array.from(circuitRegistry.values()).map((entry) => ({
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    status:
      now < entry.cooldownUntil
        ? 'circuit-open'
        : entry.failures > 0 || entry.downgradedToProxy
          ? 'degraded'
          : 'healthy',
    failures: entry.failures,
    cooldownUntil: entry.cooldownUntil,
    downgradedToProxy: entry.downgradedToProxy,
    lastLatencyMs: entry.lastLatencyMs,
    lastError: entry.lastError,
  }));
}

interface FetchTextResult {
  text: string;
  transport: TransportMethod;
  latencyMs: number;
  downgraded: boolean;
}

/**
 * Fetches a target URL using:
 * 1. Native CORS (if `native: true` and not auto-downgraded)
 * 2. User BYOP Worker (if configured)
 * 3. Optional local Express `/api/proxy`
 * 4. Rotating Public CORS Proxy Pool with per-proxy cooldowns
 */
async function fetchWithLayeredTransport(
  targetUrl: string,
  source: SourceDefinition,
  options: SearchOptions,
  timeoutMs = 3000,
): Promise<FetchTextResult> {
  const start = performance.now();
  const circuit = circuitRegistry.get(source.id);
  let downgraded = Boolean(circuit?.downgradedToProxy);

  const customHeaders: Record<string, string> = {...(source.headers ?? {})};
  // Inject API compliance identity header for Wikimedia and MusicBrainz
  if (
    targetUrl.includes('wikipedia.org') ||
    targetUrl.includes('wiktionary.org') ||
    targetUrl.includes('wikidata.org') ||
    targetUrl.includes('wikinews.org') ||
    targetUrl.includes('wikibooks.org') ||
    targetUrl.includes('wikiquote.org') ||
    targetUrl.includes('wikisource.org') ||
    targetUrl.includes('wikivoyage.org') ||
    targetUrl.includes('wikiversity.org') ||
    targetUrl.includes('musicbrainz.org')
  ) {
    customHeaders['Api-User-Agent'] = 'ContextEngine/1.0 (+https://github.com/context-engine)';
  }

  const isNodeServer =
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined';

  // Layer A: Direct Native CORS (or direct server-side fetch in Node MCP runtime)
  if ((source.native && !downgraded) || isNodeServer) {
    try {
      const parsedTarget = new URL(targetUrl);
      if (parsedTarget.protocol !== 'https:' && parsedTarget.protocol !== 'http:') {
        throw new Error('Blocked unsupported URL scheme.');
      }
      if (isNodeServer && !customHeaders['User-Agent']) {
        customHeaders['User-Agent'] = 'ContextEngine-MCP/1.0 (+https://github.com/context-engine)';
      }

      const response = await fetch(targetUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
        headers: Object.keys(customHeaders).length > 0 ? customHeaders : undefined,
      });
      if (response.ok) {
        const text = await response.text();
        return {
          text,
          transport: 'native-cors',
          latencyMs: Math.round(performance.now() - start),
          downgraded: false,
        };
      }
      throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      if (isNodeServer) {
        throw err instanceof Error ? err : new Error('Server fetch failed');
      }
      // Auto-Downgrade CORS: TypeError or CORS block transitions temporarily to proxy
      if (err instanceof TypeError || String(err).toLowerCase().includes('fetch')) {
        downgraded = true;
      }
    }
  }

  // Layer B: User BYOP Proxy
  if (options.byopUrl && options.byopUrl.trim()) {
    try {
      const base = options.byopUrl.trim();
      const sep = base.includes('?') ? '&' : '?';
      const byopTarget = `${base}${sep}url=${encodeURIComponent(targetUrl)}`;
      const response = await fetch(byopTarget, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs + 1000),
      });
      if (response.ok) {
        const text = await response.text();
        return {
          text,
          transport: 'byop-proxy',
          latencyMs: Math.round(performance.now() - start),
          downgraded,
        };
      }
    } catch {
      // Fall through to local/public proxy pool
    }
  }

  // Layer C: Optional local Express /api/proxy (when enabled in preview/dev)
  if (options.useLocalProxy !== false && typeof self !== 'undefined') {
    try {
      const origin = self.location?.origin;
      if (origin && origin.startsWith('http')) {
        const localUrl = `${origin}/api/proxy?url=${encodeURIComponent(targetUrl)}`;
        const response = await fetch(localUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs + 1500),
        });
        if (response.ok && response.headers.has('x-proxied-status')) {
          const text = await response.text();
          return {
            text,
            transport: 'local-proxy',
            latencyMs: Math.round(performance.now() - start),
            downgraded,
          };
        }
      }
    } catch {
      // Fall through to public proxy pool
    }
  }

  // Layer D: Public CORS Proxy Pool rotation with cooldown tracking
  const now = Date.now();
  for (const proxy of PUBLIC_CORS_PROXY_POOL) {
    const cooldownUntil = proxyCooldowns.get(proxy.id) ?? 0;
    if (now < cooldownUntil) continue;

    try {
      const proxiedUrl = `${proxy.prefix}${encodeURIComponent(targetUrl)}`;
      const response = await fetch(proxiedUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs + 1500),
      });
      if (!response.ok) {
        proxyCooldowns.set(proxy.id, now + proxy.cooldownMs);
        continue;
      }
      const rawText = await response.text();
      if (proxy.mode === 'allorigins-json') {
        const parsed = JSON.parse(rawText) as {contents?: string};
        if (parsed.contents) {
          return {
            text: parsed.contents,
            transport: 'public-proxy',
            latencyMs: Math.round(performance.now() - start),
            downgraded,
          };
        }
      }
      return {
        text: rawText,
        transport: 'public-proxy',
        latencyMs: Math.round(performance.now() - start),
        downgraded,
      };
    } catch {
      proxyCooldowns.set(proxy.id, now + proxy.cooldownMs);
    }
  }

  throw new Error(`All network transports failed for ${source.id}`);
}

function buildSourceEndpointUrl(source: SourceDefinition, query: string, options: SearchOptions): string {
  const q = encodeURIComponent(query);
  switch (source.adapter) {
    case 'ddg-html':
      return `${source.arg}?q=${q}`;
    case 'ddg-ia':
      return `${source.arg}?q=${q}&format=json&no_html=1&skip_disambig=1`;
    case 'brave-html':
      return `${source.arg}?q=${q}`;
    case 'mojeek-html':
      return `${source.arg}?q=${q}`;
    case 'searxng':
      return `${source.arg}?q=${q}&format=json`;
    case 'marginalia':
      return `${source.arg}${q}?count=8`;
    case 'openserp':
      return `${(options.openSerpUrl || source.arg).replace(/\/$/, '')}?text=${q}&limit=8`;
    case 'factcheck':
      return `${source.arg}?query=${q}&pageSize=6`;
    case 'gdelt':
      return `${source.arg}?query=${q}&mode=artlist&maxrecords=6&format=json`;
    case 'wikipedia':
    case 'wiktionary':
    case 'wikimedia-sister':
      return `${source.arg}?action=query&list=search&srsearch=${q}&srlimit=4&format=json&origin=*`;
    case 'wikidata':
      return `${source.arg}?action=wbsearchentities&search=${q}&language=en&limit=5&format=json&origin=*`;
    case 'openlibrary':
      return `${source.arg}?q=${q}&limit=5`;
    case 'archive':
      return `${source.arg}?q=${q}&output=json&rows=5&fl[]=identifier,title,description,date`;
    case 'gutendex':
      return `${source.arg}?search=${q}`;
    case 'googlebooks':
      return `${source.arg}?q=${q}&maxResults=5`;
    case 'openalex':
      return `${source.arg}?search=${q}&per-page=5&select=id,doi,title,publication_year,cited_by_count,abstract_inverted_index,primary_location`;
    case 'semanticscholar':
      return `${source.arg}?query=${q}&limit=5&fields=title,abstract,year,url,citationCount`;
    case 'crossref':
      return `${source.arg}?query=${q}&rows=5`;
    case 'pubmed':
      return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${q}&retmax=5&retmode=json`;
    case 'europepmc':
      return `${source.arg}?query=${q}&format=json&pageSize=5&resultType=core`;
    case 'arxiv':
      return `${source.arg}?search_query=all:${q}&start=0&max_results=5`;
    case 'doaj':
      return `${source.arg}${q}?pageSize=5`;
    case 'worldbank':
      return `${source.arg}?format=json&per_page=8`;
    case 'who':
      return `${source.arg}?$top=8&$filter=contains(IndicatorName,'${query.replace(/'/g, '')}')`;
    case 'restcountries':
      return `${source.arg}${q}`;
    case 'clinicaltrials':
      return `${source.arg}?query.term=${q}&pageSize=5`;
    case 'openfda':
      return `${source.arg}?search=${q}&limit=4`;
    case 'stackexchange':
      return `${source.arg}&q=${q}&order=desc&sort=relevance&pagesize=5&filter=withbody`;
    case 'github':
      return `${source.arg}?q=${q}&sort=stars&order=desc&per_page=5`;
    case 'gitlab':
      return `${source.arg}?search=${q}&order_by=star_count&per_page=5`;
    case 'hn':
      return `${source.arg}?query=${q}&hitsPerPage=6`;
    case 'reddit':
      return `${source.arg}?q=${q}&limit=6&sort=relevance`;
    case 'devto':
      return `${source.arg}?tag=${encodeURIComponent(query.split(/\s+/)[0] || 'programming')}&per_page=5`;
    case 'npm':
      return `${source.arg}?text=${q}&size=5`;
    case 'pypi':
      return `${source.arg}${encodeURIComponent(query.split(/\s+/)[0] || 'requests')}/json`;
    case 'crates':
      return `${source.arg}?q=${q}&per_page=5`;
    case 'rubygems':
      return `${source.arg}?query=${q}`;
    case 'packagist':
      return `${source.arg}?q=${q}`;
    case 'dockerhub':
      return `${source.arg}?query=${q}&page_size=5`;
    case 'nominatim':
      return `${source.arg}?q=${q}&format=json&limit=5`;
    case 'usgs':
      return `${source.arg}?format=geojson&limit=6&minmagnitude=4.5`;
    case 'nasa-images':
      return `${source.arg}?q=${q}&media_type=image`;
    case 'spaceflight':
      return `${source.arg}?search=${q}&limit=5`;
    case 'datamuse':
      return `${source.arg}?ml=${q}&max=8`;
    case 'dictionary':
      return `${source.arg}${encodeURIComponent(query.split(/\s+/)[0] || 'context')}`;
    case 'courtlistener':
      return `${source.arg}?q=${q}`;
    case 'federalregister':
      return `${source.arg}?conditions[term]=${q}&per_page=5`;
    case 'ckan':
      return `${source.arg}?q=${q}&rows=5`;
    case 'socrata':
      return `${source.arg}?q=${q}&limit=5`;
    case 'json-map':
      return source.arg.includes('{query}') ? source.arg.replace('{query}', q) : source.arg;
    default:
      return source.arg;
  }
}

/**
 * Reconstructs an abstract string from OpenAlex's inverted index structure.
 */
function reconstructOpenAlexAbstract(inv: Record<string, number[]> | undefined): string {
  if (!inv) return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(inv)) {
    for (const pos of positions) {
      words[pos] = word;
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 1100);
}

/**
 * Queries a single source definition, normalizes its output into CandidateDocuments,
 * and updates circuit-breaker health telemetry.
 */
export async function querySingleSource(
  source: SourceDefinition,
  query: string,
  keywords: string[],
  options: SearchOptions,
  timeoutMs = 3000,
): Promise<CandidateDocument[]> {
  if (isCircuitOpen(source.id)) {
    return [];
  }

  const endpoint = buildSourceEndpointUrl(source, query, options);

  try {
    const res = await fetchWithLayeredTransport(endpoint, source, options, timeoutMs);
    const docs = parseSourceResponse(source, res.text, res.transport, query, keywords);
    recordSourceSuccess(source, res.latencyMs, res.downgraded);
    return docs;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    recordSourceFailure(source, message);
    return [];
  }
}

function makeDoc(
  source: SourceDefinition,
  transport: TransportMethod,
  extractionTier: CandidateDocument['extractionTier'],
  title: string,
  url: string,
  content: string,
  rawChars: number,
  publishedAt?: string,
): CandidateDocument {
  let domain = 'unknown';
  try {
    domain = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    domain = source.id;
  }
  return {
    id: `${source.id}_${Math.random().toString(36).slice(2, 9)}`,
    title: title.trim() || source.name,
    url,
    domain,
    sourceId: source.id,
    sourceName: source.name,
    pathway: source.cat,
    trust: source.trust,
    transport,
    extractionTier,
    content: content.trim(),
    rawChars: Math.max(rawChars, content.length),
    publishedAt,
  };
}

function parseSourceResponse(
  source: SourceDefinition,
  rawText: string,
  transport: TransportMethod,
  query: string,
  keywords: string[],
): CandidateDocument[] {
  const rawChars = rawText.length;

  // HTML Search Engines
  if (
    source.adapter === 'ddg-html' ||
    source.adapter === 'brave-html' ||
    source.adapter === 'mojeek-html'
  ) {
    const hits = parseHtmlSearchResults(rawText, source.adapter);
    return hits.map((h) =>
      makeDoc(source, transport, 'snippet', h.title, h.url, h.snippet, rawChars, h.publishedAt),
    );
  }

  // RSS / Atom Feeds & arXiv Atom XML
  if (source.adapter === 'rss' || source.adapter === 'arxiv') {
    const hits = parseRssOrAtom(rawText, source.adapter === 'arxiv' ? [] : keywords);
    return hits.map((h) =>
      makeDoc(
        source,
        transport,
        source.adapter === 'arxiv' ? 'api' : 'snippet',
        h.title,
        h.url,
        h.snippet,
        rawChars,
        h.publishedAt,
      ),
    );
  }

  // JSON Adapters
  let json: any;
  try {
    json = JSON.parse(rawText);
  } catch {
    return [];
  }

  switch (source.adapter) {
    case 'ddg-ia': {
      const docs: CandidateDocument[] = [];
      if (json.AbstractText && json.AbstractURL) {
        docs.push(
          makeDoc(
            source,
            transport,
            'api',
            json.Heading || query,
            json.AbstractURL,
            json.AbstractText,
            rawChars,
          ),
        );
      }
      if (Array.isArray(json.RelatedTopics)) {
        for (const topic of json.RelatedTopics.slice(0, 3)) {
          if (topic?.Text && topic?.FirstURL) {
            docs.push(
              makeDoc(
                source,
                transport,
                'api',
                topic.Text.split(' - ')[0] || query,
                topic.FirstURL,
                topic.Text,
                rawChars,
              ),
            );
          }
        }
      }
      return docs;
    }

    case 'searxng': {
      const results = Array.isArray(json.results) ? json.results.slice(0, 6) : [];
      return results
        .filter((r: any) => r?.url && r?.title)
        .map((r: any) =>
          makeDoc(
            source,
            transport,
            'snippet',
            r.title,
            r.url,
            r.content || r.title,
            rawChars,
            r.publishedDate,
          ),
        );
    }

    case 'marginalia': {
      const results = Array.isArray(json.results) ? json.results.slice(0, 5) : [];
      return results
        .filter((r: any) => r?.url && r?.title)
        .map((r: any) =>
          makeDoc(source, transport, 'snippet', r.title, r.url, r.description || r.title, rawChars),
        );
    }

    case 'gdelt': {
      const articles = Array.isArray(json.articles) ? json.articles.slice(0, 5) : [];
      return articles
        .filter((a: any) => a?.url && a?.title)
        .map((a: any) =>
          makeDoc(
            source,
            transport,
            'snippet',
            a.title,
            a.url,
            `Published by ${a.domain || 'News Source'} (${a.language || 'en'}). Topic match for "${query}".`,
            rawChars,
            a.seendate,
          ),
        );
    }

    case 'factcheck': {
      const claims = Array.isArray(json.claims) ? json.claims.slice(0, 5) : [];
      return claims.map((c: any) => {
        const review = c.claimReview?.[0];
        const url = review?.url || 'https://toolbox.google.com/factcheck/explorer';
        const verdict = review?.textualRating ? `Verdict: ${review.textualRating}. ` : '';
        const publisher = review?.publisher?.name || 'Fact Checker';
        return makeDoc(
          source,
          transport,
          'api',
          c.text || query,
          url,
          `${verdict}Reviewed by ${publisher}. Claim: ${c.text || ''}`,
          rawChars,
          c.claimDate,
        );
      });
    }

    case 'wikipedia':
    case 'wiktionary':
    case 'wikimedia-sister': {
      const items = Array.isArray(json?.query?.search) ? json.query.search.slice(0, 4) : [];
      const host = new URL(source.arg).origin;
      return items.map((item: any) => {
        const pageUrl = `${host}/wiki/${encodeURIComponent(String(item.title).replace(/ /g, '_'))}`;
        const snippet = stripHtmlTags(String(item.snippet || item.title));
        return makeDoc(source, transport, 'api', item.title, pageUrl, snippet, rawChars, item.timestamp);
      });
    }

    case 'wikidata': {
      const items = Array.isArray(json?.search) ? json.search.slice(0, 4) : [];
      return items.map((item: any) =>
        makeDoc(
          source,
          transport,
          'api',
          item.label || item.id,
          item.concepturi || `https://www.wikidata.org/wiki/${item.id}`,
          `${item.label}: ${item.description || 'Structured Wikidata entity.'}`,
          rawChars,
        ),
      );
    }

    case 'openlibrary': {
      const docs = Array.isArray(json?.docs) ? json.docs.slice(0, 4) : [];
      return docs.map((d: any) =>
        makeDoc(
          source,
          transport,
          'api',
          d.title,
          `https://openlibrary.org${d.key}`,
          `Author(s): ${(d.author_name || ['Unknown']).join(', ')}. First published: ${d.first_publish_year || 'N/A'}. Subjects: ${(d.subject || []).slice(0, 6).join(', ')}`,
          rawChars,
        ),
      );
    }

    case 'archive': {
      const docs = Array.isArray(json?.response?.docs) ? json.response.docs.slice(0, 4) : [];
      return docs.map((d: any) =>
        makeDoc(
          source,
          transport,
          'api',
          d.title || d.identifier,
          `https://archive.org/details/${d.identifier}`,
          stripHtmlTags(String(d.description || d.title || '')),
          rawChars,
          d.date,
        ),
      );
    }

    case 'gutendex': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((b: any) =>
        makeDoc(
          source,
          transport,
          'api',
          b.title,
          `https://www.gutenberg.org/ebooks/${b.id}`,
          `Authors: ${(b.authors || []).map((a: any) => a.name).join(', ')}. Subjects: ${(b.subjects || []).slice(0, 4).join('; ')}`,
          rawChars,
        ),
      );
    }

    case 'googlebooks': {
      const items = Array.isArray(json?.items) ? json.items.slice(0, 4) : [];
      return items.map((item: any) => {
        const info = item.volumeInfo || {};
        return makeDoc(
          source,
          transport,
          'api',
          info.title || query,
          info.infoLink || 'https://books.google.com',
          info.description || `Authors: ${(info.authors || []).join(', ')} (${info.publishedDate || 'N/A'})`,
          rawChars,
          info.publishedDate,
        );
      });
    }

    case 'openalex': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 5) : [];
      return results.map((w: any) => {
        const abstract = reconstructOpenAlexAbstract(w.abstract_inverted_index);
        const url = w.doi || w.primary_location?.landing_page_url || w.id;
        return makeDoc(
          source,
          transport,
          'api',
          w.title || 'Scholarly Work',
          url,
          abstract || `Published ${w.publication_year || 'N/A'} · Cited by ${w.cited_by_count ?? 0}.`,
          rawChars,
          w.publication_year ? `${w.publication_year}-01-01` : undefined,
        );
      });
    }

    case 'semanticscholar': {
      const data = Array.isArray(json?.data) ? json.data.slice(0, 5) : [];
      return data.map((p: any) =>
        makeDoc(
          source,
          transport,
          'api',
          p.title,
          p.url || `https://www.semanticscholar.org/paper/${p.paperId}`,
          p.abstract || `Published ${p.year || 'N/A'} · Citations: ${p.citationCount ?? 0}.`,
          rawChars,
          p.year ? `${p.year}-01-01` : undefined,
        ),
      );
    }

    case 'crossref': {
      const items = Array.isArray(json?.message?.items) ? json.message.items.slice(0, 4) : [];
      return items.map((item: any) => {
        const title = Array.isArray(item.title) ? item.title[0] : item.title || 'Crossref DOI';
        const abstract = item.abstract ? stripHtmlTags(item.abstract) : `Publisher: ${item.publisher || 'Academic Publisher'}`;
        return makeDoc(
          source,
          transport,
          'api',
          title,
          item.URL || `https://doi.org/${item.DOI}`,
          abstract,
          rawChars,
        );
      });
    }

    case 'europepmc': {
      const items = Array.isArray(json?.resultList?.result) ? json.resultList.result.slice(0, 4) : [];
      return items.map((r: any) =>
        makeDoc(
          source,
          transport,
          'api',
          r.title,
          r.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/` : `https://europepmc.org/article/MED/${r.id}`,
          stripHtmlTags(r.abstractText || `${r.journalTitle || ''} (${r.pubYear || ''})`),
          rawChars,
          r.firstPublicationDate,
        ),
      );
    }

    case 'pubmed': {
      const ids: string[] = Array.isArray(json?.esearchresult?.idlist)
        ? json.esearchresult.idlist.slice(0, 4)
        : [];
      return ids.map((pmid) =>
        makeDoc(
          source,
          transport,
          'api',
          `PubMed Record PMID:${pmid}`,
          `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
          `Indexed biomedical literature entry matching "${query}" on NCBI PubMed (PMID ${pmid}).`,
          rawChars,
        ),
      );
    }

    case 'doaj': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((r: any) => {
        const bib = r.bibjson || {};
        const link = bib.link?.[0]?.url || `https://doaj.org/article/${r.id}`;
        return makeDoc(
          source,
          transport,
          'api',
          bib.title || 'DOAJ Article',
          link,
          bib.abstract || `Journal: ${bib.journal?.title || 'Open Access Journal'} (${bib.year || ''})`,
          rawChars,
        );
      });
    }

    case 'stackexchange': {
      const items = Array.isArray(json?.items) ? json.items.slice(0, 4) : [];
      return items.map((q: any) =>
        makeDoc(
          source,
          transport,
          'api',
          stripHtmlTags(q.title || 'Question'),
          q.link,
          `${stripHtmlTags(q.body || '').slice(0, 900)} (Score: ${q.score}, Answers: ${q.answer_count})`,
          rawChars,
          q.last_activity_date ? new Date(q.last_activity_date * 1000).toISOString() : undefined,
        ),
      );
    }

    case 'github': {
      const items = Array.isArray(json?.items) ? json.items.slice(0, 5) : [];
      return items.map((repo: any) =>
        makeDoc(
          source,
          transport,
          'api',
          repo.full_name,
          repo.html_url,
          `${repo.description || 'GitHub repository.'} Language: ${repo.language || 'Multiple'} · Stars: ${repo.stargazers_count} · License: ${repo.license?.spdx_id || 'N/A'}.`,
          rawChars,
          repo.updated_at,
        ),
      );
    }

    case 'gitlab': {
      const items = Array.isArray(json) ? json.slice(0, 4) : [];
      return items.map((p: any) =>
        makeDoc(
          source,
          transport,
          'api',
          p.path_with_namespace || p.name,
          p.web_url,
          `${p.description || 'GitLab repository.'} Stars: ${p.star_count ?? 0}.`,
          rawChars,
          p.last_activity_at,
        ),
      );
    }

    case 'hn': {
      const hits = Array.isArray(json?.hits) ? json.hits.slice(0, 5) : [];
      return hits
        .filter((h: any) => h.title)
        .map((h: any) =>
          makeDoc(
            source,
            transport,
            'api',
            h.title,
            h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
            `${h.story_text ? stripHtmlTags(h.story_text) : h.title} · Points: ${h.points ?? 0} · Comments: ${h.num_comments ?? 0}`,
            rawChars,
            h.created_at,
          ),
        );
    }

    case 'reddit': {
      const children = Array.isArray(json?.data?.children) ? json.data.children.slice(0, 5) : [];
      return children.map((c: any) => {
        const d = c.data || {};
        return makeDoc(
          source,
          transport,
          'api',
          d.title || 'Reddit Thread',
          `https://www.reddit.com${d.permalink}`,
          `${d.selftext ? d.selftext.slice(0, 800) : d.title} · Subreddit: r/${d.subreddit} · Score: ${d.score}`,
          rawChars,
          d.created_utc ? new Date(d.created_utc * 1000).toISOString() : undefined,
        );
      });
    }

    case 'devto': {
      const articles = Array.isArray(json) ? json.slice(0, 4) : [];
      return articles.map((a: any) =>
        makeDoc(
          source,
          transport,
          'api',
          a.title,
          a.url,
          `${a.description || ''} · Author: ${a.user?.name || 'DEV Author'} · Reactions: ${a.positive_reactions_count ?? 0}`,
          rawChars,
          a.published_at,
        ),
      );
    }

    case 'npm': {
      const objects = Array.isArray(json?.objects) ? json.objects.slice(0, 5) : [];
      return objects.map((o: any) => {
        const pkg = o.package || {};
        return makeDoc(
          source,
          transport,
          'api',
          `${pkg.name}@${pkg.version}`,
          pkg.links?.npm || `https://www.npmjs.com/package/${pkg.name}`,
          `${pkg.description || 'npm package'} · Keywords: ${(pkg.keywords || []).slice(0, 6).join(', ')}`,
          rawChars,
          pkg.date,
        );
      });
    }

    case 'pypi': {
      if (!json?.info) return [];
      const info = json.info;
      return [
        makeDoc(
          source,
          transport,
          'api',
          `${info.name} ${info.version} (PyPI)`,
          info.package_url || `https://pypi.org/project/${info.name}/`,
          `${info.summary || ''} License: ${info.license || 'N/A'} · Requires Python: ${info.requires_python || 'Any'}`,
          rawChars,
        ),
      ];
    }

    case 'crates': {
      const crates = Array.isArray(json?.crates) ? json.crates.slice(0, 5) : [];
      return crates.map((c: any) =>
        makeDoc(
          source,
          transport,
          'api',
          `${c.name} v${c.max_version}`,
          `https://crates.io/crates/${c.id}`,
          `${c.description || 'Rust crate'} · Downloads: ${c.downloads}`,
          rawChars,
          c.updated_at,
        ),
      );
    }

    case 'rubygems': {
      const gems = Array.isArray(json) ? json.slice(0, 4) : [];
      return gems.map((g: any) =>
        makeDoc(
          source,
          transport,
          'api',
          `${g.name} (${g.version})`,
          g.project_uri || `https://rubygems.org/gems/${g.name}`,
          g.info || 'RubyGems package.',
          rawChars,
        ),
      );
    }

    case 'packagist': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((p: any) =>
        makeDoc(
          source,
          transport,
          'api',
          p.name,
          p.url,
          `${p.description || 'Composer package'} · Downloads: ${p.downloads}`,
          rawChars,
        ),
      );
    }

    case 'dockerhub': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((d: any) =>
        makeDoc(
          source,
          transport,
          'api',
          d.repo_name,
          `https://hub.docker.com/r/${d.repo_name}`,
          `${d.short_description || 'Docker container repository.'} · Pulls: ${d.pull_count}`,
          rawChars,
        ),
      );
    }

    case 'nominatim': {
      const places = Array.isArray(json) ? json.slice(0, 4) : [];
      return places.map((p: any) =>
        makeDoc(
          source,
          transport,
          'api',
          p.display_name,
          `https://www.openstreetmap.org/${p.osm_type}/${p.osm_id}`,
          `Coordinates: ${p.lat}, ${p.lon} · Type: ${p.type} (${p.class})`,
          rawChars,
        ),
      );
    }

    case 'usgs': {
      const features = Array.isArray(json?.features) ? json.features.slice(0, 5) : [];
      return features.map((f: any) => {
        const props = f.properties || {};
        return makeDoc(
          source,
          transport,
          'api',
          props.title || 'USGS Earthquake Event',
          props.url || 'https://earthquake.usgs.gov',
          `Magnitude ${props.mag} at ${props.place}. Time: ${new Date(props.time).toISOString()}.`,
          rawChars,
          props.time ? new Date(props.time).toISOString() : undefined,
        );
      });
    }

    case 'spaceflight': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((a: any) =>
        makeDoc(source, transport, 'api', a.title, a.url, a.summary || a.title, rawChars, a.published_at),
      );
    }

    case 'worldbank': {
      const indicators = Array.isArray(json) && Array.isArray(json[1]) ? json[1] : [];
      return indicators
        .filter((ind: any) =>
          keywords.some((kw) => `${ind.name} ${ind.sourceNote || ''}`.toLowerCase().includes(kw)),
        )
        .slice(0, 4)
        .map((ind: any) =>
          makeDoc(
            source,
            transport,
            'api',
            ind.name,
            `https://data.worldbank.org/indicator/${ind.id}`,
            ind.sourceNote || `World Bank statistical indicator ${ind.id}.`,
            rawChars,
          ),
        );
    }

    case 'restcountries': {
      const countries = Array.isArray(json) ? json.slice(0, 3) : [];
      return countries.map((c: any) =>
        makeDoc(
          source,
          transport,
          'api',
          c.name?.common || 'Country Profile',
          c.maps?.openStreetMaps || 'https://restcountries.com',
          `Official: ${c.name?.official}. Capital: ${(c.capital || []).join(', ')}. Population: ${c.population?.toLocaleString()}. Region: ${c.region} (${c.subregion}).`,
          rawChars,
        ),
      );
    }

    case 'clinicaltrials': {
      const studies = Array.isArray(json?.studies) ? json.studies.slice(0, 4) : [];
      return studies.map((s: any) => {
        const idMod = s.protocolSection?.identificationModule || {};
        const statusMod = s.protocolSection?.statusModule || {};
        const descMod = s.protocolSection?.descriptionModule || {};
        return makeDoc(
          source,
          transport,
          'api',
          idMod.briefTitle || idMod.nctId,
          `https://clinicaltrials.gov/study/${idMod.nctId}`,
          `Status: ${statusMod.overallStatus || 'Unknown'}. ${descMod.briefSummary || ''}`.slice(0, 900),
          rawChars,
        );
      });
    }

    case 'openfda': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 3) : [];
      return results.map((r: any) => {
        const brand = r.openfda?.brand_name?.[0] || r.openfda?.generic_name?.[0] || 'FDA Drug Label';
        const purpose = (r.indications_and_usage || r.purpose || ['FDA regulated drug label.'])[0];
        return makeDoc(
          source,
          transport,
          'api',
          brand,
          `https://open.fda.gov`,
          String(purpose).slice(0, 800),
          rawChars,
        );
      });
    }

    case 'dictionary': {
      const entries = Array.isArray(json) ? json.slice(0, 2) : [];
      return entries.map((e: any) => {
        const defs = (e.meanings || [])
          .slice(0, 2)
          .map((m: any) => `(${m.partOfSpeech}) ${m.definitions?.[0]?.definition || ''}`)
          .join(' ');
        return makeDoc(
          source,
          transport,
          'api',
          `Definition: ${e.word}`,
          e.sourceUrls?.[0] || `https://en.wiktionary.org/wiki/${encodeURIComponent(e.word)}`,
          defs,
          rawChars,
        );
      });
    }

    case 'courtlistener': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((c: any) =>
        makeDoc(
          source,
          transport,
          'api',
          c.caseName || 'Court Opinion',
          `https://www.courtlistener.com${c.absolute_url || ''}`,
          `${c.court || ''} (${c.dateFiled || ''}) · ${stripHtmlTags(c.snippet || '')}`,
          rawChars,
          c.dateFiled,
        ),
      );
    }

    case 'federalregister': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((d: any) =>
        makeDoc(
          source,
          transport,
          'api',
          d.title,
          d.html_url,
          d.abstract || `${d.type || 'Notice'} (${d.publication_date || ''})`,
          rawChars,
          d.publication_date,
        ),
      );
    }

    case 'ckan': {
      const results = Array.isArray(json?.result?.results) ? json.result.results.slice(0, 4) : [];
      const origin = new URL(source.arg).origin;
      return results.map((ds: any) =>
        makeDoc(
          source,
          transport,
          'api',
          ds.title || ds.name,
          `${origin}/dataset/${ds.name}`,
          stripHtmlTags(ds.notes || 'Open government dataset.'),
          rawChars,
          ds.metadata_modified,
        ),
      );
    }

    case 'socrata': {
      const results = Array.isArray(json?.results) ? json.results.slice(0, 4) : [];
      return results.map((r: any) =>
        makeDoc(
          source,
          transport,
          'api',
          r.resource?.name || 'Civic Dataset',
          r.permalink || source.arg,
          r.resource?.description || 'Civic open data record.',
          rawChars,
          r.resource?.updatedAt,
        ),
      );
    }

    case 'json-map': {
      if (!source.mapping) return [];
      const root = source.mapping.resultsPath ? getByPath(json, source.mapping.resultsPath) : json;
      const items = Array.isArray(root) ? root.slice(0, 5) : root ? [root] : [];
      return items.map((item) => {
        const title = String(getByPath(item, source.mapping!.titleField) ?? source.name);
        const body = source.mapping!.textFields
          .map((f) => {
            const v = getByPath(item, f);
            return v !== undefined && v !== null ? `**${f}**: ${String(v)}` : '';
          })
          .filter(Boolean)
          .join(' · ');
        const urlFromField = source.mapping!.urlField ? getByPath(item, source.mapping!.urlField) : undefined;
        const resolvedUrl =
          (typeof urlFromField === 'string' && urlFromField.startsWith('http')
            ? urlFromField
            : source.mapping!.urlTemplate) || source.arg;
        return makeDoc(source, transport, 'api', title, resolvedUrl, body || title, rawChars);
      });
    }

    default:
      return [];
  }
}

/**
 * Deep Read Mode (3-Tier Full-Text Fetch) for Top 3 web candidates:
 * Tier 1: Direct/BYOP/Local/Public Proxy + Readability Markdown extraction
 * Tier 2: Jina Reader fallback (https://r.jina.ai/<URL>)
 * Tier 3: Existing snippet preserved with `[Snippet Only]` awareness
 */
export async function enrichTopResultsDeepRead(
  docs: CandidateDocument[],
  options: SearchOptions,
): Promise<CandidateDocument[]> {
  if (options.mode !== 'deep') return docs;

  // Pick top 3 snippet-only web URLs to upgrade into full readable Markdown
  const targets = docs
    .filter((d) => d.extractionTier === 'snippet' && d.url.startsWith('http'))
    .slice(0, 3);

  await Promise.allSettled(
    targets.map(async (doc) => {
      // Tier 1: Fetch HTML via layered proxy & run Readability extractor
      try {
        const syntheticSource: SourceDefinition = {
          id: doc.sourceId,
          name: doc.sourceName,
          cat: doc.pathway,
          trust: doc.trust,
          adapter: 'ddg-html',
          arg: doc.url,
          native: false,
        };
        const htmlResult = await fetchWithLayeredTransport(doc.url, syntheticSource, options, 4500);
        if (htmlResult.text && htmlResult.text.length > 400) {
          const extracted = extractReadableMarkdown(htmlResult.text);
          if (extracted.markdown.length > doc.content.length + 120) {
            doc.content = extracted.markdown;
            doc.rawChars = extracted.rawChars;
            doc.extractionTier = 'readability';
            doc.transport = htmlResult.transport;
            return;
          }
        }
      } catch {
        // Proceed to Tier 2 Jina Reader fallback
      }

      // Tier 2: Jina Reader Markdown extraction fallback
      try {
        const jinaUrl = `https://r.jina.ai/${doc.url}`;
        const jinaRes = await fetch(jinaUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(5000),
          headers: {Accept: 'text/plain'},
        });
        if (jinaRes.ok) {
          const jinaText = (await jinaRes.text()).trim();
          if (jinaText.length > doc.content.length + 100) {
            doc.content = jinaText.slice(0, 14_000);
            doc.rawChars = Math.max(doc.rawChars, jinaText.length);
            doc.extractionTier = 'jina';
            doc.transport = 'jina-reader';
            return;
          }
        }
      } catch {
        // Tier 3: Preserve snippet fallback
      }
    }),
  );

  return docs;
}
