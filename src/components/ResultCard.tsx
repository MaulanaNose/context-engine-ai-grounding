/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Ban, ExternalLink} from 'lucide-react';
import React from 'react';
import type {GroundedResult} from '../types/contextEngine';

interface ResultCardProps {
  result: GroundedResult;
  onMuteDomain: (domain: string) => void;
}

const TRANSPORT_LABELS: Record<GroundedResult['transport'], string> = {
  'native-cors': 'Native CORS',
  'byop-proxy': 'BYOP',
  'local-proxy': 'Local Proxy',
  'public-proxy': 'Public Proxy',
  'jina-reader': 'Jina Reader',
};

const EXTRACTION_LABELS: Record<GroundedResult['extractionTier'], string> = {
  api: 'Structured API',
  readability: 'Readability Full Text',
  jina: 'Jina Full Text',
  snippet: 'Snippet Only',
};

export const ResultCard: React.FC<ResultCardProps> = ({result, onMuteDomain}) => {
  return (
    <article className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 transition-colors duration-150 hover:border-[#334155]">
      {/* Unboxed typographic metadata row (Zero-Pill discipline) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 mb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono tabular-nums font-semibold text-blue-400">
            [{result.citationIndex}]
          </span>
          <span className="text-slate-200 font-medium">{result.sourceName}</span>
          <span aria-hidden="true">·</span>
          <span className="capitalize">{result.trust}</span>
          <span aria-hidden="true">·</span>
          <span>{TRANSPORT_LABELS[result.transport]}</span>
          <span aria-hidden="true">·</span>
          <span>{EXTRACTION_LABELS[result.extractionTier]}</span>
          {result.consensusCount > 1 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400 font-medium">
                Consensus ×{result.consensusCount}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] text-slate-400">
          <span>Score {result.score}</span>
          <span aria-hidden="true">·</span>
          <span>{result.tokens.toLocaleString()} tok</span>
        </div>
      </div>

      {/* Title & external URL */}
      <div className="flex items-start justify-between gap-4 mb-2.5">
        <h3 className="text-base font-semibold leading-snug text-slate-50">
          <a
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-baseline gap-1.5 hover:text-blue-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            <span>{result.title}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-slate-500" aria-hidden="true" />
          </a>
        </h3>
      </div>

      {/* Extracted body preview */}
      <p className="text-sm leading-relaxed text-slate-300 whitespace-pre-line break-words max-h-48 overflow-y-auto pr-1">
        {result.content}
      </p>

      {/* Footer domain + Mute Domain control */}
      <div className="mt-3.5 pt-3 border-t border-[#1F2937] flex items-center justify-between gap-4 text-xs">
        <span className="font-mono text-[11px] text-slate-500 truncate" title={result.url}>
          {result.domain}
          {result.mergedDomains.length > 1
            ? ` (+${result.mergedDomains.length - 1} syndicated)`
            : ''}
        </span>

        <button
          type="button"
          onClick={() => onMuteDomain(result.domain)}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-slate-400 hover:bg-[#161E2E] hover:text-rose-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Mute Domain</span>
        </button>
      </div>
    </article>
  );
};
