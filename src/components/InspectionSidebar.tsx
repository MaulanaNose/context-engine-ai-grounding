/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Bookmark, Check, Copy, ShieldAlert} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import type {
  EngineHealthEntry,
  PathwayId,
  RegistryAuditEntry,
  RouterDecision,
} from '../types/contextEngine';

interface InspectionSidebarProps {
  router: RouterDecision | null;
  engineHealth: EngineHealthEntry[];
  auditLog: RegistryAuditEntry[];
  explicitPathways: PathwayId[];
  onToggleExplicitPathway: (pathway: PathwayId) => void;
  onClearExplicitPathways: () => void;
}

const ALL_PATHWAYS: PathwayId[] = [
  'web',
  'definition',
  'code',
  'academic',
  'opinion',
  'news',
  'package',
  'stats',
  'health',
  'legal',
  'factcheck',
  'books',
  'geo',
];

export const InspectionSidebar: React.FC<InspectionSidebarProps> = ({
  router,
  engineHealth,
  auditLog,
  explicitPathways,
  onToggleExplicitPathway,
  onClearExplicitPathways,
}) => {
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);

  const bookmarkletHref = useMemo(() => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000';
    return `javascript:(function(){var s=window.getSelection?window.getSelection().toString().trim():'';var q=s||document.title;window.open('${origin}/?q='+encodeURIComponent(q),'_blank');})();`;
  }, []);

  const handleCopyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(bookmarkletHref);
      setCopiedBookmarklet(true);
      setTimeout(() => setCopiedBookmarklet(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <aside className="w-full lg:w-[272px] shrink-0 space-y-6">
      {/* Router Decision & Pathway Override */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-slate-100">Contextual Router</h2>
          {explicitPathways.length > 0 && (
            <button
              type="button"
              onClick={onClearExplicitPathways}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
            >
              Reset Auto
            </button>
          )}
        </div>

        {router ? (
          <div className="space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Primary Pathway</span>
              <span className="font-mono tabular-nums text-slate-100">{router.primaryPathway}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Mode</span>
              <span className="font-mono text-slate-200">
                {router.explicitOverride
                  ? 'Explicit Override'
                  : router.isHybrid
                    ? `Hybrid (${router.secondaryPathway})`
                    : 'Single Pathway'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Sub-Queries</span>
              <span className="font-mono tabular-nums text-slate-200">
                {router.isMultiHop ? `${router.subQueries.length} Parallel` : '1 Standard'}
              </span>
            </div>
            {router.isMultiHop && (
              <div className="pt-1.5 border-t border-[#1F2937] space-y-1">
                {router.subQueries.map((sq, idx) => (
                  <p key={idx} className="font-mono text-[11px] text-slate-400 truncate">
                    {idx + 1}. {sq}
                  </p>
                ))}
              </div>
            )}
            {router.expandedTerms.length > 0 && (
              <div className="pt-1.5 border-t border-[#1F2937]">
                <span className="text-slate-400">Synonym Expansion: </span>
                <span className="font-mono text-blue-300">{router.expandedTerms.join(', ')}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-slate-400">
            Submit a query to inspect pathway classification, hybrid splits, and multi-hop decomposition.
          </p>
        )}

        <div className="mt-4 pt-3 border-t border-[#1F2937]">
          <p className="text-xs font-medium text-slate-400 mb-2">Pathway Override</p>
          <div className="flex flex-wrap gap-1.5">
            {ALL_PATHWAYS.map((pathway) => {
              const selected = explicitPathways.includes(pathway);
              return (
                <button
                  key={pathway}
                  type="button"
                  onClick={() => onToggleExplicitPathway(pathway)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-blue-600 text-white'
                      : 'bg-[#161E2E] text-slate-400 hover:bg-[#1E293B] hover:text-slate-200'
                  }`}
                >
                  {pathway}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Engine Health & Circuit Breakers */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
        <h2 className="text-sm font-semibold text-slate-100 mb-3">Engine Health</h2>
        {engineHealth.length === 0 ? (
          <p className="text-xs text-slate-400">
            No network probes executed yet in this session.
          </p>
        ) : (
          <ul className="space-y-2 max-h-52 overflow-y-auto pr-1">
            {engineHealth.slice(0, 10).map((entry) => {
              const statusColor =
                entry.status === 'healthy'
                  ? 'text-emerald-400'
                  : entry.status === 'degraded'
                    ? 'text-amber-400'
                    : 'text-rose-400';
              const statusText =
                entry.status === 'healthy'
                  ? 'Healthy'
                  : entry.status === 'degraded'
                    ? entry.downgradedToProxy
                      ? 'Proxy Fallback'
                      : 'Degraded'
                    : 'Circuit Open';

              return (
                <li
                  key={entry.sourceId}
                  className="flex items-center justify-between gap-2 text-xs border-b border-[#1F2937]/70 pb-1.5 last:border-none last:pb-0"
                >
                  <span className="truncate text-slate-300" title={entry.sourceName}>
                    {entry.sourceName}
                  </span>
                  <span className={`font-mono tabular-nums text-[11px] shrink-0 ${statusColor}`}>
                    {statusText}
                    {entry.lastLatencyMs ? ` · ${entry.lastLatencyMs}ms` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Zero-Install Bookmarklet Companion */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="text-sm font-semibold text-slate-100">Bookmarklet Companion</h2>
          <Bookmark className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        </div>
        <p className="text-xs leading-relaxed text-slate-400 mb-3">
          Drag this button to your browser bookmarks bar to look up selected text on any webpage.
        </p>
        <div className="flex items-center gap-2">
          <a
            href={bookmarkletHref}
            onClick={(e) => e.preventDefault()}
            draggable
            title="Drag to your browser Bookmarks Bar"
            className="inline-flex items-center justify-center rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-blue-500 whitespace-nowrap shrink-0 cursor-grab active:cursor-grabbing"
          >
            Context Lookup
          </a>
          <button
            type="button"
            onClick={handleCopyBookmarklet}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#161E2E] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {copiedBookmarklet ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Agent Registry Audit Log */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-slate-100">Registry Audit Log</h2>
          <ShieldAlert className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        </div>
        {auditLog.length === 0 ? (
          <p className="text-xs text-slate-400">
            No custom or agent-attached sources recorded yet.
          </p>
        ) : (
          <ul className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
            {auditLog.slice(0, 8).map((log) => (
              <li key={log.id} className="text-xs border-b border-[#1F2937]/70 pb-2 last:border-none last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-200 truncate">{log.sourceName}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {log.action}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">{log.details}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
};
