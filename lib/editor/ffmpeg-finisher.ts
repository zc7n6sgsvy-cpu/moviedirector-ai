import { copyFile, writeFile } from 'fs/promises';
import path from 'path';
import {
  buildBrandWatermarkFfmpegArgs,
  normalizeBrandWatermark,
  type BrandWatermarkSettings,
} from '@/lib/brand-watermark';
import { computeActiveStack } from '@/lib/editor/layer-stack';
import {
  ffmpegSupportsDrawtext,
  mediaHasAudioStream,
  runFfmpeg,
  UNIFORM_AUDIO_ARGS,
  UNIFORM_VIDEO_ARGS,
} from '@/lib/editor/ffmpeg-runtime';
import type {
  EditLayer,
  EditorAspectRatio,
  FinishingState,
  EditorProjectState,
  GradePreset,
  NormalizedBBox,
  TargetScope,
  VideoAnalysisIR,
} from '@/lib/editor/types';

export type ExportKind = 'master' | '16:9' | '2.35:1' | '9:16' | 'split_compare';

export type FinishResult = {
  outputPath: string;
  width: number;
  height: number;
  kind: ExportKind;
};

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

function even(n: number): number {
  const v = Math.max(2, Math.round(n));
  return v % 2 === 0 ? v : v + 1;
}

export function canvasForAspect(
  aspect: EditorAspectRatio,
  sourceWidth: number,
  sourceHeight: number
): { width: number; height: number; filter: string } {
  if (aspect === '9:16') {
    const width = 1080;
    const height = 1920;
    return {
      width,
      height,
      filter: `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`,
    };
  }
  if (aspect === '2.35:1') {
    const width = even(sourceWidth >= 1280 ? 1920 : Math.max(1280, sourceWidth));
    const height = even(width / 2.35);
    return {
      width,
      height,
      filter: `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`,
    };
  }
  const width = sourceWidth >= 1600 ? 1920 : 1280;
  const height = sourceWidth >= 1600 ? 1080 : 720;
  return {
    width,
    height,
    filter: `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
  };
}

function gradeFilter(preset: GradePreset | string | undefined): string | null {
  switch (preset) {
    case 'teal_orange':
      return 'eq=contrast=1.08:saturation=1.12,colorbalance=rs=0.08:gs=-0.02:bs=-0.06:rm=0.04:bm=-0.03';
    case 'warm_film':
      return 'eq=contrast=1.05:saturation=1.06:gamma=1.04,colorbalance=rs=0.1:gs=0.03:bs=-0.08';
    case 'noir':
      return 'hue=s=0,eq=contrast=1.25:brightness=-0.03';
    case 'spring_daylight':
      return 'eq=contrast=1.04:saturation=1.1:brightness=0.03,colorbalance=gs=0.04:bs=0.03';
    case 'muted_drama':
      return 'eq=contrast=1.1:saturation=0.78:gamma=0.98';
    default:
      return null;
  }
}

function relightFilter(preset: string | undefined): string {
  switch (preset) {
    case 'cool_night':
      return 'eq=brightness=-0.04:contrast=1.08,colorbalance=bs=0.12:rs=-0.06,vignette=PI/5';
    case 'moody_rim':
      return 'eq=contrast=1.16:brightness=-0.05,vignette=PI/4';
    case 'bright_lift':
      return 'eq=brightness=0.08:contrast=1.04:saturation=1.05';
    case 'warm_golden':
    default:
      return 'eq=brightness=0.04:saturation=1.12,colorbalance=rs=0.12:gs=0.04:bs=-0.1,vignette=PI/6';
  }
}

function cameraFilter(move: string | undefined, width: number, height: number): string {
  const w = even(width);
  const h = even(height);
  switch (move) {
    case 'pull_out':
      return `scale=${even(w * 1.12)}:${even(h * 1.12)},crop=${w}:${h}:'(iw-ow)/2':'(ih-oh)/2'`;
    case 'pan_left':
      return `scale=${even(w * 1.16)}:${h},crop=${w}:${h}:'(iw-ow)*0.15':'(ih-oh)/2'`;
    case 'pan_right':
      return `scale=${even(w * 1.16)}:${h},crop=${w}:${h}:'(iw-ow)*0.85':'(ih-oh)/2'`;
    case 'drift':
      return `scale=${even(w * 1.1)}:${even(h * 1.1)},crop=${w}:${h}:'(iw-ow)/2+8':'(ih-oh)/2'`;
    case 'push_in':
    default:
      return `scale=${even(w * 1.18)}:${even(h * 1.18)},crop=${w}:${h}:'(iw-ow)/2':'(ih-oh)/2'`;
  }
}

function bboxPixels(bbox: NormalizedBBox | undefined, width: number, height: number) {
  const box = bbox || { x: 0.35, y: 0.35, w: 0.3, h: 0.3 };
  const x = Math.max(0, Math.round(box.x * width));
  const y = Math.max(0, Math.round(box.y * height));
  const w = Math.max(2, Math.min(width - x, Math.round(box.w * width)));
  const h = Math.max(2, Math.min(height - y, Math.round(box.h * height)));
  return { x, y, w: even(w), h: even(h) };
}


function assColor(hex: string): string {
  const clean = hex.replace('#', '').replace('0x', '');
  const full = clean.length === 6 ? clean : 'e8d0a0';
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);
  return `&H00${b}${g}${r}&`.toUpperCase();
}

function assEscape(text: string): string {
  return text.replace(/\\/g, '').replace(/[{}]/g, '').replace(/\r?\n/g, ' ').slice(0, 80);
}

/**
 * Build a centered title as an ASS subtitle file, used when the ffmpeg build
 * has no drawtext filter (e.g. ffmpeg-static on serverless hosts).
 */
async function writeTitleAss(
  file: string,
  text: string,
  color: string,
  fontSize: number,
  width: number,
  height: number,
  boxed: boolean
): Promise<string> {
  const borderStyle = boxed ? 3 : 1;
  const outline = boxed ? 12 : 0;
  const back = boxed ? '&H59000000&' : '&H00000000&';
  const content = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${even(width)}`,
    `PlayResY: ${even(height)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Title,DejaVu Sans,${fontSize},${assColor(color)},&H000000FF&,${back},${back},0,0,0,0,100,100,0,0,${borderStyle},${outline},0,5,20,20,20,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,9:59:59.00,Title,,0,0,0,,${assEscape(text)}`,
    '',
  ].join('\n');
  await writeFile(file, content, 'utf8');
  return file;
}

function assFilterPath(file: string): string {
  return file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function escapeDrawtext(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'").slice(0, 80);
}

function layerAppliesToShot(layer: EditLayer, shotId: string, shotStart: number, shotEnd: number): boolean {
  const scope = layer.targetScope;
  if (scope.shotIds.length && !scope.shotIds.includes(shotId)) return false;
  if (scope.timeRange && (scope.timeRange.endSec <= shotStart || scope.timeRange.startSec >= shotEnd)) return false;
  return true;
}

function videoFiltersForLayers(
  layers: EditLayer[],
  shotId: string,
  shotStart: number,
  shotEnd: number,
  width: number,
  height: number,
  titleAssFiles?: Map<string, string>
): { vf: string[]; complex?: string } {
  const vf: string[] = [];
  let complex: string | undefined;
  for (const layer of layers) {
    if (!layerAppliesToShot(layer, shotId, shotStart, shotEnd)) continue;
    if (layer.operation === 'grade') {
      const filter = gradeFilter(String(layer.params.preset || 'teal_orange'));
      if (filter) vf.push(filter);
    } else if (layer.operation === 'relight') {
      vf.push(relightFilter(String(layer.params.preset || 'warm_golden')));
    } else if (layer.operation === 'move_camera') {
      vf.push(cameraFilter(String(layer.params.move || 'push_in'), width, height));
    } else if (layer.operation === 'title_card') {
      const text = escapeDrawtext(String(layer.params.text || layer.label || 'TITLE'));
      const color = String(layer.params.color || 'white').replace('#', '0x');
      const assFile = titleAssFiles?.get(layer.layerId);
      if (assFile) {
        vf.push(`ass=filename='${assFilterPath(assFile)}'`);
      } else {
        vf.push(
          `drawtext=fontfile=${FONT}:text='${text}':fontcolor=${color}:fontsize=42:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.35:boxborderw=16`
        );
      }
    } else if (layer.operation === 'brush_region_edit') {
      const box = bboxPixels(layer.targetScope.bbox, width, height);
      const mode = String(layer.params.mode || 'blur');
      let region = `boxblur=8:1`;
      if (mode === 'desaturate') region = 'hue=s=0';
      else if (mode === 'tint') region = 'colorbalance=rs=0.25:gs=-0.05:bs=-0.08';
      else if (mode === 'spotlight') region = 'eq=brightness=0.12:contrast=1.08';
      complex = `[0:v]split[base][tmp];[tmp]crop=${box.w}:${box.h}:${box.x}:${box.y},${region}[reg];[base][reg]overlay=${box.x}:${box.y}`;
    }
  }
  return { vf, complex };
}

async function renderSegment(opts: {
  src: string;
  dest: string;
  startSec: number;
  endSec: number;
  width: number;
  height: number;
  layers: EditLayer[];
  shotId: string;
  preserveAudio: boolean;
  hasAudio: boolean;
}): Promise<void> {
  const duration = Math.max(0.04, opts.endSec - opts.startSec);
  let titleAssFiles: Map<string, string> | undefined;
  const titleLayers = opts.layers.filter((layer) => layer.operation === 'title_card');
  if (titleLayers.length && !(await ffmpegSupportsDrawtext())) {
    titleAssFiles = new Map();
    for (const layer of titleLayers) {
      const text = escapeDrawtext(String(layer.params.text || layer.label || 'TITLE'));
      const color = String(layer.params.color || 'white');
      const file = path.join(path.dirname(opts.dest), `title-${path.basename(opts.dest)}-${layer.layerId.replace(/[^a-z0-9_-]/gi, '')}.ass`);
      titleAssFiles.set(layer.layerId, await writeTitleAss(file, text, color, 42, opts.width, opts.height, true));
    }
  }
  const { vf, complex } = videoFiltersForLayers(
    opts.layers,
    opts.shotId,
    opts.startSec,
    opts.endSec,
    opts.width,
    opts.height,
    titleAssFiles
  );
  const args = ['-y', '-ss', String(opts.startSec), '-t', String(duration), '-i', opts.src];
  if (!opts.hasAudio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  }
  if (complex) {
    args.push('-filter_complex', `${complex},format=yuv420p[v]`, '-map', '[v]');
    args.push('-map', opts.hasAudio ? '0:a:0' : '1:a:0');
  } else {
    const chain = [...vf, 'format=yuv420p'].join(',');
    args.push('-vf', chain);
    if (!opts.hasAudio) {
      args.push('-map', '0:v:0', '-map', '1:a:0');
    }
  }
  if (!opts.preserveAudio && opts.hasAudio) {
    args.push('-af', 'volume=0');
  }
  args.push(...UNIFORM_VIDEO_ARGS, ...UNIFORM_AUDIO_ARGS, '-shortest', opts.dest);
  await runFfmpeg(args);
}

async function concatSegments(workDir: string, parts: string[], dest: string): Promise<void> {
  const listPath = path.join(workDir, `concat-${path.basename(dest)}.txt`);
  await writeFile(listPath, parts.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n'));
  await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', dest]);
}

async function applyAudioFinishing(
  src: string,
  dest: string,
  finishing: EditorProjectState['finishing'],
  hasAudio: boolean
): Promise<void> {
  const filters: string[] = [];
  if (finishing.normalizeLufs) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  if (finishing.duckMusicUnderDialogue) filters.push('acompressor=threshold=-18dB:ratio=3:attack=20:release=180');
  if (finishing.jlCutCrossfadeMs > 0) {
    const sec = (finishing.jlCutCrossfadeMs / 1000).toFixed(3);
    filters.push(`afade=t=in:st=0:d=${sec}`);
  }
  const args = ['-y', '-i', src];
  if (!hasAudio) {
    await copyFile(src, dest);
    return;
  }
  if (filters.length) args.push('-af', filters.join(','));
  args.push('-c:v', 'copy', ...UNIFORM_AUDIO_ARGS, dest);
  await runFfmpeg(args);
}

async function applyAspect(src: string, dest: string, aspect: EditorAspectRatio, width: number, height: number): Promise<{ width: number; height: number }> {
  const canvas = canvasForAspect(aspect, width, height);
  await runFfmpeg(['-y', '-i', src, '-vf', `${canvas.filter},format=yuv420p`, ...UNIFORM_VIDEO_ARGS, '-c:a', 'copy', dest]);
  return { width: canvas.width, height: canvas.height };
}

async function applyGlobalGrade(src: string, dest: string, preset: GradePreset): Promise<void> {
  const filter = gradeFilter(preset);
  if (!filter || preset === 'none') {
    await copyFile(src, dest);
    return;
  }
  await runFfmpeg(['-y', '-i', src, '-vf', `${filter},format=yuv420p`, ...UNIFORM_VIDEO_ARGS, '-c:a', 'copy', dest]);
}

async function applyTitleCards(
  workDir: string,
  src: string,
  dest: string,
  finishing: EditorProjectState['finishing'],
  width: number,
  height: number
): Promise<void> {
  const cards: Array<{ text: string; color: string; duration: number; kind: 'title' | 'end' }> = [];
  if (finishing.titleCard.enabled && finishing.titleCard.text) {
    cards.push({
      text: finishing.titleCard.text,
      color: finishing.titleCard.color || '#e8d0a0',
      duration: finishing.titleCard.durationSec || 2,
      kind: 'title',
    });
  }
  if (finishing.endCard.enabled && finishing.endCard.text) {
    cards.push({
      text: finishing.endCard.text,
      color: finishing.endCard.color || '#e8d0a0',
      duration: finishing.endCard.durationSec || 2,
      kind: 'end',
    });
  }
  if (!cards.length) {
    await copyFile(src, dest);
    return;
  }
  const parts: string[] = [];
  const title = cards.find((card) => card.kind === 'title');
  const end = cards.find((card) => card.kind === 'end');
  if (title) {
    const cardPath = path.join(workDir, 'title-card.mp4');
    await renderCard(cardPath, title.text, title.color, title.duration, width, height);
    parts.push(cardPath);
  }
  parts.push(src);
  if (end) {
    const cardPath = path.join(workDir, 'end-card.mp4');
    await renderCard(cardPath, end.text, end.color, end.duration, width, height);
    parts.push(cardPath);
  }
  await concatSegments(workDir, parts, dest);
}

async function renderCard(dest: string, text: string, color: string, duration: number, width: number, height: number) {
  const fontColor = color.replace('#', '0x');
  let textFilter = `drawtext=fontfile=${FONT}:text='${escapeDrawtext(text)}':fontcolor=${fontColor}:fontsize=48:x=(w-text_w)/2:y=(h-text_h)/2,format=yuv420p`;
  if (!(await ffmpegSupportsDrawtext())) {
    const assFile = await writeTitleAss(`${dest}.ass`, text, color, 48, width, height, false);
    textFilter = `ass=filename='${assFilterPath(assFile)}',format=yuv420p`;
  }
  await runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=black:s=${even(width)}x${even(height)}:d=${duration}:r=24`,
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=48000:cl=stereo:d=${duration}`,
    '-vf',
    textFilter,
    ...UNIFORM_VIDEO_ARGS,
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    dest,
  ]);
}

async function applyWatermark(
  src: string,
  dest: string,
  width: number,
  height: number,
  settings?: BrandWatermarkSettings | null
): Promise<void> {
  if (!settings?.imageUrl) {
    await copyFile(src, dest);
    return;
  }
  const local = settings.imageUrl.startsWith('/')
    ? path.join(process.cwd(), 'public', settings.imageUrl.replace(/^\/+/, ''))
    : settings.imageUrl.startsWith(process.cwd())
      ? settings.imageUrl
      : null;
  if (!local) {
    await copyFile(src, dest);
    return;
  }
  const overlaySettings = {
    ...normalizeBrandWatermark({
      ...settings,
      enabled: true,
      imageUrl: 'https://cdn.example/brand-watermark.png',
    }),
    enabled: true,
  };
  const args = buildBrandWatermarkFfmpegArgs({
    inputPath: src,
    watermarkPath: local,
    outputPath: dest,
    videoWidth: width,
    videoHeight: height,
    settings: overlaySettings,
    override: 'on',
  });
  if (!args) {
    await copyFile(src, dest);
    return;
  }
  await runFfmpeg(args);
}

export async function renderEditedTimeline(opts: {
  sourcePath: string;
  workDir: string;
  state: EditorProjectState;
}): Promise<string> {
  const analysis = opts.state.analysis;
  const layers = computeActiveStack(opts.state);
  const hasAudio = analysis.hasAudio || (await mediaHasAudioStream(opts.sourcePath));
  const shots = analysis.shots.length
    ? analysis.shots
    : [{ shotId: `${analysis.clipId}-shot-1`, index: 0, startSec: 0, endSec: analysis.durationSec }];
  const parts: string[] = [];
  for (const shot of shots) {
    const dest = path.join(opts.workDir, `shot-${shot.index}.mp4`);
    const preserveAudio = layers.every((layer) => layer.targetScope.preserveAudio !== false);
    await renderSegment({
      src: opts.sourcePath,
      dest,
      startSec: shot.startSec,
      endSec: shot.endSec,
      width: analysis.width,
      height: analysis.height,
      layers,
      shotId: shot.shotId,
      preserveAudio,
      hasAudio,
    });
    parts.push(dest);
  }
  const joined = path.join(opts.workDir, 'joined.mp4');
  if (parts.length === 1) await copyFile(parts[0], joined);
  else await concatSegments(opts.workDir, parts, joined);
  return joined;
}

export async function finishEditorExport(opts: {
  sourcePath: string;
  workDir: string;
  state: EditorProjectState;
  kind?: ExportKind;
  watermark?: BrandWatermarkSettings | null;
}): Promise<FinishResult> {
  const kind = opts.kind || 'master';
  const edited = await renderEditedTimeline(opts);
  const audioPath = path.join(opts.workDir, 'audio-finished.mp4');
  const hasAudio = await mediaHasAudioStream(edited);
  await applyAudioFinishing(edited, audioPath, opts.state.finishing, hasAudio);

  const graded = path.join(opts.workDir, 'graded.mp4');
  await applyGlobalGrade(audioPath, graded, opts.state.finishing.gradePreset);

  const aspect: EditorAspectRatio =
    kind === '9:16' || kind === '2.35:1' || kind === '16:9' ? kind : opts.state.finishing.aspectRatio;
  const framed = path.join(opts.workDir, 'framed.mp4');
  const canvas = await applyAspect(graded, framed, aspect, opts.state.analysis.width, opts.state.analysis.height);

  const carded = path.join(opts.workDir, 'carded.mp4');
  await applyTitleCards(opts.workDir, framed, carded, opts.state.finishing, canvas.width, canvas.height);

  let current = carded;
  if (opts.state.finishing.brandWatermarkEnabled) {
    const marked = path.join(opts.workDir, 'watermarked.mp4');
    await applyWatermark(carded, marked, canvas.width, canvas.height, opts.watermark);
    current = marked;
  }

  if (kind === 'split_compare') {
    const compare = path.join(opts.workDir, 'split-compare.mp4');
    await renderSplitCompare(opts.sourcePath, current, compare, canvas.width, canvas.height);
    return { outputPath: compare, width: canvas.width * 2, height: canvas.height, kind };
  }

  const outputPath = path.join(opts.workDir, `export-${kind.replace(':', 'x')}.mp4`);
  await copyFile(current, outputPath);
  return { outputPath, width: canvas.width, height: canvas.height, kind };
}

export async function renderSplitCompare(
  originalPath: string,
  editedPath: string,
  dest: string,
  width: number,
  height: number
): Promise<void> {
  const w = even(width);
  const h = even(height);
  await runFfmpeg([
    '-y',
    '-i',
    originalPath,
    '-i',
    editedPath,
    '-filter_complex',
    `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1[l];` +
      `[1:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1[r];` +
      `[l][r]hstack=inputs=2,format=yuv420p[v]`,
    '-map',
    '[v]',
    '-map',
    '1:a:0?',
    ...UNIFORM_VIDEO_ARGS,
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    dest,
  ]);
}

export async function applySingleLayerPreview(opts: {
  sourcePath: string;
  workDir: string;
  analysis: VideoAnalysisIR;
  layer: EditLayer;
}): Promise<string> {
  const state: EditorProjectState = {
    source: { clipId: opts.analysis.clipId, title: 'preview', url: '', origin: opts.analysis.footageOrigin },
    analysis: opts.analysis,
    editLayers: [opts.layer],
    history: { past: [], future: [] },
    finishing: {
      aspectRatio: '16:9',
      gradePreset: 'none',
      normalizeLufs: false,
      duckMusicUnderDialogue: false,
      jlCutCrossfadeMs: 0,
      titleCard: { enabled: false, text: '' },
      endCard: { enabled: false, text: '' },
      brandWatermarkEnabled: false,
    },
  };
  return renderEditedTimeline({ sourcePath: opts.sourcePath, workDir: opts.workDir, state });
}

export { formatTimecode, scopeLabel } from '@/lib/editor/labels';

/**
 * Render the preview for the whole active edit stack (not just the newest
 * layer) so stacked edits stay visible. Disabled / soft-removed layers are
 * skipped. Optional finishing applies the global grade preset.
 */
export async function renderLayerStackPreview(opts: {
  sourcePath: string;
  workDir: string;
  analysis: VideoAnalysisIR;
  layers: EditLayer[];
  finishing?: FinishingState;
}): Promise<string> {
  const state: EditorProjectState = {
    source: { clipId: opts.analysis.clipId, title: 'preview', url: '', origin: opts.analysis.footageOrigin },
    analysis: opts.analysis,
    editLayers: opts.layers,
    history: { past: [], future: [] },
    finishing: {
      aspectRatio: '16:9',
      gradePreset: 'none',
      normalizeLufs: false,
      duckMusicUnderDialogue: false,
      jlCutCrossfadeMs: 0,
      titleCard: { enabled: false, text: '' },
      endCard: { enabled: false, text: '' },
      brandWatermarkEnabled: false,
    },
  };
  const edited = await renderEditedTimeline({ sourcePath: opts.sourcePath, workDir: opts.workDir, state });
  if (opts.finishing && opts.finishing.gradePreset !== 'none') {
    const graded = path.join(opts.workDir, 'stack-graded.mp4');
    await applyGlobalGrade(edited, graded, opts.finishing.gradePreset);
    return graded;
  }
  return edited;
}
