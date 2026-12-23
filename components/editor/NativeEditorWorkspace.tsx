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
import { analyzeVideoInBrowser } from '@/lib/editor/browser-analyzer';
import { DEFAULT_GENRE_LOOK, GENRE_LOOKS, genreLook, type GenreLookId } from '@/lib/editor/genre-looks';
import {
  APPLY_PREVIEW_MESSAGE,
  BROWSER_PREVIEW_BADGE,
  BROWSER_PREVIEW_MESSAGE,
  EXPORT_UNAVAILABLE_MESSAGE,
  friendlyEditorError,
} from '@/lib/editor/preview-messages';
import { getSampleAnalysis, SAMPLE_SOURCE } from '@/lib/editor/sample-analysis';
import { splitShotAt } from '@/lib/editor/shot-cuts';
import type {
  AgentEditPlan,
  EditorProjectState,
  NormalizedBBox,
  EditLayer,
  ShotAnalysis,
  VideoAnalysisIR,
} from '@/lib/editor/types';
import { isExecutionMode, LOCAL_FFMPEG_BADGE } from '@/lib/editor/types';

const STARTER_PROMPTS = [
  { label: 'Relight shot 1 with warm golden hour', prompt: 'relight shot 1 warm golden hour' },
  { label: 'Give shot 2 a teal & orange grade', prompt: 'grade shot 2 teal orange' },
  { label: 'Slowly zoom in on shot 3', prompt: 'zoom in slowly on shot 3' },
  { label: 'Make it widescreen 2.35:1', prompt: 'crop to widescreen 2.35:1' },
];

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
  const [browserPreview, setBrowserPreview] = useState(false);
  const [previewNotice, setPreviewNotice] = useState('');
  const [retryAction, setRetryAction] = useState<null | (() => void)>(null);
  const [genre, setGenre] = useState<GenreLookId>(DEFAULT_GENRE_LOOK);
  const [draftPrompt, setDraftPrompt] = useState('');
  const pendingPromptRef = useRef('');
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const lastExportKindRef = useRef<'master' | '16:9' | '2.35:1' | '9:16' | 'split_compare'>('master');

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

  const openClip = useCallback(
    (
      source: EditorProjectState['source'],
      analysis: VideoAnalysisIR,
      url: string,
      opts: { file?: File; sample?: boolean; remoteUrl?: string | null; preview?: boolean }
    ) => {
      setSourceUrl(url);
      setSourceFile(opts.file || null);
      setSample(Boolean(opts.sample));
      setRemoteUrl(opts.remoteUrl ?? null);
      setState(createEditorProjectState({ source, analysis }));
      setSelectedShotId(analysis.shots[0]?.shotId || null);
      setEditedUrl(null);
      setPlan(null);
      setBrowserPreview(Boolean(opts.preview));
      setPreviewNotice(opts.preview ? BROWSER_PREVIEW_MESSAGE : '');
      setRetryAction(null);
      if (pendingPromptRef.current) {
        setDraftPrompt(pendingPromptRef.current);
        pendingPromptRef.current = '';
      }
    },
    []
  );

  const analyzePayload = useCallback(async (opts: { file?: File; sample?: boolean; url?: string }) => {
    setBusy('Analyzing clip…');
    setError('');
    setRetryAction(null);
    try {
      let res: Response;
      if (opts.file) {
        const form = new FormData();
        form.set('file', opts.file);
        res = await fetch('/api/editor/analyze', { method: 'POST', body: form });
      } else {
        res = await fetch('/api/editor/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sample: opts.sample, url: opts.url }),
        });
      }
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (data.status === 'client_preview_only' || !data.analysis) {
        if (!res.ok && data.status !== 'client_preview_only') {
          throw new Error(friendlyEditorError(data.error, 'Could not open this clip. Please try again.'));
        }
        // Server video analysis unavailable: fall back without dead-ending.
        if (opts.sample) {
          const analysis = getSampleAnalysis();
          openClip({ ...SAMPLE_SOURCE, origin: analysis.footageOrigin }, analysis, SAMPLE_SOURCE.url, {
            sample: true,
            remoteUrl: SAMPLE_SOURCE.url,
            preview: true,
          });
          return;
        }
        const localUrl = opts.file ? URL.createObjectURL(opts.file) : opts.url || '';
        if (!localUrl) throw new Error('Could not open this clip. Please try again.');
        setBusy('Reading clip in Browser Preview…');
        const analysis = await analyzeVideoInBrowser(localUrl, { clipId: opts.file ? 'upload' : 'remote-clip' });
        openClip(
          {
            clipId: analysis.clipId,
            title: opts.file?.name || 'Project clip',
            url: opts.url || '',
            origin: analysis.footageOrigin,
          },
          analysis,
          localUrl,
          { file: opts.file, remoteUrl: opts.url || null, preview: true }
        );
        return;
      }
      if (!res.ok) throw new Error(friendlyEditorError(data.error, 'Could not open this clip. Please try again.'));
      const analysis = data.analysis as VideoAnalysisIR;
      const url = opts.file ? URL.createObjectURL(opts.file) : opts.sample ? '/editor/sample-clip.mp4' : opts.url || '';
      openClip(data.source, analysis, url, {
        file: opts.file,
        sample: opts.sample,
        remoteUrl: opts.url || (opts.sample ? '/editor/sample-clip.mp4' : null),
        preview: data.previewFallback === true,
      });
    } catch (err) {
      setError(friendlyEditorError(err instanceof Error ? err.message : '', 'Could not open this clip. Please try again.'));
      setRetryAction(() => () => void analyzePayload(opts));
    } finally {
      setBusy('');
    }
  }, [openClip]);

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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.replace(/selected shot/g, selectedShot ? `shot ${selectedShot.index + 1}` : 'shot 1'),
          analysis: state.analysis,
          currentSelection: selection,
          currentLayers: state.editLayers,
          genre,
          styleProfile:
            state.analysis.styleProfile && state.analysis.styleProfile !== 'unspecified'
              ? state.analysis.styleProfile
              : genre === DEFAULT_GENRE_LOOK
                ? null
                : genre,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(friendlyEditorError(data.error, 'Could not plan this edit. Please try again.'));
      setPlan(data.plan as AgentEditPlan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not plan edit');
    } finally {
      setPlanning(false);
    }
  }

  /** Render the full active edit stack for a preview. Later requests cancel earlier ones. */
  const renderStackPreview = useCallback(
    async (target: EditorProjectState, pendingLayer?: EditLayer) => {
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const seq = ++previewSeqRef.current;
      const layers = computeActiveStack(target);
      if (!layers.length && !pendingLayer) {
        setEditedUrl(null);
        return { status: 'empty' as const };
      }
      const payloadLayers = pendingLayer ? [...layers, pendingLayer] : layers;
      const layer = pendingLayer || payloadLayers[payloadLayers.length - 1];
      let res: Response;
      if (sourceFile) {
        const form = new FormData();
        form.set('file', sourceFile);
        form.set('analysis', JSON.stringify(target.analysis));
        form.set('layer', JSON.stringify(layer));
        form.set('layers', JSON.stringify(payloadLayers));
        form.set('finishing', JSON.stringify(target.finishing));
        res = await fetch('/api/editor/apply', { method: 'POST', body: form, signal: controller.signal });
      } else {
        res = await fetch('/api/editor/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sample,
            url: remoteUrl,
            analysis: target.analysis,
            layer,
            layers: payloadLayers,
            finishing: target.finishing,
          }),
          signal: controller.signal,
        });
      }
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (seq !== previewSeqRef.current) return { status: 'stale' as const };
      if (data.status === 'client_preview_only') {
        setBrowserPreview(true);
        setPreviewNotice(APPLY_PREVIEW_MESSAGE);
        return { status: 'client_preview_only' as const, data };
      }
      if (!res.ok && data.status !== 'preview_simulation') {
        throw new Error(friendlyEditorError(data.error, 'Could not render this edit. Please try again.'));
      }
      if (data.outputBase64) {
        setEditedUrl(base64ToUrl(data.outputBase64, data.mimeType));
      }
      return { status: String(data.status || 'ok'), data };
    },
    [remoteUrl, sample, sourceFile]
  );

  const refreshPreview = useCallback(
    (next: EditorProjectState) => {
      setState(next);
      setBusy('Updating preview…');
      renderStackPreview(next)
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(friendlyEditorError(err instanceof Error ? err.message : '', 'Could not update the preview.'));
        })
        .finally(() => setBusy(''));
    },
    [renderStackPreview]
  );

  async function applyPlan() {
    if (!state || !plan || plan.needsClarification) return;
    setBusy('Applying edit…');
    setError('');
    try {
      const layer: EditLayer = {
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
      const result = await renderStackPreview(state, layer);
      if (result.status === 'stale') return;
      const data = (result.data || {}) as Record<string, unknown>;
      if (data.status === 'preview_simulation') {
        setError(typeof data.message === 'string' ? data.message : 'Preview Simulation — API Key Required. Untouched shots stay intact.');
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
                executionMode: isExecutionMode(data.executionMode) ? data.executionMode : plan.executionMode,
                outputUrl: data.outputBase64 ? 'applied' : undefined,
                warnings: plan.warnings,
              },
            })
          : current
      );
      setPlan(null);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(friendlyEditorError(err instanceof Error ? err.message : '', 'Could not apply this edit. Please try again.'));
      }
    } finally {
      setBusy('');
    }
  }

  async function exportKind(kind: 'master' | '16:9' | '2.35:1' | '9:16' | 'split_compare') {
    if (!state) return;
    lastExportKindRef.current = kind;
    setBusy('Exporting…');
    setError('');
    try {
      let res: Response;
      if (sourceFile) {
        const form = new FormData();
        form.set('file', sourceFile);
        form.set('state', JSON.stringify(state));
        form.set('kind', kind);
        res = await fetch('/api/editor/export', { method: 'POST', body: form });
      } else {
        res = await fetch('/api/editor/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sample,
            url: remoteUrl,
            state,
            kind,
          }),
        });
      }
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (data.status === 'client_preview_only' || (!res.ok && /ffmpeg/i.test(String(data.error || '')))) {
        setBrowserPreview(true);
        setError(EXPORT_UNAVAILABLE_MESSAGE);
        setRetryAction(() => () => void exportKind(kind));
        return;
      }
      if (!res.ok || !data.outputBase64) {
        throw new Error(friendlyEditorError(data.error, 'Export failed. Please try again.'));
      }
      setRetryAction(null);
      const url = base64ToUrl(data.outputBase64, data.mimeType);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `moviedirector-edit-${kind.replace(':', 'x')}.mp4`;
      anchor.click();
    } catch (err) {
      setError(friendlyEditorError(err instanceof Error ? err.message : '', 'Export failed. Please try again.'));
      setRetryAction(() => () => void exportKind(kind));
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
        <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">AI Video Editor</div>
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Edit any scene by describing the change.</h1>
        <p className="mt-3 max-w-xl text-sm text-white/65">
          Upload a video or try the sample. Pick a shot, type what you want changed, like relighting, color, or camera
          movement, and preview it before and after. Everything else in your clip stays untouched.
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
          <p className="text-sm text-white/70">Drop an MP4, WebM, or MOV here (up to 10 minutes)</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="btn-gold rounded-full px-6 py-2.5 text-sm font-semibold text-black" onClick={() => fileRef.current?.click()}>
              Upload clip
            </button>
            <button
              type="button"
              className="rounded-full border border-[var(--gold)]/70 bg-[var(--gold)]/10 px-6 py-2.5 text-sm font-semibold text-[var(--gold)]"
              onClick={() => void analyzePayload({ sample: true })}
            >
              ▶ Try Sample Clip
            </button>
          </div>
          <p className="mt-4 text-xs text-white/45">
            Already have a project?{' '}
            <Link href="/studio" className="underline decoration-white/30 underline-offset-2 hover:text-white">
              Pick from project
            </Link>{' '}
            (opens your Studio)
          </p>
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

        <div className="mt-6">
          <p className="text-xs uppercase tracking-[0.18em] text-white/45">New here? Try one of these on the sample</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {STARTER_PROMPTS.map((starter) => (
              <button
                key={starter.label}
                type="button"
                className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-white/80 hover:border-[var(--gold)]/60 hover:text-white"
                onClick={() => {
                  pendingPromptRef.current = starter.prompt;
                  void analyzePayload({ sample: true });
                }}
              >
                {starter.label}
              </button>
            ))}
          </div>
        </div>
        {busy && <p className="mt-4 text-sm text-[var(--gold)]">{busy}</p>}
        {error && (
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-red-300">
            <span>{error}</span>
            {retryAction && (
              <button type="button" className="btn-outline rounded-full px-3 py-1 text-xs" onClick={() => retryAction()}>
                Retry
              </button>
            )}
          </div>
        )}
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
          <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => refreshPreview(undo(state))}>
            Undo
          </button>
          <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => refreshPreview(redo(state))}>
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
        <div className="order-1 min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          <CompareVideoPlayer
            originalUrl={sourceUrl}
            editedUrl={editedUrl}
            compareMode={compareMode}
            onCompareMode={setCompareMode}
            regionSelect={regionSelect}
            livePreview={livePreview}
            showCompareControls={state.editLayers.length > 0}
            posterUrl={state.analysis.shots[0]?.keyframes.mid || state.analysis.shots[0]?.keyframes.start}
            onRegion={(bbox, maskDataUrl) => setRegion({ bbox, maskDataUrl })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`rounded-full px-3 py-1.5 text-xs ${regionSelect ? 'bg-[var(--gold)] text-black' : 'btn-outline'}`}
              onClick={() => setRegionSelect((value) => !value)}
            >
              {regionSelect ? 'Done selecting' : 'Select Region'}
            </button>
            <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => void cutHere()}>
              Cut here
            </button>
            {regionSelect && <span className="text-xs text-white/60">Drag a box to target a region, or tap a spot.</span>}
            {region && !regionSelect && (
              <button type="button" className="btn-outline rounded-full px-3 py-1.5 text-xs" onClick={() => setRegion(null)}>
                Clear region
              </button>
            )}
            {browserPreview ? (
              <span className="rounded-full border border-[var(--gold)]/60 px-2.5 py-1 text-[11px] text-[var(--gold)]">{BROWSER_PREVIEW_BADGE}</span>
            ) : (
              <span className="text-xs text-white/45">{LOCAL_FFMPEG_BADGE} for grade, relight, camera, titles, and audio</span>
            )}
          </div>
        </div>
        <div className="order-3 min-w-0 lg:col-start-1 lg:row-start-2">
          <ShotStrip
            shots={state.analysis.shots}
            selectedShotId={selectedShotId}
            onSelect={(shot) => {
              setSelectedShotId(shot.shotId);
              setPlayhead(shot.startSec);
            }}
          />
        </div>
        <div className="order-2 min-w-0 space-y-4 lg:col-start-2 lg:row-start-1 lg:row-span-2">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="editor-genre-look" className="text-xs uppercase tracking-[0.18em] text-white/50">
              Genre / Look
            </label>
            <select
              id="editor-genre-look"
              className="rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
              value={genre}
              onChange={(event) => setGenre(event.target.value as GenreLookId)}
            >
              {GENRE_LOOKS.map((look) => (
                <option key={look.id} value={look.id}>
                  {look.label}
                </option>
              ))}
            </select>
            <span className="text-[11px] text-white/45">{genreLook(genre).styleHint}</span>
          </div>
          <AgentPromptBar
            chips={genreLook(genre).chips}
            initialPrompt={draftPrompt}
            planning={planning}
            plan={plan}
            scopeLabel={plan ? scopeLabel(plan.targetScope, state.analysis) : undefined}
            onSubmit={(prompt) => void submitPlan(prompt)}
            onApply={() => void applyPlan()}
            onCancel={() => setPlan(null)}
          />
          {browserPreview && previewNotice && (
            <div className="rounded-2xl border border-[var(--gold)]/40 bg-[var(--gold)]/5 p-3 text-xs text-white/80" role="status">
              <div className="text-[10px] uppercase tracking-[0.2em] text-[var(--gold)]">{BROWSER_PREVIEW_BADGE}</div>
              <p className="mt-1">{previewNotice}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1 text-xs"
                  onClick={() =>
                    void analyzePayload(sourceFile ? { file: sourceFile } : sample ? { sample: true } : { url: remoteUrl || undefined })
                  }
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1 text-xs"
                  onClick={() => {
                    setPreviewNotice('');
                    document.querySelector<HTMLInputElement>('input[aria-label="What should change?"]')?.focus();
                  }}
                >
                  Plan your edit anyway
                </button>
              </div>
            </div>
          )}
          {busy && <p className="text-sm text-[var(--gold)]">{busy}</p>}
          {error && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-red-300">
              <span>{error}</span>
              {retryAction && (
                <button type="button" className="btn-outline rounded-full px-3 py-1 text-xs" onClick={() => retryAction()}>
                  Retry
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <EditStackDrawer
        open={stackOpen}
        layers={state.editLayers}
        finishing={state.finishing}
        onClose={() => setStackOpen(false)}
        onToggle={(layerId) => refreshPreview(toggleLayerVisibility(state, layerId))}
        onVersion={(layerId, versionId) => refreshPreview(setActiveVersion(state, layerId, versionId))}
        onRemove={(layerId) => refreshPreview(softRemoveLayer(state, layerId))}
        onRestore={(layerId) => refreshPreview(restoreLayer(state, layerId))}
        onFinishing={(patch) => refreshPreview(updateFinishing(state, patch))}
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
