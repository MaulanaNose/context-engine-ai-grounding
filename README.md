# Context Engine — AI Grounding Search (v1.0 Hardened)

**Context Engine** is a client-first meta-search and context-engineering workbench built specifically to supply verified, noise-free grounding context to AI models and LLMs. Unlike conventional search engines that return raw link lists, Context Engine executes retrieval, HTML cleaning, semantic deduplication, multi-factor scoring, and syntax-aware token budgeting inside a non-blocking **Web Worker**, exporting prompt-ready **Markdown**, **XML Grounding (`<context>`)**, or **Compact JSON** with consistent `[1]`, `[2]`, `[3]` citations.

It runs directly in the browser with zero mandatory paid API keys and zero login walls, while allowing AI agents to safely attach new data sources at runtime via a validated, zero-`eval()` **Declarative Source Registry**.

---

## Key Capabilities & Eight Architectural Pillars

1. **Web Worker Pipeline & 3-Tier Clean Text Extraction**
   - **Fast Mode**: Combines search snippets with structured full-text API responses (Wikipedia, Stack Exchange, PubMed, arXiv, GitHub, World Bank).
   - **Deep Read Mode**: Upgrades the top 3 web results using a 3-tier fallback chain:
     1. **Tier 1**: Direct CORS / BYOP / local proxy fetch + worker-safe Readability Markdown extraction.
     2. **Tier 2**: Jina Reader (`https://r.jina.ai/<URL>`) fallback for client-side rendered (SPA) sites.
     3. **Tier 3**: Search snippet fallback marked `[Snippet Only]`.
2. **Syntax-Aware Token-Budget Trimming**
   - Uses a conservative **3.6 characters per token** ratio tuned for multilingual text across selectable budgets (`1,000`, `2,000`, `4,000`, `8,000`, `12,000` tokens).
   - Splits marginal results cleanly at paragraph (`\n\n`) or sentence (`. `) boundaries and automatically closes open fenced Markdown code blocks (```` ``` ````) before appending `… [truncated]`.
3. **Contextual Router & Multi-Hop Query Decomposition**
   - **Sub-Query Splitter**: Decomposes comparative or dual-topic queries (`vs`, `compare`, `difference between`, `and its impact on`) into up to 2 parallel sub-queries.
   - **Contextual Synonym Expansion**: Expands abbreviations only when disambiguating companion terms exist (e.g., `ml` → `machine learning` only alongside terms like `model`, `dataset`, or `python`).
   - **13 Pathways & Hybrid Mode**: Classifies queries across `definition`, `code`, `academic`, `opinion`, `web`, `news`, `package`, `stats`, `health`, `legal`, `factcheck`, `books`, and `geo`. Engages **Hybrid Mode** whenever the runner-up pathway reaches ≥ 60% of the winner's score, and supports explicit API/UI overrides.
4. **Multi-Format Citation Tagging**
   - **Markdown (Default)**: Grounding instruction preamble + `[n]` citations + `## Sources`.
   - **XML Grounding (`<context>`)**: Wraps each entry in `<source id="1" trust="..." url="...">` tags for high-precision citation adherence.
   - **Compact JSON**: Machine-readable payload tailored for agent tool-calling workflows.
5. **Layered Network Fallback, API Compliance & Auto-Downgrade CORS**
   - **Tier 1–4 Dispatch**: Fires 6 primary sources (2.5–3s timeout) → 4 backup sources → proxy rotation → Tier 4 native CORS Safety Net (Wikipedia, Wikidata, HN Algolia, Internet Archive).
   - **Header Compliance**: Automatically injects `Api-User-Agent: ContextEngine/1.0` on Wikimedia and MusicBrainz endpoints.
   - **Circuit Breaker & Auto-Downgrade**: Temporarily downgrades CORS-blocked `native: true` endpoints to proxy transport and applies exponential cooldown backoff (60s–5m) to failing sources.
6. **Semantic Deduplication, Noise Filtering & Multi-Factor Scoring**
   - Strips tracking query parameters (`utm_*`, `fbclid`, `ref`, `gclid`), filters default noise/paywall domains and user-muted domains, merges cross-domain syndication (>75% 3-gram Jaccard similarity on the first 500 characters) with a **Consensus Boost (+12)**, applies weighted title/body/trust/freshness scoring, and enforces a **2-results-per-domain diversity cap**.
7. **Declarative AI Agent Source Attachment (Zero-Eval)**
   - Supports `window.ContextEngine.registerSource(config)`, confirmation-gated `#register=<base64_json>` URL hashes, and `postMessage` / WebMCP bridges using pure JSON `json-map` property mapping with zero `eval()`.
8. **Zero-Install Bookmarklet Companion**
   - Includes a draggable **Context Lookup** bookmarklet to query selected text or active page titles from any website.

---

## Supported Search Engines & 400+ Verified Sources

- **Independent Web Search**: DuckDuckGo HTML, DuckDuckGo Lite, DuckDuckGo Instant Answer, Brave Search Web, Mojeek, 7-instance SearXNG public pool, Marginalia, Google Fact Check Tools, GDELT Project, and optional self-hosted OpenSERP.
- **Reference & Encyclopedia (~252 entries)**: Wikipedia & Wiktionary across 78 languages, Wikimedia sister projects (Wikinews, Wikibooks, Wikiquote, Wikisource, Wikivoyage, Wikiversity across 16 languages), Wikidata, Open Library, Internet Archive, Project Gutenberg, Google Books, Library of Congress, and Europeana.
- **Academic & Scholarly (~35 entries)**: OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC, arXiv, DOAJ, ORCID, DataCite, Zenodo, Figshare, OSF, PLOS, HAL, INSPIRE-HEP, CERN Open Data, ChemRxiv, bioRxiv, medRxiv, CORE, and DBLP.
- **Open Data Portals (~125 entries)**: 50 national/international CKAN portals (`data.go.id`, `catalog.data.gov`, `data.gov.uk`, `data.gov.sg`, `data.europa.eu`, etc.) and 76 Socrata municipal/state portals.
- **Statistics & Health**: World Bank Open Data, WHO Global Health Observatory, REST Countries, ClinicalTrials.gov, CDC, NIH, and OpenFDA.
- **News, Fact-Checking & Policy (~80 feeds)**: Reuters, AP, BBC, The Guardian, NPR, Al Jazeera, DW, France24, NHK, CNA, NYT, Ars Technica, MIT Tech Review, Nature, Science, UN, UNESCO, IMF, OECD, NASA, IFCN fact-checkers (Snopes, PolitiFact, FactCheck.org, Full Fact, AFP Fact Check, CekFakta, BOOM, Africa Check, etc.), think tanks (Brookings, CSIS, RAND, Pew), and AI research blogs.
- **Code, Packages, Geo & Law**: Stack Exchange Network, GitHub, GitLab, Hacker News Algolia, Reddit JSON, Dev.to, Lobsters, npm, PyPI, Crates.io, RubyGems, Packagist, Docker Hub, OpenStreetMap Nominatim, USGS Earthquakes, NASA Images, Spaceflight News, Datamuse, Free Dictionary API, CourtListener, and US Federal Register.

---

## CORS & Proxy Architecture

1. **Bring Your Own Proxy (BYOP — Recommended)**: Deploy `examples/byop-cloudflare-worker.js` to Cloudflare Workers (free tier ~100,000 requests/day) and paste its URL under **Settings → BYOP Worker URL**.
2. **Optional Local Express Relay (`/api/proxy`)**: Included in `server.ts` with strict SSRF validation (blocks private, loopback, link-local, and metadata IP ranges) for seamless local preview and self-hosting.
3. **Public CORS Proxy Pool**: Rotates CodeTabs, AllOrigins Raw/Get, CorsProxy.io, and Cors.eu.org with individual cooldown windows when neither BYOP nor the local relay is used.

---

## AI Agent Runtime API & Security Protocol

```ts
// Run a grounded search programmatically from browser extensions or console
const bundle = await window.ContextEngine.search('Compare WebAssembly vs WebGPU', {
  mode: 'deep',
  budget: 4000,
  pathways: ['code', 'academic'],
});

// Register a declarative json-map source (opens mandatory user confirmation modal)
await window.ContextEngine.registerSource({
  id: 'custom_bmkg_gempa',
  name: 'BMKG Latest Earthquake',
  cat: 'geo',
  trust: 'community',
  adapter: 'json-map',
  arg: 'https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json',
  native: true,
  headers: { Accept: 'application/json' },
  mapping: {
    resultsPath: 'Infogempa.gempa',
    titleField: 'Wilayah',
    textFields: ['Tanggal', 'Jam', 'Magnitude', 'Kedalaman', 'Potensi'],
    urlTemplate: 'https://www.bmkg.go.id',
  },
});
```

### Hardened Security Guardrails
- **Zero-`eval()` Execution**: All custom sources use declarative JSON property traversal (`mapping.resultsPath`, `titleField`, `textFields`).
- **Mandatory Confirmation & Trust Ceiling**: `#register=` links, `postMessage`, and `window.ContextEngine.registerSource()` never auto-save. External registrations are capped at `community` or `open-data` trust until manually marked **Trusted** by the user.
- **Validation & Rate Limits**: Enforces unique `snake_case` IDs, `https://` protocol, max 5 registrations per 10 minutes, live `testSource()` probing, and full audit logging via `window.ContextEngine.getRegistryLog()`.

---

## Lightweight MCP Server (v1.0.0)

Context Engine includes a zero-dependency **Model Context Protocol (MCP) Server** (`version: 1.0.0`) supporting both **stdio** (`npm run mcp`) and **JSON-RPC 2.0 over HTTP** (`POST /mcp`).

### Exposed MCP Tools
- `search_context` — Executes the Context Engine router, multi-hop sub-query splitter, layered retrieval, 3-gram Jaccard deduplication, and syntax-aware token trimming (`1,000`–`12,000` tokens), returning citation-grounded `markdown`, `xml`, or `json`.
- `route_query` — Returns local 13-pathway classification, hybrid detection, sub-query splits, and contextual synonym expansions without network calls.
- `list_sources` — Searches and filters the 400+ verified sources catalog by `pathway`, `trust`, or keyword.

### Exposed MCP Resources
- `context-engine://catalog/summary` — JSON summary of verified sources grouped by pathway and trust tier.
- `context-engine://architecture/spec` — Grounding, deduplication, and citation specification.

### Desktop MCP Client Configuration (`stdio`)

```json
{
  "mcpServers": {
    "context-engine": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"]
    }
  }
}
```

When deployed to Vercel, the HTTP MCP endpoint is served automatically on your default Vercel domain at `https://<your-project>.vercel.app/mcp` (and locally at `http://localhost:3000/mcp` for `GET` discovery or `POST` JSON-RPC 2.0).

---

## Repository Structure

```text
├── api/
│   ├── health.ts                   # Vercel serverless health check (/api/health)
│   ├── mcp.ts                      # Vercel serverless MCP Server v1.0.0 (/mcp)
│   └── proxy.ts                    # Vercel serverless SSRF-hardened CORS relay (/api/proxy)
├── examples/
│   └── byop-cloudflare-worker.js   # Reference Cloudflare Worker CORS proxy
├── src/
│   ├── components/                 # React UI components (TopBar, Sidebar, Workbench, Registry, Settings)
│   ├── engine/                     # Router, Readability extractor, Deduplication/Scoring, Trimmer, Adapters
│   ├── hooks/                      # useContextEngine controller + window.ContextEngine runtime API
│   ├── mcp/                        # Lightweight MCP Server v1.0.0 (JSON-RPC handler & stdio transport)
│   ├── server/                     # Shared Express app factory (/mcp, /api/proxy, /api/health)
│   ├── sources/                    # 400+ verified sources catalog & declarative registry validator
│   ├── storage/                    # IndexedDB 20-min cache & localStorage persistence
│   ├── types/                      # Shared TypeScript interfaces
│   ├── workers/                    # Non-blocking Web Worker search pipeline (engine.worker.ts)
│   ├── App.tsx                     # Main research terminal application
│   └── index.css                   # Tailwind v4 theme & typography tokens
├── server.ts                       # Local/Node Express server with Vite middleware
├── vercel.json                     # Vercel build and /mcp + /api/* rewrite configuration
├── LICENSE                         # Apache License 2.0
└── README.md                       # Project documentation
```

---

## Getting Started

### Prerequisites
- Node.js 20+
- npm

### Installation & Local Development

```bash
npm install
npm run dev
```

The application, HTTP MCP endpoint (`/mcp`), and optional SSRF-hardened proxy (`/api/proxy`) will start on `http://localhost:3000`.

To run the standalone stdio MCP server directly:

```bash
npm run mcp
```

### Production Build

```bash
npm run lint
npm run build
npm run start
```

---

## Roadmap

- **Phase 2 — Visual Review & Sandbox Tester UI**: Interactive field-mapping inspector for testing custom JSON responses visually.
- **Phase 3 — Optional WebGPU Micro-Router**: Browser-local lightweight embedding classifier (via Transformers.js) for complex multilingual query routing.
- **Phase 4 — Registry Portability**: One-click export and import of validated Source Registry JSON bundles across devices.
- **Phase 5 — Federated Community Registry**: Community-curated static JSON source catalogs hosted on GitHub Pages with one-click synchronization.

---

## License

Licensed under the **Apache License, Version 2.0**. See [`LICENSE`](./LICENSE) for the full license text.
