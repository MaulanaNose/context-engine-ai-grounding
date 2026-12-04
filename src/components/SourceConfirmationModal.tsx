/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Play, ShieldAlert, X} from 'lucide-react';
import React, {useState} from 'react';
import type {PendingExternalRegistration} from '../hooks/useContextEngine';
import type {SourceDefinition, SourceProbeResult} from '../types/contextEngine';

interface SourceConfirmationModalProps {
  pending: PendingExternalRegistration | null;
  onConfirm: (source: SourceDefinition, origin: 'agent' | 'hash' | 'extension') => void;
  onReject: () => void;
  onTestSource: (config: unknown) => Promise<SourceProbeResult>;
}

export const SourceConfirmationModal: React.FC<SourceConfirmationModalProps> = ({
  pending,
  onConfirm,
  onReject,
  onTestSource,
}) => {
  const [probe, setProbe] = useState<SourceProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  if (!pending) return null;

  const domain = (() => {
    try {
      return new URL(pending.candidate.arg).hostname;
    } catch {
      return pending.candidate.arg;
    }
  })();

  const handleRunProbe = async () => {
    setProbing(true);
    const res = await onTestSource(pending.candidate);
    setProbe(res);
    setProbing(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-source-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-xl border border-[#334155] bg-[#111827] p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="confirm-source-title" className="text-base font-bold text-slate-50">
                Confirm External Source Registration
              </h2>
              <p className="text-xs text-slate-400">
                Origin: <span className="font-mono text-slate-200">{pending.origin}</span> · Trust
                capped at <span className="font-mono text-amber-300">{pending.candidate.trust}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onReject}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-[#161E2E] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3.5 text-xs space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-400">Name</span>
            <span className="font-medium text-slate-100">{pending.candidate.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Target Domain</span>
            <span className="font-mono text-blue-300">{domain}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Pathway & Adapter</span>
            <span className="font-mono text-slate-200">
              {pending.candidate.cat} · {pending.candidate.adapter}
            </span>
          </div>
        </div>

        <pre className="max-h-52 overflow-auto rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 font-mono text-[11px] text-slate-300">
          {pending.rawJson}
        </pre>

        {probe && (
          <div
            className={`rounded-lg border p-3 text-xs ${
              probe.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {probe.ok
              ? `Verified HTTP ${probe.status} via ${probe.transport} (${probe.latencyMs}ms): ${probe.samplePreview || 'OK'}`
              : `Probe failed: ${probe.error}`}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={handleRunProbe}
            disabled={probing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{probing ? 'Probing...' : 'Sandbox Probe'}</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onReject}
              className="rounded-lg border border-[#334155] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-[#161E2E]"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => onConfirm(pending.candidate, pending.origin)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
            >
              Approve & Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
