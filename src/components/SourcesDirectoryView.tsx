/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Search} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import type {PathwayId, SourceDefinition, TrustTier} from '../types/contextEngine';

interface SourcesDirectoryViewProps {
  sources: SourceDefinition[];
  disabledIds: string[];
  onToggleSource: (sourceId: string) => void;
}

const PATHWAYS: Array<{id: 'all' | PathwayId; label: string}> = [
  {id: 'all', label: 'All Pathways'},
  {id: 'web', label: 'Web'},
  {id: 'definition', label: 'Definition'},
  {id: 'academic', label: 'Academic'},
  {id: 'code', label: 'Code'},
  {id: 'package', label: 'Package'},
  {id: 'news', label: 'News'},
  {id: 'factcheck', label: 'Fact-Check'},
  {id: 'stats', label: 'Stats & Open Data'},
  {id: 'health', label: 'Health'},
  {id: 'legal', label: 'Legal'},
  {id: 'books', label: 'Books'},
  {id: 'geo', label: 'Geo'},
  {id: 'opinion', label: 'Opinion'},
];

export const SourcesDirectoryView: React.FC<SourcesDirectoryViewProps> = ({
  sources,
  disabledIds,
  onToggleSource,
}) => {
  const [filterText, setFilterText] = useState('');
  const [pathwayFilter, setPathwayFilter] = useState<'all' | PathwayId>('all');
  const [trustFilter, setTrustFilter] = useState<'all' | TrustTier>('all');

  const disabledSet = useMemo(() => new Set(disabledIds), [disabledIds]);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return sources.filter((src) => {
      if (pathwayFilter !== 'all' && src.cat !== pathwayFilter) return false;
      if (trustFilter !== 'all' && src.trust !== trustFilter) return false;
      if (q) {
        const hay = `${src.id} ${src.name} ${src.arg} ${src.adapter}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sources, filterText, pathwayFilter, trustFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-50">
            Verified Source Directory
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            <span className="font-mono tabular-nums text-slate-200">{sources.length}</span>{' '}
            verified search engines, academic indexes, open-data portals, fact-checkers, and APIs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="search"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter by name, domain, or adapter..."
              className="w-64 rounded-lg border border-[#1F2937] bg-[#111827] py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by trust tier"
            value={trustFilter}
            onChange={(e) => setTrustFilter(e.target.value as 'all' | TrustTier)}
            className="rounded-lg border border-[#1F2937] bg-[#111827] px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Trust Tiers</option>
            <option value="official">Official</option>
            <option value="academic">Academic</option>
            <option value="reference">Reference</option>
            <option value="open-data">Open Data</option>
            <option value="news">News</option>
            <option value="community">Community</option>
          </select>
        </div>
      </div>

      {/* Pathway segmented filter */}
      <div className="flex flex-wrap items-center gap-1.5">
        {PATHWAYS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPathwayFilter(p.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              pathwayFilter === p.id
                ? 'bg-blue-600 text-white'
                : 'bg-[#111827] text-slate-400 border border-[#1F2937] hover:text-slate-200'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* High-density table */}
      <div className="overflow-x-auto rounded-xl border border-[#1F2937] bg-[#111827]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#1F2937] text-slate-400">
              <th className="px-4 py-3 font-medium">Source Name</th>
              <th className="px-4 py-3 font-medium">Pathway</th>
              <th className="px-4 py-3 font-medium">Trust</th>
              <th className="px-4 py-3 font-medium">Adapter</th>
              <th className="px-4 py-3 font-medium">CORS</th>
              <th className="px-4 py-3 font-medium text-right">State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]/70">
            {filtered.slice(0, 120).map((src) => {
              const isEnabled = src.enabled !== false && !disabledSet.has(src.id);
              return (
                <tr key={src.id} className="hover:bg-[#161E2E]/60 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-100">{src.name}</div>
                    <div className="font-mono text-[11px] text-slate-500 truncate max-w-md">
                      {src.arg}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-300">{src.cat}</td>
                  <td className="px-4 py-3 capitalize text-slate-300">{src.trust}</td>
                  <td className="px-4 py-3 font-mono text-slate-400">{src.adapter}</td>
                  <td className="px-4 py-3 text-slate-400">
                    {src.native ? 'Native' : 'Proxied'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => onToggleSource(src.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isEnabled
                          ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {isEnabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length > 120 && (
          <div className="border-t border-[#1F2937] px-4 py-2.5 text-xs text-slate-400 font-mono tabular-nums">
            Showing first 120 of {filtered.length} matching sources. Refine your search filter to inspect more.
          </div>
        )}
        {filtered.length === 0 && (
          <div className="px-4 py-10 text-center text-sm text-slate-400">
            No sources match your current filter criteria.
          </div>
        )}
      </div>
    </div>
  );
};
