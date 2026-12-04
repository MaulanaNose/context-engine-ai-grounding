# Deskripsi Lengkap: "Context Engine" — AI Grounding Search (v1.0 Hardened)

---

## 1. Elevator Pitch

**Context Engine** adalah *meta-search engine* sisi klien (*client-side*) yang dirancang khusus untuk menyuplai konteks terverifikasi ke AI/LLM. Berbeda dari mesin pencari konvensional yang melempar daftar tautan mentah, Context Engine memproses pencarian di dalam **Web Worker** non-blocking dan mengembalikan konteks bersih siap pakai: teks terstruktur (Markdown, XML, atau JSON) yang bebas iklan, bebas duplikat sindikasi, dipangkas secara *syntax-aware* sesuai *token budget*, dan dilengkapi sitasi `[1]`, `[2]`, `[3]` untuk *fact-grounded prompting*.

Sistem berjalan 100% di browser tanpa backend wajib, tanpa API key berbayar, dan tanpa login. Keunggulan utamanya: **AI agent dapat mendaftarkan sumber data baru secara mandiri dan aman** melalui mekanisme *Declarative Source Registry* yang terisolasi dan tervalidasi, sehingga cakupan sumber terus bertumbuh tanpa mengubah kode inti.

---

## 2. Masalah yang Dipecahkan

* **LLM berhalusinasi karena tidak memiliki konteks segar** — Mengambil konteks *real-time* dari 400+ sumber terverifikasi dan mesin pencari independen.
* **Copy-paste artikel penuh noise iklan dan navigasi** — Mengekstrak konten inti secara otomatis dan menampilkan rasio kompresi token (*Compression Ratio*).
* **UI freeze saat memproses puluhan halaman web** — Seluruh *HTML parsing*, konversi Markdown, *Readability extraction*, dan *deduplication* dieksekusi di **Web Worker** terpisah.
* **Artikel panjang membuat context window penuh atau terpotong sembarangan** — *Token-budgeted trimming* cerdas (1.000–12.000 token) yang menjaga keutuhan kalimat dan blok kode.
* **Konten sindikasi & SEO spam menghabiskan token** — Deduplikasi semantik (*Jaccard Similarity*) menggabungkan artikel kembar lintas domain, didukung *Noise Domain Blocklist*.
* **Query kompleks multi-topik gagal dijawab satu pencarian** — *Sub-Query Splitter* memecah pertanyaan komparatif menjadi dua pencarian paralel.
* **Proxy publik dan API gratis terkena rate-limit atau blokir User-Agent** — *Circuit breaker*, *layered fallback*, *auto-downgrade CORS*, injeksi header standar (`Api-User-Agent`), serta dukungan *Bring Your Own Proxy* (BYOP).
* **Registrasi sumber AI rawan XSS atau Source Poisoning** — Menggunakan *Declarative JSON Mapping* tanpa `eval()` serta konfirmasi pengguna wajib untuk tautan registrasi eksternal.

---

## 3. Fitur Utama (Delapan Pilar Arsitektur)

### Pilar 1 — Web Worker Pipeline & 3-Tier Clean Text Extraction
Untuk menjaga antarmuka tetap responsif pada 60 FPS, seluruh pemrosesan teks berat berjalan di **Web Worker** (`engine-worker.js`). Sistem memisahkan ekstraksi menjadi dua mode:
1. **Fast Mode (Snippet + API):** Menggabungkan cuplikan mesin pencari dengan API yang mengembalikan teks penuh terstruktur (Wikipedia, StackOverflow, PubMed, arXiv, GitHub README, World Bank).
2. **Deep Read Mode (3-Tier Full-Text Fetch):** Untuk **Top 2 atau Top 3 URL** terbaik dari pencarian web, sistem menerapkan fallback 3 lapis:
   * **Tier 1 (Direct/BYOP + Readability):** Mengambil HTML langsung via CORS atau BYOP Proxy lalu mengekstrak artikel bersih menggunakan `@mozilla/readability` standalone di dalam Web Worker.
   * **Tier 2 (Jina Reader Fallback):** Jika Tier 1 gagal (misal pada situs *Client-Side Rendered* / SPA), sistem beralih ke `https://r.jina.ai/<URL>`.
   * **Tier 3 (Snippet Fallback):** Jika keduanya gagal atau terkena *rate-limit*, sistem mengembalikan cuplikan mesin pencari dengan penanda `[Snippet Only]`.

### Pilar 2 — Syntax-Aware Token-Budget Trimming
Estimasi token menggunakan rasio konservatif **3.6 karakter per token** (optimal untuk campuran bahasa Indonesia dan Inggris). Pengguna dapat memilih *budget* **1.000, 2.000, 4.000, 8.000, atau 12.000 token**.
* Hasil dengan skor tertinggi masuk secara utuh.
* Hasil marginal dipotong pada batas paragraf atau kalimat (`. ` atau `\n\n`), bukan di tengah kata.
* **Code-Block Protection:** Jika pemotongan terjadi di dalam blok kode (*fenced code block* ```` ``` ````), sistem otomatis menutupnya dengan ```` ``` ```` sebelum menyisipkan penanda `… [truncated]` agar struktur prompt LLM tetap valid.

### Pilar 3 — Contextual Router & Multi-Hop Query Decomposition
Router menganalisis *query* secara lokal menggunakan regex, kamus stopword, dan aturan kontekstual:
* **Sub-Query Splitter (Multi-Hop):** Jika terdeteksi pola komparatif atau multi-topik (kata kunci: *"bandingkan"*, *"vs"*, *"perbedaan"*, *"dan dampaknya"*), *query* dipecah menjadi maksimal **2 sub-query paralel** dengan alokasi *token budget* masing-masing 50%, lalu digabungkan kembali pada tahap *scoring*.
* **Contextual Synonym Expansion:** Ekspansi singkatan hanya aktif jika kata kunci pendamping cocok (contoh: `ml` → `machine learning` hanya jika disertai kata seperti *model, dataset, ai, python*, sehingga tidak merusak query medis seperti *dosis 5 ml*).
* **13 Pathway & Hybrid Mode:** Memetakan *query* ke jalur `definition`, `code`, `academic`, `opinion`, `web`, `news`, `package`, `stats`, `health`, `legal`, `factcheck`, `books`, dan `geo`. Jika skor *runner-up* mencapai minimal **60%** dari pemenang, sistem menjalankan dua jalur secara paralel (**Hybrid Mode**).
* **Explicit Override:** AI agent dapat memaksa jalur tertentu via parameter API (`pathways: ['academic', 'code']`).

### Pilar 4 — Multi-Format Citation Tagging
Setiap hasil diberi nomor `[1]`, `[2]`, `[3]` secara konsisten di UI maupun di output ekspor, dilengkapi daftar `## Sources`. Tersedia tiga format ekspor:
1. **Markdown (Default):** Cocok untuk GPT, Gemini, dan penggunaan umum, dilengkapi *preamble* instruksi *grounding*.
2. **XML Grounding (`<context>`):** Membungkus setiap hasil dalam tag `<source id="1" trust="academic" url="...">...</source>`, dioptimalkan untuk kepatuhan sitasi pada model Claude.
3. **Compact JSON:** Format terstruktur siap konsumsi untuk alur kerja otomasi dan *tool-calling* AI agent.

### Pilar 5 — Layered Fallback, API Compliance & Auto-Downgrade CORS
* **Tier 1–4 Network Fallback:** Menembak 6 sumber utama (timeout 2.5–3 detik) → 4 sumber cadangan → rotasi proxy pool → *Safety Net* endpoint *native CORS* (Wikipedia, Wikidata, HN Algolia, Internet Archive).
* **API Header Compliance:** Secara otomatis menyuntikkan header identitas standar (`Api-User-Agent: ContextEngine/1.0`) pada endpoint yang mewajibkannya (seperti Wikimedia dan MusicBrainz) untuk mencegah pemblokiran HTTP 403.
* **Auto-Downgrade CORS & Circuit Breaker:** Jika sumber `native: true` gagal akibat pemblokiran CORS browser (`TypeError: Failed to fetch`), sistem otomatis menurunkannya sementara ke jalur proxy. *Circuit breaker* menonaktifkan sementara sumber bermasalah selama 60 detik hingga maksimal 5 menit.

### Pilar 6 — Semantic Deduplication, Noise Filtering & Multi-Factor Scoring
1. **URL Normalization & Domain Mute:** Menghapus parameter pelacakan (`utm_*`, `ref`, `fbclid`), menyaring domain dari *Default Noise Blocklist* (situs *content farm* & *hard paywall*), serta menghormati daftar *Muted Domains* milik pengguna.
2. **Fast Semantic Content Deduplication:** Menggunakan algoritma **MinHash / Jaccard Similarity (3-gram)** di dalam Web Worker pada **500 karakter pertama** (judul + 2 paragraf awal) tiap dokumen. Jika kemiripan lintas domain **> 75%**, dokumen digabung menjadi satu sitasi dan mendapat **Consensus Boost (+12)**.
3. **Multi-Factor Scoring & Diversity Cap:** Kemunculan kata kunci di judul (`×8`), di isi (`×2`), bobot *trust* (`official` +6, `academic` +5, `reference` +4, `open-data` +3, `news` +2, `community` +1), bonus *freshness*, serta batasan maksimal **2 hasil per domain**.

### Pilar 7 — Declarative AI Agent Source Attachment (Zero-Eval)
AI agent dapat mendaftarkan sumber baru secara *runtime* menggunakan skema JSON deklaratif tanpa kode fungsi arbitrer (`eval`), sehingga bebas dari celah XSS.

### Pilar 8 — Zero-Install Bookmarklet Companion
Sistem menyediakan tombol **"Get Bookmarklet"** di antarmuka. Pengguna dapat menyeretnya ke *Bookmarks Bar* browser; saat diklik di halaman web mana pun, bookmarklet akan membuka Context Engine dan langsung mencari konteks untuk teks yang sedang diblok (*selected text*) atau judul halaman aktif.

---

## 4. Mesin Pencari Web yang Digunakan

* **DuckDuckGo HTML & Lite** (`html.duckduckgo.com/html/`, `lite.duckduckgo.com/lite/`): Tulang punggung pencarian web umum tanpa kebutuhan eksekusi JavaScript.
* **DuckDuckGo Instant Answer** (`api.duckduckgo.com/`): Endpoint JSON resmi untuk ringkasan entitas dan disambiguasi cepat.
* **Brave Search Web** (`search.brave.com/search`): Indeks mandiri untuk validasi silang (*consensus scoring*) dan cadangan saat DuckDuckGo membatasi trafik.
* **Mojeek** (`www.mojeek.com/search`): Mesin pencari berbasis *crawler* independen dengan struktur HTML bersih.
* **SearXNG Public Instance Pool**: Rotasi 7 instance aktif (`paulgo.io`, `searx.tiekoetter.com`, `opnxng.com`, `searxng.world`, `searx.oloke.xyz`, `seek.fyi`, `searx.be`) dengan prioritas `format=json` untuk agregasi hasil Bing, Yahoo, Seznam, dan YaCy.
* **Marginalia** (`api.marginalia.nu/public/search/`): Pencarian khusus web independen, dokumentasi teknis, dan konten non-komersial.
* **Google Fact Check Tools** (`factchecktools.googleapis.com/v1alpha1/claims:search`): Jalur utama untuk verifikasi klaim publik.
* **GDELT Project** (`api.gdeltproject.org/api/v2/doc/doc`): Aggregator berita global lintas negara dan bahasa.
* **OpenSERP (Opsional Self-Hosted)**: Dukungan endpoint lokal bagi pengguna yang menjalankan instance OpenSERP mandiri.

---

## 5. Sumber Data Terverifikasi (400+ Entri)

* **5.1 Referensi & Ensiklopedia (~252 entri):** Wikipedia & Wiktionary dalam 78 bahasa (termasuk Indonesia, Inggris, Jepang, Arab, Mandarin, Jerman, Prancis, Spanyol, dll.), proyek saudara Wikimedia (Wikinews, Wikibooks, Wikiquote, Wikisource, Wikivoyage, Wikiversity dalam 16 bahasa), Wikidata, Open Library, Internet Archive, Project Gutenberg, Google Books, Library of Congress, dan Europeana.
* **5.2 Akademik (~35 entri):** OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC, arXiv, DOAJ, ORCID, DataCite, Zenodo, Figshare, OSF, PLOS, HAL, INSPIRE-HEP, CERN Open Data, dan ChemRxiv.
* **5.3 Open Data (~125 portal):** ~50 portal CKAN nasional/internasional (`data.go.id`, `catalog.data.gov`, `data.gov.uk`, `data.gov.sg`, `data.go.jp`, dll.) dan 76 portal Socrata pemerintahan kota/negara bagian.
* **5.4 Statistik & Kesehatan:** World Bank Open Data, WHO Global Health Observatory, REST Countries, ClinicalTrials.gov, CDC, NIH, FDA, STAT News, dan MedPage Today.
* **5.5 Berita & Fact-Check (~80 RSS feed):** Media global (Reuters, AP, BBC, Guardian, NPR, Al Jazeera, DW, France24, NHK, CNA, NYT, Ars Technica, MIT Tech Review, Nature, Science), lembaga resmi (UN, UNESCO, World Bank, IMF, OECD, NASA), pemeriksa fakta IFCN (Snopes, PolitiFact, FactCheck.org, Full Fact, AFP/Reuters/AP Fact Check, CekFakta/BOOM/Africa Check, dll.), *think tank* (Brookings, CSIS, RAND, Pew), serta blog riset AI (OpenAI, Google AI, DeepMind, Hugging Face).
* **5.6 Kode & Package:** Stack Exchange Network (Stack Overflow, SuperUser, AskUbuntu, Math, Security), GitHub Public Search, GitLab, Hacker News Algolia, Reddit JSON, Dev.to, Lobsters, NPM, PyPI, Crates.io, RubyGems, Packagist, dan Docker Hub.
* **5.7 Geografi, Sains & Hukum:** OpenStreetMap Nominatim, USGS Earthquakes, NASA Images, Spaceflight News, MusicBrainz, Datamuse, Free Dictionary API, CourtListener, dan Federal Register.

---

## 6. Strategi CORS & Manajemen Proxy (BYOP + Public Pool)

1. **Bring Your Own Proxy (BYOP — Sangat Direkomendasikan):** Pengguna dapat memasukkan URL *worker* pribadi (Cloudflare Worker atau Deno Deploy gratis) di pengaturan untuk mendapatkan kuota ~100.000 permintaan/hari dengan IP bersih dari pemblokiran WAF.
2. **Public Proxy Pool (Default Fallback):** Jika BYOP tidak diatur, sistem merotasi 5 proxy publik dengan *health tracker* dan *cooldown* bertingkat:
   * **CodeTabs CORS Proxy** (`api.codetabs.com/v1/proxy/?quest=`) — Cooldown 30 detik.
   * **AllOrigins Raw** (`api.allorigins.win/raw?url=`) — Cooldown 30 detik.
   * **AllOrigins Get** (`api.allorigins.win/get?url=`) — Cooldown 30 detik.
   * **CorsProxy.io** (`corsproxy.io/?url=`) — Cooldown 60 detik.
   * **Cors.eu.org** (`cors.eu.org/`) — Cooldown 120 detik.

---

## 7. AI Agent Source Registration & Security Protocol

### 7.1 Tiga Jalur Integrasi
1. **Global Runtime API:** `window.ContextEngine.registerSource(config)` dan `window.ContextEngine.search(query, options)` untuk agen di konteks halaman yang sama atau ekstensi browser.
2. **URL Hash Trigger dengan Konfirmasi UI:** Mendukung tautan `https://<domain>/#register=<base64_json>`. Demi mencegah serangan *Cross-Site Source Poisoning*, tautan ini **tidak pernah menyimpan otomatis**; sistem selalu menampilkan modal konfirmasi yang memperlihatkan detail sumber dan domain sebelum pengguna menyetujuinya.
3. **WebMCP / `postMessage` Bridge:** Mendengarkan pesan tervalidasi dari ekstensi pendamping atau standar `navigator.modelContext`.

### 7.2 Skema Registrasi Deklaratif & Custom Headers
Semua entri menggunakan JSON murni tanpa eksekusi fungsi. Untuk API unik, tersedia `adapter: "json-map"` yang mendukung jalur bersarang (*nested path*) dan *custom static headers*:

```json
{
  "id": "custom_bmkg_gempa",
  "name": "BMKG Gempa Terkini",
  "cat": "geo",
  "trust": "community",
  "adapter": "json-map",
  "arg": "https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json",
  "native": true,
  "headers": {
    "Accept": "application/json"
  },
  "mapping": {
    "resultsPath": "Infogempa.gempa",
    "titleField": "Wilayah",
    "textFields": ["Tanggal", "Jam", "Magnitude", "Kedalaman", "Potensi"],
    "urlTemplate": "https://www.bmkg.go.id"
  }
}
```

### 7.3 Batasan Keamanan & Sandbox Probe
* **Trust Ceiling:** Sumber yang didaftarkan oleh AI agent atau tautan eksternal dibatasi maksimal pada tingkat kepercayaan `community` atau `open-data` hingga pengguna secara manual menandainya sebagai *Trusted* di UI.
* **Validasi Ketat:** ID berformat `snake_case` unik, wajib protokol **HTTPS**, *rate-limit* maksimal **5 registrasi baru per 10 menit**, uji coba wajib via `testSource()` sebelum penyimpanan, dan pencatatan penuh di `window.ContextEngine.getRegistryLog()`.

---

## 8. Arsitektur Penyimpanan & Cache Invalidation

* **IndexedDB (dengan Dynamic Registry Hash Key):** Menyimpan *cache* hasil pencarian dan ekstraksi artikel penuh (TTL 20 menit). Kunci *cache* dibuat menggunakan kombinasi `hash(normalizedQuery + budget + pathway + activeSourceIdsHash)`. Dengan demikian, setiap kali sumber baru didaftarkan, dihapus, atau domain di-mute, *cache* lama otomatis dilewati sehingga query langsung mengambil data segar dari konfigurasi terbaru.
* **localStorage:** Dikhususkan untuk data konfigurasi ringan (*Source Registry*, *Muted Domains*, *token budget*, format ekspor, dan URL *BYOP Worker*).

---

## 9. Antarmuka Pengguna & Metrik Efisiensi

* **Result Card:** Menampilkan nomor sitasi `[n]`, nama sumber, *trust badge*, indikator koneksi (`Native CORS`, `BYOP`, atau `Public Proxy`), lencana `Consensus`, skor relevansi, jumlah token, serta tombol cepat **"Mute Domain"**.
* **Stats Bar & Token Efficiency Meter:** Menampilkan jumlah sumber aktif, penggunaan token terhadap *budget*, jalur (*pathway*) aktif, serta indikator efisiensi kompresi (contoh: `Raw: 38.4k → Clean: 3.6k tokens · 90% noise removed`).
* **Sidebar Inspeksi:** Memperlihatkan status kesehatan mesin pencari, *audit log* registrasi AI agent, dan rincian keputusan router.

---

## 10. Batasan Teknis & Kompatibilitas

* **Zero-Build Stack:** Dibangun sepenuhnya menggunakan HTML5, CSS3, dan JavaScript ES2022+ murni tanpa *framework*, tanpa *bundler*, dan tanpa dependensi `npm`.
* **Kompatibilitas Browser:** Mendukung penuh Chrome, Edge, Firefox, dan Safari versi modern yang mendukung `Web Workers`, `IndexedDB`, `Fetch API`, dan `AbortSignal.timeout()`.

---

## 11. Roadmap Pengembangan

* **Fase 2 — Visual Review & Sandbox Tester UI:** Antarmuka interaktif untuk menguji *declarative JSON mapping* secara visual sebelum menyimpannya ke *registry*.
* **Fase 3 — Optional WebGPU Micro-Router:** Integrasi opsional model *embedding* atau klasifikasi ultra-ringan di browser (via Transformers.js) untuk meningkatkan akurasi *routing* pada *query* multi-bahasa yang kompleks.
* **Fase 4 — Portabilitas Registry:** Fitur ekspor dan impor paket *Source Registry* dalam format JSON tervalidasi untuk dibagikan antar-pengguna atau antar-perangkat.
* **Fase 5 — Federated Community Registry:** Katalog sumber publik berbasis repositori statis (GitHub Pages/JSON) yang dikurasi komunitas dan dapat disinkronkan secara satu klik oleh pengguna maupun AI agent.