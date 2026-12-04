/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {CheckCircle2, Play, Plus, ShieldCheck, Trash2, XCircle} from 'lucide-react';
import React, {useState} from 'react';
import {getAllBuiltinIds, validateSourceCandidate} from '../sources/registry';
import type {SourceDefinition, SourceProbeResult} from '../types/contextEngine';

interface RegistryViewProps {
  customSources: SourceDefinition[];
  onSaveSource: (source: SourceDefinition, origin: 'user') => void;
  onRemoveSource: (sourceId: string) => void;
  onToggleTrust: (sourceId: string) => void;
  onTestSource: (config: unknown) => Promise<SourceProbeResult & {validationErrors?: string[]}>;
}

const SAMPLE_BMKG_JSON = `{
  "id": "custom_bmkg_gempa",
  "name": "BMKG Latest Earthquake",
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
}`;

export const RegistryView: React.FC<RegistryViewProps> = ({
  customSources,
  onSaveSource,
  onRemoveSource,
  onToggleTrust,
  onTestSource,
}) => {
  const [jsonInput, setJsonInput] = useState(SAMPLE_BMKG_JSON);
  const [probeResult, setProbeResult] = useState<
    (SourceProbeResult & {validationErrors?: string[]}) | null
  >(null);
  const [isProbing, setIsProbing] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleProbe = async () => {
    setErrorMessage(null);
    setSaveMessage(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      setErrorMessage('Invalid JSON syntax. Please check braces and quotes.');
      return;
    }

    setIsProbing(true);
    const res = await onTestSource(parsed);
    setProbeResult(res);
    setIsProbing(false);
  };

  const handleSave = () => {
    setErrorMessage(null);
    setSaveMessage(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      setErrorMessage('Invalid JSON syntax.');
      return;
    }

    const existingIds = getAllBuiltinIds();
    for (const s of customSources) existingIds.add(s.id);

    const validation = validateSourceCandidate(parsed, 'user', existingIds);
    if (!validation.valid || !validation.sanitized) {
      setErrorMessage(validation.errors.join(' '));
      return;
    }

    onSaveSource(validation.sanitized, 'user');
    setSaveMessage(`Registered "${validation.sanitized.name}" into local Source Registry.`);
  };

  const shareableHashLink = (() => {
    try {
      const compact = JSON.stringify(JSON.parse(jsonInput));
      const encoded = encodeURIComponent(btoa(compact));
      return `${window.location.origin}/#register=${encoded}`;
    } catch {
      return '';
    }
  })();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-50">
          Declarative Source Registry (Zero-Eval)
        </h1>
        <p className="mt-1 text-sm text-slate-400 max-w-3xl">
          Attach custom JSON APIs, RSS feeds, or OpenSearch endpoints without arbitrary code execution.
          External registrations via AI agents, <code className="font-mono text-slate-300">#register=</code> links,
          or WebMCP are capped at community trust until explicitly trusted below.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left: Declarative JSON Editor & Sandbox Probe */}
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Declarative JSON-Map Builder
            </h2>
            <button
              type="button"
              onClick={() => {
                setJsonInput(SAMPLE_BMKG_JSON);
                setProbeResult(null);
                setErrorMessage(null);
              }}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
            >
              Load BMKG Preset
            </button>
          </div>

          <textarea
            aria-label="Declarative source JSON"
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            rows={15}
            spellCheck={false}
            className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none"
          />

          {errorMessage && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {errorMessage}
            </div>
          )}

          {saveMessage && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {saveMessage}
            </div>
          )}

          {probeResult && (
            <div
              className={`rounded-lg border p-3.5 text-xs space-y-1.5 ${
                probeResult.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  {probeResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-400" />
                  )}
                  <span>
                    {probeResult.ok
                      ? `Sandbox Probe Passed (${probeResult.transport})`
                      : 'Sandbox Probe Failed'}
                  </span>
                </span>
                <span className="font-mono tabular-nums">
                  HTTP {probeResult.status} · {probeResult.latencyMs}ms
                </span>
              </div>
              {probeResult.sampleTitle && (
                <p className="font-medium text-slate-100">{probeResult.sampleTitle}</p>
              )}
              {probeResult.samplePreview && (
                <p className="text-slate-300 leading-relaxed">{probeResult.samplePreview}</p>
              )}
              {probeResult.error && <p>{probeResult.error}</p>}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={handleProbe}
              disabled={isProbing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-4 py-2 text-xs font-medium text-slate-100 hover:border-slate-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isProbing ? 'Testing Endpoint...' : 'Test Source'}</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save to Registry</span>
            </button>
          </div>
        </section>

        {/* Right: Custom Sources & AI Agent Integration API */}
        <div className="space-y-6">
          <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-100">
              Attached Custom Sources ({customSources.length})
            </h2>

            {customSources.length === 0 ? (
              <p className="text-xs leading-relaxed text-slate-400">
                No custom sources saved yet. Test the preset or attach a source via{' '}
                <code className="font-mono text-slate-300">window.ContextEngine.registerSource()</code>.
              </p>
            ) : (
              <ul className="divide-y divide-[#1F2937]">
                {customSources.map((src) => (
                  <li key={src.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">{src.name}</div>
                      <div className="mt-0.5 text-xs text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono">{src.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{src.cat}</span>
                        <span aria-hidden="true">·</span>
                        <span className={src.userTrusted ? 'text-emerald-400' : 'text-amber-400'}>
                          {src.userTrusted ? 'Trusted' : 'Community Ceiling'}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 truncate">
                        {src.arg}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleTrust(src.id)}
                        title="Toggle user-verified trusted status"
                        className="inline-flex items-center gap-1 rounded-md border border-[#334155] bg-[#161E2E] px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-emerald-500/60"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{src.userTrusted ? 'Untrust' : 'Mark Trusted'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveSource(src.id)}
                        aria-label={`Remove ${src.name}`}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-[#161E2E] hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">
              AI Agent & WebMCP Integration
            </h2>
            <p className="text-xs leading-relaxed text-slate-400">
              Agents running in the browser context or companion extensions can invoke the runtime
              API directly or open a confirmation-gated registration URL:
            </p>
            <pre className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
{`// Programmatic Grounded Search
const bundle = await window.ContextEngine.search("rust async runtime", {
  mode: "deep",
  budget: 4000,
  pathways: ["code", "academic"]
});

// Declarative Source Attachment (opens user confirmation modal)
await window.ContextEngine.registerSource(sourceConfig);`}
            </pre>
            <div className="pt-2 border-t border-[#1F2937] space-y-2">
              <p className="text-xs font-medium text-slate-300">
                Lightweight MCP Server (v1.0.0 · Stdio &amp; HTTP <code className="font-mono text-blue-300">/mcp</code>)
              </p>
              <input
                type="text"
                readOnly
                aria-label="MCP HTTP endpoint URL"
                value={
                  typeof window !== 'undefined'
                    ? `${window.location.origin}/mcp`
                    : '/mcp'
                }
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] px-3 py-1.5 font-mono text-[11px] text-blue-300"
              />
              <pre className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
{`{
  "mcpServers": {
    "context-engine": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"]
    }
  }
}`}
              </pre>
            </div>
            {shareableHashLink && (
              <div>
                <p className="text-xs font-medium text-slate-400 mb-1">
                  Confirmation-Gated Hash Registration Link
                </p>
                <input
                  type="text"
                  readOnly
                  value={shareableHashLink}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] px-3 py-1.5 font-mono text-[11px] text-slate-400"
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
