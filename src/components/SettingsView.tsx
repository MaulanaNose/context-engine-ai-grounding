/**
 * Copyright 2026 Context Engine Contributors
 * Licensed under the Apache License, Version 2.0
 */

import {Check, Copy, RotateCcw, Trash2} from 'lucide-react';
import React, {useState} from 'react';
import {PUBLIC_CORS_PROXY_POOL} from '../sources/catalogData';
import type {UserPreferences} from '../storage/persistence';

interface SettingsViewProps {
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onUnmuteDomain: (domain: string) => void;
  onClearCache: () => Promise<void>;
}

const CLOUDFLARE_BYOP_SNIPPET = `export default {
  async fetch(request) {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const target = new URL(request.url).searchParams.get("url");
    if (!target) return new Response("Missing ?url=", { status: 400, headers: cors });
    const res = await fetch(target, { headers: { "Api-User-Agent": "ContextEngine/1.0" } });
    return new Response(await res.text(), {
      status: res.status,
      headers: { ...cors, "Content-Type": res.headers.get("content-type") || "text/plain" }
    });
  }
};`;

export const SettingsView: React.FC<SettingsViewProps> = ({
  prefs,
  onUpdatePrefs,
  onUnmuteDomain,
  onClearCache,
}) => {
  const [byopDraft, setByopDraft] = useState(prefs.byopUrl);
  const [openSerpDraft, setOpenSerpDraft] = useState(prefs.openSerpUrl);
  const [copiedWorker, setCopiedWorker] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);

  const handleSaveEndpoints = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdatePrefs({
      byopUrl: byopDraft.trim(),
      openSerpUrl: openSerpDraft.trim(),
    });
  };

  const handleCopyWorker = async () => {
    try {
      await navigator.clipboard.writeText(CLOUDFLARE_BYOP_SNIPPET);
      setCopiedWorker(true);
      setTimeout(() => setCopiedWorker(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleClearCache = async () => {
    await onClearCache();
    setCacheCleared(true);
    setTimeout(() => setCacheCleared(false), 2000);
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-50">
          Proxy, Network & Domain Controls
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure Bring-Your-Own-Proxy (BYOP) endpoints, optional local Express proxy relay,
          muted domains, and IndexedDB cache invalidation.
        </p>
      </div>

      {/* BYOP & Local Proxy Configuration */}
      <form
        onSubmit={handleSaveEndpoints}
        className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-5"
      >
        <div>
          <label htmlFor="byop-url" className="block text-sm font-medium text-slate-200 mb-1.5">
            Bring Your Own Proxy (BYOP) Worker URL
          </label>
          <input
            id="byop-url"
            type="url"
            value={byopDraft}
            onChange={(e) => setByopDraft(e.target.value)}
            placeholder="https://context-proxy.your-subdomain.workers.dev"
            className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] px-3.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
          />
          <p className="mt-1.5 text-xs text-slate-400">
            Recommended for high-volume Deep Read extraction (~100,000 free requests/day on Cloudflare Workers or Deno Deploy).
          </p>
        </div>

        <div>
          <label htmlFor="openserp-url" className="block text-sm font-medium text-slate-200 mb-1.5">
            Optional Self-Hosted OpenSERP Endpoint
          </label>
          <input
            id="openserp-url"
            type="url"
            value={openSerpDraft}
            onChange={(e) => setOpenSerpDraft(e.target.value)}
            placeholder="http://127.0.0.1:7000/mega/search"
            className="w-full rounded-lg border border-[#1F2937] bg-[#0B0F17] px-3.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[#1F2937] bg-[#0B0F17] px-4 py-3">
          <div>
            <div className="text-sm font-medium text-slate-200">
              Use Local Express CORS Relay (<code className="font-mono text-xs">/api/proxy</code>)
            </div>
            <div className="text-xs text-slate-400 mt-0.5">
              Falls back to the SSRF-hardened server proxy when native CORS fails and no BYOP URL is set.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onUpdatePrefs({useLocalProxy: !prefs.useLocalProxy})}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              prefs.useLocalProxy
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {prefs.useLocalProxy ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            Save Network Settings
          </button>
        </div>
      </form>

      {/* Public Proxy Pool Overview & Cloudflare Worker Snippet */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">Public CORS Proxy Pool</h2>
          <p className="text-xs text-slate-400">
            Rotated automatically with tiered cooldowns when BYOP and local relay are unavailable.
          </p>
          <ul className="divide-y divide-[#1F2937] text-xs">
            {PUBLIC_CORS_PROXY_POOL.map((proxy) => (
              <li key={proxy.id} className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-200">{proxy.name}</span>
                <span className="font-mono tabular-nums text-slate-400">
                  {proxy.cooldownMs / 1000}s cooldown
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Cloudflare Worker BYOP Script</h2>
            <button
              type="button"
              onClick={handleCopyWorker}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-[#161E2E]"
            >
              {copiedWorker ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Script</span>
                </>
              )}
            </button>
          </div>
          <pre className="rounded-lg border border-[#1F2937] bg-[#0B0F17] p-3 font-mono text-[11px] leading-relaxed text-slate-300 overflow-x-auto">
            {CLOUDFLARE_BYOP_SNIPPET}
          </pre>
        </section>
      </div>

      {/* Muted Domains & Cache Management */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">
            Muted Domains ({prefs.mutedDomains.length})
          </h2>
          {prefs.mutedDomains.length === 0 ? (
            <p className="text-xs text-slate-400">
              No custom domains muted. Click "Mute Domain" on any search result card to exclude it.
            </p>
          ) : (
            <ul className="divide-y divide-[#1F2937] text-xs">
              {prefs.mutedDomains.map((domain) => (
                <li key={domain} className="py-2 flex items-center justify-between gap-3">
                  <span className="font-mono text-slate-200">{domain}</span>
                  <button
                    type="button"
                    onClick={() => onUnmuteDomain(domain)}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Unmute</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">IndexedDB Cache (20-min TTL)</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Cached bundles automatically invalidate when sources or muted domains change. Clear
              manually to force fresh network retrieval.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-400">
              {cacheCleared ? 'Cache cleared successfully.' : ''}
            </span>
            <button
              type="button"
              onClick={handleClearCache}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#161E2E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Search Cache</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
