'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { readSession } from '@/lib/session';
import ScriptIntakeCard from '@/components/ScriptIntakeCard';
import PrivateLabCard, { type PrivateLabCardPlan, type PrivateLabCardSeason } from '@/components/PrivateLabCard';
import EditQualityReportCard, { type EditQualityCardReport } from '@/components/EditQualityReportCard';
import McpConnectCard from '@/components/McpConnectCard';
import UniverseBuilderCard from '@/components/UniverseBuilderCard';

type SavedPlan = PrivateLabCardPlan & { id: string };

/**
 * /lab — Director's Lab. Surfaces the standalone Script Intake, Private Lab,
 * Smart Editor Quality Report, Universe Builder, and MCP connect cards without
 * touching app/page.tsx. Every action here is a dry run: no credits, no renders.
 */
export default function LabPage() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Private Lab state
  const [premise, setPremise] = useState('');
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const [activePlan, setActivePlan] = useState<SavedPlan | null>(null);
  const [draftPlan, setDraftPlan] = useState<PrivateLabCardPlan | null>(null);
  const [labBusy, setLabBusy] = useState(false);
  const [labError, setLabError] = useState<string | null>(null);
  const [labNote, setLabNote] = useState<string | null>(null);

  // Quality report state
  const [report, setReport] = useState<EditQualityCardReport | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [jumpNote, setJumpNote] = useState<string | null>(null);

  const authHeaders = useCallback(
    (json = true): Record<string, string> => ({
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    }),
    [token]
  );

  const loadPlans = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/lab/seasons', { headers: { Authorization: 'Bearer ' + token } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLabError(typeof data.error === 'string' ? data.error : 'Could not load Private Lab plans.');
        return;
      }
      const list = Array.isArray(data.plans) ? (data.plans as SavedPlan[]) : [];
      setPlans(list);
    } catch {
      setLabError('Could not load Private Lab plans.');
    }
  }, [token]);

  useEffect(() => {
    const session = readSession();
    queueMicrotask(() => {
      setToken(session.token);
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (token) queueMicrotask(() => void loadPlans());
  }, [token, loadPlans]);

  async function buildPlan(save: boolean) {
    if (!token || labBusy) return;
    if (!premise.trim()) {
      setLabError('Write a premise or paste a script first.');
      return;
    }
    setLabBusy(true);
    setLabError(null);
    setLabNote(null);
    try {
      const res = await fetch('/api/lab/seasons', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ premise: premise.trim(), requestedSeasons: 5, save }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not build the Private Lab plan.');
      if (save && data.saved) {
        const saved = data.saved as SavedPlan;
        setActivePlan({ ...(data.plan as PrivateLabCardPlan), ...saved });
        setDraftPlan(null);
        setLabNote('Saved to your Private Lab.');
        await loadPlans();
      } else {
        setActivePlan(null);
        setDraftPlan(data.plan as PrivateLabCardPlan);
        setLabNote('Preview only. Save it to edit and reorder seasons.');
      }
    } catch (err) {
      setLabError(err instanceof Error ? err.message : 'Could not build the Private Lab plan.');
    } finally {
      setLabBusy(false);
    }
  }

  async function patchSeason(seasonNumber: number, extra: Record<string, unknown>) {
    if (!token || !activePlan) return;
    const res = await fetch('/api/lab/seasons', {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ id: activePlan.id, seasonNumber, ...extra }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setLabError(typeof data.error === 'string' ? data.error : 'Could not save the season.');
      return;
    }
    if (data.plan) setActivePlan({ ...activePlan, ...(data.plan as SavedPlan), id: activePlan.id });
    setLabNote('Season ' + seasonNumber + ' saved.');
  }

  async function saveSeason(season: PrivateLabCardSeason) {
    await patchSeason(season.seasonNumber, {
      title: season.title,
      seasonArc: season.seasonArc,
      ...(season.seasonCast ? { seasonCast: season.seasonCast } : {}),
      ...(season.castNotes ? { castNotes: season.castNotes } : {}),
    });
  }

  async function exportTeleplay(seasonNumber: number) {
    if (!token || !activePlan) {
      setLabError('Save the plan to your Private Lab before exporting a teleplay.');
      return;
    }
    const res = await fetch(
      '/api/lab/seasons?planId=' + encodeURIComponent(activePlan.id) + '&export=teleplay&season=' + seasonNumber,
      { headers: { Authorization: 'Bearer ' + token } }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setLabError(typeof data.error === 'string' ? data.error : 'Could not export the teleplay.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'private-lab-season-' + seasonNumber + '.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runSampleReport() {
    if (!token || reportBusy) return;
    setReportBusy(true);
    setReportError(null);
    try {
      const sample = await fetch('/editor/sample-analysis.json');
      if (!sample.ok) throw new Error('Sample analysis is unavailable.');
      const analysis = await sample.json();
      const res = await fetch('/api/editor/quality-report', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ analysis }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not build the quality report.');
      setReport((data.report ?? data) as EditQualityCardReport);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Could not build the quality report.');
    } finally {
      setReportBusy(false);
    }
  }

  const shownPlan = activePlan ?? draftPlan;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <header className="mb-8">
        <p className="text-xs uppercase tracking-[2px] text-white/50">The Studio For Movie Directors</p>
        <h1 className="mt-2 text-3xl font-semibold">Director&apos;s Lab</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/70">
          Plan before you spend. Script Intake, Private Lab seasons, the Smart Editor Quality Report, Universe Builder,
          and MCP connect all run as dry runs here: no credits charged and no renders.
        </p>
      </header>

      {ready && !token && (
        <div className="mb-8 rounded-2xl border border-white/10 bg-white/5 p-5 text-sm">
          <p className="text-white/80">Sign in to use the Director&apos;s Lab.</p>
          <div className="mt-3 flex gap-2">
            <Link href="/login" className="btn-gold rounded-full px-4 py-1.5 text-sm text-black">Sign in</Link>
            <Link href="/signup" className="btn-outline rounded-full px-4 py-1.5 text-sm">Create account</Link>
          </div>
        </div>
      )}

      <div className="space-y-8">
        <section aria-labelledby="lab-script" className="space-y-3">
          <h2 id="lab-script" className="text-lg font-medium">1. Script Intake</h2>
          <ScriptIntakeCard token={token ?? undefined} />
        </section>

        <section aria-labelledby="lab-private" className="space-y-3">
          <h2 id="lab-private" className="text-lg font-medium">2. Private Lab Seasons</h2>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <label htmlFor="lab-premise" className="text-xs uppercase tracking-[1.5px] text-white/60">Premise or script</label>
            <textarea
              id="lab-premise"
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              rows={3}
              placeholder="A retired stunt double is pulled back for one last picture..."
              className="director-input mt-2 w-full rounded-2xl p-3 text-sm"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!token || labBusy} onClick={() => void buildPlan(false)} className="btn-outline rounded-full px-4 py-1.5 text-sm disabled:opacity-50">
                Preview 5 seasons
              </button>
              <button type="button" disabled={!token || labBusy} onClick={() => void buildPlan(true)} className="btn-gold rounded-full px-4 py-1.5 text-sm text-black disabled:opacity-50">
                Build and save to Private Lab
              </button>
            </div>
            {plans.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-white/70">
                <span>Saved plans:</span>
                {plans.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { setActivePlan(p); setDraftPlan(null); setLabNote(null); }}
                    className={'rounded-full border px-3 py-1 ' + (activePlan?.id === p.id ? 'border-white/60 text-white' : 'border-white/15')}
                  >
                    {p.title || 'Untitled plan'}
                  </button>
                ))}
              </div>
            )}
            {labError && <p role="alert" className="mt-3 text-sm text-rose-300">{labError}</p>}
            {labNote && <p className="mt-3 text-sm text-white/60">{labNote}</p>}
          </div>
          {shownPlan && (
            <PrivateLabCard
              key={(activePlan?.id ?? 'draft') + '-' + shownPlan.seasons.length}
              plan={shownPlan}
              onSaveSeason={activePlan ? saveSeason : undefined}
              onReorderEpisodes={activePlan ? (seasonNumber, order) => patchSeason(seasonNumber, { reorderEpisodes: order }) : undefined}
              onExportTeleplay={activePlan ? exportTeleplay : undefined}
            />
          )}
        </section>

        <section aria-labelledby="lab-quality" className="space-y-3">
          <h2 id="lab-quality" className="text-lg font-medium">3. Smart Editor Quality Report</h2>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={!token || reportBusy} onClick={() => void runSampleReport()} className="btn-outline rounded-full px-4 py-1.5 text-sm disabled:opacity-50">
              {reportBusy ? 'Scoring sample…' : 'Score the sample clip'}
            </button>
            <Link href="/studio/editor" className="text-sm text-white/60 underline-offset-4 hover:underline">Open the Native Editor</Link>
          </div>
          {reportError && <p role="alert" className="text-sm text-rose-300">{reportError}</p>}
          {jumpNote && <p className="text-sm text-white/60">{jumpNote}</p>}
          {report && (
            <EditQualityReportCard
              report={report}
              onJumpToShot={(t) => setJumpNote('Jump target: ' + (t.shotId ? t.shotId + ' at ' : '') + t.seekSec.toFixed(1) + 's. Open the Native Editor to review it.')}
            />
          )}
        </section>

        <section aria-labelledby="lab-universe" className="space-y-3">
          <h2 id="lab-universe" className="text-lg font-medium">4. Universe Builder</h2>
          <UniverseBuilderCard token={token ?? undefined} />
        </section>

        <section aria-labelledby="lab-mcp" className="space-y-3">
          <h2 id="lab-mcp" className="text-lg font-medium">5. Connect via MCP</h2>
          <McpConnectCard />
        </section>
      </div>
    </main>
  );
}
