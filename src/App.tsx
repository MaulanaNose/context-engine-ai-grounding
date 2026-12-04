/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 *
 * Main workspace shell for Context Engine — AI Grounding Search (v1.0 Hardened).
 */

import {AlertTriangle, PanelLeftClose, PanelLeftOpen, RefreshCw, Search} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {ExportWorkbench} from './components/ExportWorkbench';
import {InspectionSidebar} from './components/InspectionSidebar';
import {RegistryView} from './components/RegistryView';
import {ResultCard} from './components/ResultCard';
import {SettingsView} from './components/SettingsView';
import {SourceConfirmationModal} from './components/SourceConfirmationModal';
import {SourcesDirectoryView} from './components/SourcesDirectoryView';
import {TopBar, type WorkspaceTab} from './components/TopBar';
import {useContextEngine} from './hooks/useContextEngine';
import type {PathwayId, TokenBudget} from './types/contextEngine';

const TOKEN_BUDGETS: TokenBudget[] = [1000, 2000, 4000, 8000, 12000];

const SAMPLE_QUERIES: Array<{label: string; query: string}> = [
  {
    label: 'Multi-Hop Comparison',
    query: 'Compare WebAssembly vs WebGPU for browser AI inference',
  },
  {
    label: 'Academic Retrieval',
    query: 'retrieval augmented generation hallucination reduction paper',
  },
  {
    label: 'Code & Package',
    query: 'typescript web worker postmessage error handling',
  },
  {
    label: 'Open Stats & Geo',
    query: 'earthquake hazard pacific ring of fire usgs',
  },
];

export default function App() {
  const {
    prefs,
    allSources,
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
    clearCache,
  } = useContextEngine();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('search');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const activeSourceCount = useMemo(() => {
    const disabled = new Set(prefs.disabledSourceIds);
    return allSources.filter((s) => s.enabled !== false && !disabled.has(s.id)).length;
  }, [allSources, prefs.disabledSourceIds]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    void runSearch(query).catch(() => {});
  };

  const handleQuickQuery = (q: string) => {
    setQuery(q);
    void runSearch(q).catch(() => {});
  };

  const handleToggleExplicitPathway = (pathway: PathwayId) => {
    setExplicitPathways((prev) =>
      prev.includes(pathway) ? prev.filter((p) => p !== pathway) : [...prev, pathway].slice(0, 3),
    );
  };

  const handleHeaderExport = async () => {
    if (!response) return;
    const text = response.exports[prefs.format];
    try {
      await navigator.clipboard.writeText(text);
      setExportNotice(`Copied ${prefs.format.toUpperCase()} bundle to clipboard.`);
      setTimeout(() => setExportNotice(null), 2200);
    } catch {
      setActiveTab('search');
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onExportBundle={handleHeaderExport}
        hasResults={Boolean(response)}
      />

      {exportNotice && (
        <div
          role="status"
          className="border-b border-emerald-500/30 bg-emerald-500/10 px-6 py-2 text-center text-xs font-medium text-emerald-200"
        >
          {exportNotice}
        </div>
      )}

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6">
        {activeTab === 'search' && (
          <div className="space-y-6">
            {/* Search Command Bar */}
            <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5">
              <form onSubmit={handleSubmitSearch} className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label="Search query for AI grounding"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Ask a technical question, compare topics, or search academic literature..."
                      className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] py-2.5 pl-10 pr-4 text-sm text-slate-50 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="submit"
                      disabled={isSearching || !query.trim()}
                      className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap shrink-0"
                    >
                      {isSearching ? 'Retrieving...' : 'Search'}
                    </button>

                    {response && (
                      <button
                        type="button"
                        onClick={() => void runSearch(query, {bypassCache: true}).catch(() => {})}
                        disabled={isSearching}
                        title="Bypass IndexedDB cache and fetch fresh results"
                        aria-label="Refresh results bypassing cache"
                        className="rounded-lg border border-[#1F2937] bg-[#161E2E] p-2.5 text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-40"
                      >
                        <RefreshCw className={`h-4 w-4 ${isSearching ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Controls Row: Extraction Mode + Token Budget + Sidebar Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-4 pt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Extraction</span>
                      <div className="flex items-center rounded-lg border border-[#1F2937] bg-[#0B0F17] p-0.5">
                        <button
                          type="button"
                          onClick={() => setMode('fast')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            prefs.mode === 'fast'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Fast Mode
                        </button>
                        <button
                          type="button"
                          onClick={() => setMode('deep')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            prefs.mode === 'deep'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Deep Read
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Token Budget</span>
                      <div className="flex items-center rounded-lg border border-[#1F2937] bg-[#0B0F17] p-0.5">
                        {TOKEN_BUDGETS.map((b) => (
                          <button
                            key={b}
                            type="button"
                            onClick={() => setBudget(b)}
                            className={`rounded-md px-2 py-1 font-mono tabular-nums text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              prefs.budget === b
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {b / 1000}k
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="font-mono tabular-nums text-slate-400">
                      {activeSourceCount} active sources
                    </span>
                    <button
                      type="button"
                      onClick={() => setSidebarOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {sidebarOpen ? (
                        <>
                          <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hide Inspector</span>
                        </>
                      ) : (
                        <>
                          <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Show Inspector</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </section>

            {/* Main Workspace Split */}
            <div className="flex flex-col lg:flex-row gap-6 items-start">
              {sidebarOpen && (
                <InspectionSidebar
                  router={response?.router ?? null}
                  engineHealth={response?.engineHealth ?? []}
                  auditLog={prefs.auditLog}
                  explicitPathways={explicitPathways}
                  onToggleExplicitPathway={handleToggleExplicitPathway}
                  onClearExplicitPathways={() => setExplicitPathways([])}
                />
              )}

              {/* Center + Right Workbench */}
              <div className="flex-1 min-w-0 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start w-full">
                {/* Citation Stream */}
                <div className="xl:col-span-7 space-y-4">
                  {/* Stats Bar & Warnings */}
                  {response && (
                    <div className="rounded-xl border border-[#1F2937] bg-[#111827] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-slate-300 font-mono tabular-nums">
                        <span>{response.stats.activeSourcesQueried} sources queried</span>
                        <span aria-hidden="true">·</span>
                        <span>{response.results.length} citations</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-400">
                          {response.stats.noiseRemovedPercent}% noise removed
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {response.router.activePathways.join(' + ')}
                      </span>
                    </div>
                  )}

                  {response?.warnings.map((w, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-200"
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}

                  {searchError && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                      {searchError}
                    </div>
                  )}

                  {/* Loading Skeletons */}
                  {isSearching && (
                    <div className="space-y-4" aria-busy="true" aria-label="Loading search results">
                      {[1, 2, 3].map((n) => (
                        <div
                          key={n}
                          className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-3"
                        >
                          <div className="h-3 w-48 rounded bg-[#1F2937]" />
                          <div className="h-5 w-3/4 rounded bg-[#1F2937]" />
                          <div className="space-y-2 pt-1">
                            <div className="h-3 w-full rounded bg-[#161E2E]" />
                            <div className="h-3 w-5/6 rounded bg-[#161E2E]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Zero-State */}
                  {!isSearching && !response && (
                    <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-8 space-y-6">
                      <div className="max-w-xl">
                        <h1 className="font-display text-2xl font-bold text-slate-50">
                          Grounded Context for AI Prompts
                        </h1>
                        <p className="mt-2 text-sm leading-relaxed text-slate-400">
                          Search across independent web indexes, peer-reviewed papers, open-data
                          portals, and developer registries inside a non-blocking Web Worker.
                          Every result is deduplicated, scored, and trimmed to fit your token
                          budget.
                        </p>
                      </div>

                      <div className="space-y-2.5">
                        <p className="text-xs font-medium text-slate-400">Try a Sample Query</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {SAMPLE_QUERIES.map((sample) => (
                            <button
                              key={sample.query}
                              type="button"
                              onClick={() => handleQuickQuery(sample.query)}
                              className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 text-left transition-colors hover:border-blue-500/60"
                            >
                              <div className="text-xs font-medium text-blue-400">
                                {sample.label}
                              </div>
                              <div className="mt-1 text-xs text-slate-200 line-clamp-1">
                                {sample.query}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Populated Results */}
                  {!isSearching && response && response.results.length > 0 && (
                    <div className="space-y-4">
                      {response.results.map((item) => (
                        <ResultCard key={item.id} result={item} onMuteDomain={muteDomain} />
                      ))}
                    </div>
                  )}

                  {/* Empty Results State */}
                  {!isSearching && response && response.results.length === 0 && (
                    <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-8 text-center space-y-3">
                      <h2 className="text-base font-semibold text-slate-100">
                        No Grounded Results Matched
                      </h2>
                      <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                        Try broadening your query, resetting explicit pathway overrides, or
                        enabling the local proxy / BYOP endpoint in Settings.
                      </p>
                    </section>
                  )}
                </div>

                {/* Right Export Workbench */}
                <div className="xl:col-span-5 xl:sticky xl:top-20">
                  <ExportWorkbench
                    response={response}
                    format={prefs.format}
                    onChangeFormat={setFormat}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'sources' && (
          <SourcesDirectoryView
            sources={allSources}
            disabledIds={prefs.disabledSourceIds}
            onToggleSource={toggleSourceEnabled}
          />
        )}

        {activeTab === 'registry' && (
          <RegistryView
            customSources={prefs.customSources}
            onSaveSource={confirmSaveSource}
            onRemoveSource={removeCustomSource}
            onToggleTrust={toggleTrustCustomSource}
            onTestSource={testSource}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            prefs={prefs}
            onUpdatePrefs={updatePrefs}
            onUnmuteDomain={unmuteDomain}
            onClearCache={clearCache}
          />
        )}
      </main>

      <footer className="border-t border-[#1F2937] py-4 px-6">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>Context Engine — AI Grounding Search (Apache License 2.0)</span>
          <span>Client-First Web Worker Meta-Search · Zero API Keys Required</span>
        </div>
      </footer>

      <SourceConfirmationModal
        pending={pendingRegistration}
        onConfirm={confirmSaveSource}
        onReject={rejectPendingSource}
        onTestSource={testSource}
      />
    </div>
  );
}
