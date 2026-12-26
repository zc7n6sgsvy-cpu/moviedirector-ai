'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

const TOOLS: Array<{ name: string; label: string }> = [
  { name: 'list_engines', label: 'List video engines, including Kling 4.5' },
  { name: 'estimate_episode_budget', label: 'Estimate episode budget, hybrid pacing, and optional sponsor-offset break-even' },
  { name: 'scan_bridges', label: 'Scan bridge gaps between shots' },
  { name: 'critique_voice_script', label: 'Critique a voice script before TTS' },
  { name: 'queue_shot_dry_run', label: 'Validate a shot as a dry run' },
  { name: 'intake_script_dry_run', label: 'Enhance, finish, package, or expand a script to seasons (dry run, same result as the native studio)' },
  { name: 'plan_private_lab_seasons', label: 'Plan up to 5 private lab seasons' },
  { name: 'audit_edit_quality', label: 'Audit edit quality against industry standards' },
  { name: 'create_universe_dry_run', label: 'Build a structured universe overview from a script, premise, or description (dry run)' },
  { name: 'resolve_universe_refs', label: 'Resolve locked canonical universe references for generation' },
  { name: 'generate_universe_package_dry_run', label: 'Generate an episode package that inherits locked universe assets (dry run)' },
  { name: 'plan_autopilot_pipeline', label: 'Budget-capped autopilot plan from a script/book with Spend Mode routing, Cast Lock checks, and Voice critique' },
  { name: 'check_autopilot_budget_guard', label: 'Pre-flight Spend Mode & hard maxCredits ceiling gate before any autopilot render batch' },
  { name: 'stage_autopilot_universe_draft', label: 'Extract & merge new Universe assets from source text while preserving all locked canonical assets' },
];

/**
 * Studio MCP Connect card. Shows how to point an MCP client (for example Claude)
 * at /api/mcp. Never renders tokens: the snippet uses a placeholder header.
 */
export default function McpConnectCard({ endpointPath = '/api/mcp' }: { endpointPath?: string }) {
  const [showSnippet, setShowSnippet] = useState(false);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ''
  );

  const endpoint = (origin || 'https://moviedirector.ai') + endpointPath;

  const snippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            moviedirector: {
              url: endpoint,
              headers: { Authorization: 'Bearer <YOUR_MOVIEDIRECTOR_TOKEN>' },
            },
          },
        },
        null,
        2
      ),
    [endpoint]
  );

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(label + ' copied');
    } catch {
      toast.error('Copy failed — select the text and copy it manually');
    }
  };

  return (
    <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[2px] text-white/40">Studio MCP</div>
          <div className="mt-1 font-medium">Connect Claude or another MCP client</div>
          <p className="mt-1 text-xs leading-relaxed text-white/55">
            Drive MovieDirector.ai studio tools from chat. The Studio For Movie Directors.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-widest text-white/50">Read-only</span>
          <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-widest text-white/50">Dry-run shots</span>
          <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-widest text-[var(--gold)]">No credit spend</span>
        </div>
      </div>

      <div className="mt-4">
        <div className="text-xs text-white/60">Endpoint</div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <code className="flex-1 break-all rounded-xl border border-white/10 bg-[#07060a] px-3 py-2 text-xs text-white/80">{endpoint}</code>
          <button type="button" onClick={() => copy(endpoint, 'MCP endpoint')} className="btn-outline rounded-xl px-4 py-2 text-sm">
            Copy
          </button>
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-white/55">
        Every request must be signed in to your MovieDirector.ai account with an{' '}
        <code className="text-white/75">Authorization: Bearer</code> header. No API keys are embedded in this card or in the
        client config. Unauthenticated requests are rejected.
      </p>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => setShowSnippet((v) => !v)}
          className="text-xs uppercase tracking-widest text-[var(--gold)]"
          aria-expanded={showSnippet}
        >
          {showSnippet ? 'Hide' : 'Show'} client config
        </button>
        {showSnippet && (
          <div className="mt-2">
            <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#07060a] p-3 text-xs text-white/75">{snippet}</pre>
            <button type="button" onClick={() => copy(snippet, 'Client config')} className="btn-outline mt-2 rounded-xl px-4 py-2 text-sm">
              Copy config
            </button>
            <p className="mt-2 text-xs text-white/45">
              Replace the placeholder with your own session token. Never share it. Some desktop clients need a remote MCP
              bridge that supports custom headers.
            </p>
          </div>
        )}
      </div>

      <ul className="mt-4 grid gap-1.5 sm:grid-cols-2">
        {TOOLS.map((tool) => (
          <li key={tool.name} className="rounded-xl border border-white/10 px-3 py-2 text-xs text-white/65">
            <code className="text-white/85">{tool.name}</code>
            <span className="block text-white/50">{tool.label}</span>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-xs leading-relaxed text-white/45">
        Tools currently run in read-only mode, and shot queueing is a dry run that always returns{' '}
        <code className="text-white/70">dispatched: false</code>. Nothing is rendered or charged through MCP.
      </p>
    </div>
  );
}
