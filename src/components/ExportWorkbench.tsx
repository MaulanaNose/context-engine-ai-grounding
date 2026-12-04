/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Check, Copy, Download} from 'lucide-react';
import React, {useState} from 'react';
import type {ExportFormat, SearchResponsePayload} from '../types/contextEngine';

interface ExportWorkbenchProps {
  response: SearchResponsePayload | null;
  format: ExportFormat;
  onChangeFormat: (format: ExportFormat) => void;
}

function formatCompactCount(value: number): string {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return String(value);
}

export const ExportWorkbench: React.FC<ExportWorkbenchProps> = ({
  response,
  format,
  onChangeFormat,
}) => {
  const [copied, setCopied] = useState(false);

  const activeOutput = response ? response.exports[format] : '';

  const handleCopy = async () => {
    if (!activeOutput) return;
    try {
      await navigator.clipboard.writeText(activeOutput);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API blocked
    }
  };

  const handleDownload = () => {
    if (!activeOutput || !response) return;
    const ext = format === 'markdown' ? 'md' : format;
    const mime =
      format === 'json'
        ? 'application/json'
        : format === 'xml'
          ? 'application/xml'
          : 'text/markdown';
    const blob = new Blob([activeOutput], {type: `${mime};charset=utf-8`});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `context-bundle-${response.query.slice(0, 32).replace(/[^a-z0-9]+/gi, '-')}.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-xl border border-[#1F2937] bg-[#111827] flex flex-col h-full min-h-[480px]">
      {/* Header & Format Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2937] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Grounded Prompt Output</h2>
          {response && (
            <p className="font-mono tabular-nums text-[11px] text-slate-400 mt-0.5">
              Raw: {formatCompactCount(response.stats.rawEstimatedTokens)} → Clean:{' '}
              {formatCompactCount(response.stats.cleanTokens)} tokens ·{' '}
              {response.stats.noiseRemovedPercent}% noise removed
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-[#1F2937]">
          {(['markdown', 'xml', 'json'] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => onChangeFormat(fmt)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase transition-colors duration-150 whitespace-nowrap shrink-0 ${
                format === fmt
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {fmt}
            </button>
          ))}
        </div>
      </div>

      {/* Token Budget Progress Bar */}
      {response && (
        <div className="border-b border-[#1F2937] px-4 py-2.5 bg-[#0E1420]">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 mb-1.5">
            <span>
              Budget Utilization: {response.stats.cleanTokens.toLocaleString()} /{' '}
              {response.stats.budgetTokens.toLocaleString()} tokens
            </span>
            <span>
              {response.stats.cacheHit ? 'IndexedDB Cache' : `${response.stats.durationMs}ms`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1F2937]">
            <div
              className="h-full bg-blue-500 transition-all duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((response.stats.cleanTokens / response.stats.budgetTokens) * 100),
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Output Code Canvas */}
      <div className="flex-1 overflow-auto p-4 bg-[#0B0F17]/60">
        {response ? (
          <pre className="font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
            {activeOutput}
          </pre>
        ) : (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center px-6">
            <p className="text-sm font-medium text-slate-300">No context bundle compiled yet</p>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-400">
              Run a query to compile citation-tagged Markdown, Claude-ready XML{' '}
              <code className="font-mono text-slate-300">&lt;context&gt;</code>, or Compact JSON
              within your selected token budget.
            </p>
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-[#1F2937] px-4 py-3">
        <span className="font-mono tabular-nums text-[11px] text-slate-400">
          {response
            ? `${response.results.length} citations · ${response.stats.deduplicatedMergedCount} duplicates merged`
            : 'Ratio: 3.6 chars / token'}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!response}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!response}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Context</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
