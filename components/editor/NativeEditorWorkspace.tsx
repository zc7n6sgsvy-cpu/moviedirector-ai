'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AgentPromptBar from '@/components/editor/AgentPromptBar';
import CompareVideoPlayer, { type CompareMode } from '@/components/editor/CompareVideoPlayer';
import EditStackDrawer from '@/components/editor/EditStackDrawer';
import {
  addLayer,
  computeActiveStack,
  createEditorProjectState,
  redo,
  restoreLayer,
  setActiveVersion,
  softRemoveLayer,
  toggleLayerVisibility,
  undo,
  updateFinishing,
} from '@/lib/editor/layer-stack';
import { formatTimecode, scopeLabel } from '@/lib/editor/labels';
import { splitShotAt } from '@/lib/editor/shot-cuts';
import type {
  AgentEditPlan,
  EditorProjectState,
  NormalizedBBox,
  ShotAnalysis,
  VideoAnalysisIR,
} from '@/lib/editor/types';
import { LOCAL_FFMPEG_BADGE } from '@/lib/editor/types';
import { readSession } from '@/lib/session';

function editorAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = readSession().token;
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function base64ToUrl(base64: string, mime = 'video/mp4') {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export default function NativeEditorWorkspace() {
  const searchParams = useSearchParams();
  const clipParam = searchParams.get('clip');
  const sampleParam = searchParams.get('sample');
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sample, setSample] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [state, setState] = useState<EditorProjectState | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [region, setRegion] = useState<{ bbox: NormalizedBBox; maskDataUrl: string } | null>(null);
  const [regionSelect, setRegionSelect] = useState(false);
  const [plan, setPlan] = useState<AgentEditPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<CompareMode>('split');
  const [stackOpen, setStackOpen] = useState(false);
  const [playhead, setPlayhead] = useState(0);

  const selectedShot = state?.analysis.shots.find((shot) => shot.shotId === selectedShotId) || null;
  const activeCount = state ? computeActiveStack(state).length : 0;

  const livePreview = useMemo(() => {
    if (!state) return undefined;
    const last = [...computeActiveStack(state)].reverse()[0];
    return {
      gradePreset: state.finishing.gradePreset !== 'none' ? state.finishing.gradePreset : last?.operation === 'grade' ? String(last.params.preset || '') : undefined,
      relight: last?.operation === 'relight' ? String(last.params.preset || 'warm_golden') : undefined,
      cameraMove: last?.operation === 'move_camera' ? String(last.params.move || '') : undefined,
      aspectRatio: state.finishing.aspectRatio,
      titleText: state.finishing.titleCard.enabled ? state.finishing.titleCard.text : last?.operation === 'title_card' ? String(last.params.text || '') : undefined,
      titleColor: state.finishing.titleCard.color,
    };
  }, [state]);

  const analyzePayload = useCallback(async (opts: { file?: File; sample?: boolean; url?: string }) => {
    setBusy('Analyzing clip…');
    setError('');
    try {
      let res: Response;
      if (opts.file) {
        const form = new FormData();
        form.set('file', opts.file);
        res = await fetch('/api/editor/analyze', { method: 'POST', headers: editorAuthHeaders(), body: form });
      } else {
        res = await fetch('/api/editor/analyze', {
          method: 'POST',
          headers: editorAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ sample: opts.sample, url: opts.url }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || data.workerNote || 'Analyze failed');
      const analysis = data.analysis as VideoAnalysisIR;
      const url = opts.file ? URL.createObjectURL(opts.file) : opts.sample ? '/editor/sample-clip.mp4' : opts.url || '';
      setSourceUrl(url);
      setSourceFile(opts.file || null);
      setSample(Boolean(opts.sample));
      setRemoteUrl(opts.url || (opts.sample ? '/editor/sample-clip.mp4' : null));
      const next = createEditorProjectState({
        source: data.source,
        analysis,
      });
      setState(next);
      setSelectedShotId(analysis.shots[0]?.shotId || null);
      setEditedUrl(null);
      setPlan(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not analyze clip');
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => {
    if (sampleParam === '1') void analyzePayload({ sample: true });
    else if (clipParam) void analyzePayload({ url: clipParam });
  }, [sampleParam, clipParam, analyzePayload]);

  async function submitPlan(prompt: string) {
    if (!state) return;
    setPlanning(true);
    setError('');
    try {
      const selection = {
        shotIds: selectedShotId ? [selectedShotId] : [],
        regionType: region ? 'bbox' : 'full_frame',
        bbox: region?.bbox,
        maskDataUrl: region?.maskDataUrl,
        preserveAudio: true,
        timeRange: selectedShot
          ? { startSec: selectedShot.startSec, endSec: selectedShot.endSec }
          : { startSec: 0, endSec: state.analysis.durationSec },
      };
      const res = await fetch('/api/editor/plan', {
        method: 'POST',
        headers: editorAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prompt: prompt.replace(/selected shot/g, selectedShot ? `shot ${selectedShot.index + 1}` : 'shot 1'),
          analysis: state.analysis,
          currentSelection: selection,
          currentLayers: state.editLayers,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Plan failed');
      setPlan(data.plan as AgentEditPlan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not plan edit');
    } finally {
      setPlanning(false);
    }
  }

  async function applyPlan() {
    if (!state || !plan || plan.needsClarification) return;
    setBusy('Applying edit…');
    setError('');
    try {
      const layer = {
        layerId: `pending_${Date.now()}`,
        operation: plan.operation,
        label: plan.summary.slice(0, 80),
        prompt: plan.summary,
        params: plan.params,
        targetScope: plan.targetScope,
        enabled: true,
        activeVersionId: 'pending',
        versions: [],
      };
      let res: Response;
      if (sourceFile) {
        const form = new FormData();
        form.set('file', sourceFile);
        form.set('analysis', JSON.stringify(state.analysis));
        form.set('layer', JSON.stringify(layer));
        res = await fetch('/api/editor/apply', { method: 'POST', headers: editorAuthHeaders(), body: form });
      } else {
        res = await fetch('/api/editor/apply', {
          method: 'POST',
          headers: editorAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            sample,
            url: remoteUrl,
            analysis: state.analysis,
            layer,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok && data.status !== 'preview_simulation' && data.status !== 'client_preview_only') {
        throw new Error(data.error || data.workerNote || 'Apply failed');
      }
      if (data.outputBase64) {
        setEditedUrl(base64ToUrl(data.outputBase64, data.mimeType));
      } else if (data.status === 'preview_simulation') {
        setError(data.message || 'Preview Simulation — API Key Required. Untouched shots stay intact.');
      }
      if (plan.params.aspectRatio && state) {
        setState((current) =>
          current
            ? updateFinishing(current, { aspectRatio: plan.params.aspectRatio as EditorProjectState['finishing']['aspectRatio'] })
            : current
        );
      }
      if (plan.operation === 'title_card') {
        setState((current) =>
          current
            ? updateFinishing(current, {
                titleCard: {
                  enabled: true,
                  text: String(plan.params.text || 'TITLE'),
                  color: String(plan.params.color || '#e8d0a0'),
                  durationSec: 2,
                },
              })
            : current
        );
      }
      setState((current) =>
        current
          ? addLayer(current, {
              operation: plan.operation,
              label: plan.summary.slice(0, 80),
              prompt: plan.summary,
              params: plan.params,
              targetScope: plan.targetScope,
              version: {
                executionMode: data.executionMode || plan.executionMode,
                outputUrl: data.outputBase64 ? 'applied' : undefined,
                warnings: plan.warnings,
              },
            })
          : current
      );
      setPlan(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply edit');
    } finally {
      setBusy('');
    }
  }

  async function exportKind(kind: 'master' | '16:9' | '2.35:1' | '9:16' | 'split_compare') {
    if (!state) return;
    setBusy('Exporting…');
    try {
      let res: Response;
      if (sourceFile) {
        const form = new FormData();
        form.set('file', sourceFile);
        form.set('state', JSON.stringify(state));
        form.set('kind', kind);
        res = await fetch('/api/editor/export', { method: 'POST', headers: editorAuthHeaders(), body: form });
      } else {
        res = await fetch('/api/editor/export', {
          method: 'POST',
          headers: editorAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            sample,
            url: remoteUrl,
            state,
            kind,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || data.workerNote || 'Export failed');
      const url = base64ToUrl(data.outputBase64, data.mimeType);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `moviedirector-edit-${kind.replace(':', 'x')}.mp4`;
      anchor.click();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy('');
    }
  }

  async function cutHere() {
    if (!state) return;
    setState({ ...state, analysis: splitShotAt(state.analysis, playhead || selectedShot?.startSec || 0) });
  }

  if (!state || !sourceUrl) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Native Editor</div>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Mark a moment. Say the change.</h1>
        <p className="mt-3 max-w-xl text-sm text-white/60">
          Upload a clip up to 10 minutes, try the sample, or open a shot from your project. Auto analysis finds shots, then you confirm every edit before it renders.
        </p>
        <div
          className="mt-8 rounded-3xl border border-dashed border-white/20 bg-black/30 p-8 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            if (file) void analyzePayload({ file });
          }}
        >
          <p className="text-sm text-white/70">Drop an MP4, WebM, or MOV here</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="btn-gold rounded-full px-5 py-2 text-sm text-black" onClick={() => fileRef.current?.click()}>
              Upload clip
            </button>
            <button type="button" className="btn-outline rounded-full px-5 py-2 text-sm" onClick={() => void analyzePayload({ sample: true })}>
              Try Sample Clip
            </button>
            <Link href="/studio" className="btn-outline rounded-full px-5 py-2 text-sm">
              Pick from project
            </Link>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void analyzePayload({ file });
            }}
          />
        </div>
        {busy && <p className="mt-4 text-sm text-[var(--gold)]">{busy}</p>}
        {error && <p className="mt-4 text-sm text-red-300">{error}</p>}
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col overflow-x-hidden px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="flex items-center gap-3">
          <Link href="/studio" className="btn-outline rounded-full px-3 py-1.5 text-xs">
            Studio
          </Link>
          <div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Native Editor</div>
            <div className="text-sm text-white">{state.source.title}</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => setState(undo(state))}>
            Undo
          </button>
          <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => setState(redo(state))}>
            Redo
          </button>
          <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => setStackOpen(true)}>
            Edit Stack ({activeCount})
          </button>
          <label className="sr-only" htmlFor="editor-export-kind">
            Export format
          </label>
          <select
            id="editor-export-kind"
            className="rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
            defaultValue="master"
            onChange={(event) => {
              const kind = event.target.value as 'master' | '16:9' | '2.35:1' | '9:16' | 'split_compare';
              event.target.value = 'master';
              void exportKind(kind);
            }}
          >
            <option value="master">Export</option>
            <option value="16:9">Export 16:9</option>
            <option value="2.35:1">Export 2.35:1</option>
            <option value="9:16">Export 9:16</option>
            <option value="split_compare">Split-Compare MP4</option>
          </select>
        </div>
      </div>

      <div className="mt-4 grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.8fr)]">
        <div className="min-w-0 space-y-4">
          <CompareVideoPlayer
            originalUrl={sourceUrl}
            editedUrl={editedUrl}
            compareMode={compareMode}
            onCompareMode={setCompareMode}
            regionSelect={regionSelect}
            livePreview={livePreview}
            posterUrl={state.analysis.shots[0]?.keyframes.mid || state.analysis.shots[0]?.keyframes.start}
            onRegion={(bbox, maskDataUrl) => setRegion({ bbox, maskDataUrl })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`rounded-full px-3 py-1.5 text-xs ${regionSelect ? 'bg-[var(--gold)] text-black' : 'btn-outline'}`}
              onClick={() => setRegionSelect((value) => !value)}
            >
              Select Region (Brush / Box)
            </button>
            <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => void cutHere()}>
              Cut here
            </button>
            <span className="text-xs text-white/45">{LOCAL_FFMPEG_BADGE} for grade, relight, camera, titles, and audio</span>
          </div>
          <ShotStrip
            shots={state.analysis.shots}
            selectedShotId={selectedShotId}
            onSelect={(shot) => {
              setSelectedShotId(shot.shotId);
              setPlayhead(shot.startSec);
            }}
          />
        </div>
        <div className="min-w-0 space-y-4">
          <AgentPromptBar
            planning={planning}
            plan={plan}
            scopeLabel={plan ? scopeLabel(plan.targetScope, state.analysis) : undefined}
            onSubmit={(prompt) => void submitPlan(prompt)}
            onApply={() => void applyPlan()}
            onCancel={() => setPlan(null)}
          />
          {busy && <p className="text-sm text-[var(--gold)]">{busy}</p>}
          {error && <p className="text-sm text-red-300">{error}</p>}
        </div>
      </div>

      <EditStackDrawer
        open={stackOpen}
        layers={state.editLayers}
        finishing={state.finishing}
        onClose={() => setStackOpen(false)}
        onToggle={(layerId) => setState(toggleLayerVisibility(state, layerId))}
        onVersion={(layerId, versionId) => setState(setActiveVersion(state, layerId, versionId))}
        onRemove={(layerId) => setState(softRemoveLayer(state, layerId))}
        onRestore={(layerId) => setState(restoreLayer(state, layerId))}
        onFinishing={(patch) => setState(updateFinishing(state, patch))}
      />
    </div>
  );
}

function ShotStrip({
  shots,
  selectedShotId,
  onSelect,
}: {
  shots: ShotAnalysis[];
  selectedShotId: string | null;
  onSelect: (shot: ShotAnalysis) => void;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-2" aria-label="Shot strip">
      {shots.map((shot) => (
        <button
          key={shot.shotId}
          type="button"
          onClick={() => onSelect(shot)}
          className={`w-36 shrink-0 overflow-hidden rounded-2xl border text-left ${
            selectedShotId === shot.shotId ? 'border-[var(--gold)]' : 'border-white/10'
          }`}
        >
          <div className="aspect-video bg-black">
            {shot.keyframes.mid || shot.keyframes.start ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.keyframes.mid || shot.keyframes.start} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center justify-center text-[10px] text-white/40">Shot {shot.index + 1}</div>
            )}
          </div>
          <div className="space-y-1 p-2">
            <div className="font-mono text-[11px] text-white/70">
              Shot {shot.index + 1} · {formatTimecode(shot.startSec)}
            </div>
            <div className="flex flex-wrap gap-1">
              {shot.dialogueText ? <span className="rounded-full bg-white/10 px-1.5 text-[10px]">Dialogue</span> : null}
              <span className="rounded-full bg-white/10 px-1.5 text-[10px]">
                {shot.motionIntensity >= 0.55 ? 'High motion' : 'Steady'}
              </span>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}
