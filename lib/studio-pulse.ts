/**
 * Studio Pulse — compact project metadata for navigation.
 * Client-safe. Never stores full scripts.
 */

export type PulseBucket = 'needs-you' | 'drafts' | 'live';

export type PulseProjectInput = {
  id: string;
  title: string;
  type: string;
  logline?: string;
  script?: string;
  shots?: Array<{ imageUrl?: string; videoUrl?: string; description?: string }>;
  masterRenders?: Array<{ url?: string }>;
  updatedAt: string;
};

export type ProjectIndexMeta = {
  liveProjectIds?: string[];
  activeRenders?: number;
  unreadInbox?: number;
};

export type ProjectIndexRow = {
  id: string;
  title: string;
  type: string;
  bucket: PulseBucket;
  progressPct: number;
  nextAction: string;
  stageLabel: string;
  updatedAt: string;
  thumbnail?: string;
};

export type PulseState = {
  mode: 'idle' | 'rendering' | 'needs-you';
  count: number;
  label: string;
};

const BUCKET_ORDER: Record<PulseBucket, number> = {
  'needs-you': 0,
  drafts: 1,
  live: 2,
};

function clipTitle(value: string): string {
  return String(value || 'Untitled production').trim().slice(0, 80) || 'Untitled production';
}

function shotCounts(project: PulseProjectInput): { total: number; frames: number; clips: number } {
  const shots = Array.isArray(project.shots) ? project.shots : [];
  return {
    total: shots.length,
    frames: shots.filter((shot) => Boolean(shot.imageUrl)).length,
    clips: shots.filter((shot) => Boolean(shot.videoUrl)).length,
  };
}

function hasMaster(project: PulseProjectInput): boolean {
  return Boolean(project.masterRenders?.some((row) => Boolean(row.url)));
}

function progressFor(project: PulseProjectInput): number {
  if (hasMaster(project)) return 100;
  const counts = shotCounts(project);
  const scriptReady = Boolean(project.script?.trim() || project.logline?.trim());
  let pct = scriptReady ? 18 : 6;
  if (counts.total > 0) {
    pct += Math.round((counts.frames / counts.total) * 42);
    pct += Math.round((counts.clips / counts.total) * 32);
  }
  return Math.max(0, Math.min(99, pct));
}

function stageFor(project: PulseProjectInput, live: boolean): { stageLabel: string; nextAction: string } {
  if (live) return { stageLabel: 'Live', nextAction: 'View' };
  const counts = shotCounts(project);
  if (!project.script?.trim() && !project.logline?.trim()) {
    return { stageLabel: 'Concept & Script', nextAction: 'Resume' };
  }
  if (counts.total === 0 || counts.frames === 0) {
    return { stageLabel: 'Episode Shots', nextAction: 'Resume' };
  }
  if (counts.clips < counts.total) {
    return { stageLabel: 'Episode Shots', nextAction: 'Review' };
  }
  return { stageLabel: 'Render & Publish', nextAction: 'Review' };
}

function bucketFor(project: PulseProjectInput, liveIds: Set<string>): PulseBucket {
  if (hasMaster(project) || liveIds.has(project.id)) return 'live';
  const counts = shotCounts(project);
  if (counts.frames > 0 || counts.clips > 0) return 'needs-you';
  return 'drafts';
}

function thumbnailFor(project: PulseProjectInput): string | undefined {
  const url = project.shots?.find((shot) => shot.imageUrl)?.imageUrl;
  return url || undefined;
}

export function buildProjectIndex(
  projects: PulseProjectInput[],
  meta: ProjectIndexMeta = {}
): ProjectIndexRow[] {
  const liveIds = new Set((meta.liveProjectIds || []).filter(Boolean));
  const rows = (Array.isArray(projects) ? projects : []).map((project) => {
    const live = hasMaster(project) || liveIds.has(project.id);
    const bucket = bucketFor(project, liveIds);
    const stage = stageFor(project, live);
    return {
      id: String(project.id),
      title: clipTitle(project.title),
      type: String(project.type || 'film').slice(0, 40),
      bucket,
      progressPct: live ? 100 : progressFor(project),
      nextAction: stage.nextAction,
      stageLabel: stage.stageLabel,
      updatedAt: project.updatedAt || '',
      thumbnail: thumbnailFor(project),
    };
  });

  return rows.sort((a, b) => {
    const bucketDelta = BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket];
    if (bucketDelta !== 0) return bucketDelta;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
}

export function getPulseState(
  index: ProjectIndexRow[],
  opts: { activeRenders?: number; unreadInbox?: number } = {}
): PulseState {
  const activeRenders = Math.max(0, Number(opts.activeRenders) || 0);
  const unreadInbox = Math.max(0, Number(opts.unreadInbox) || 0);
  if (activeRenders > 0) {
    return { mode: 'rendering', count: activeRenders, label: 'Rendering' };
  }
  const needsYou = (index || []).filter((row) => row.bucket === 'needs-you').length;
  const count = needsYou + (unreadInbox > 0 ? unreadInbox : 0);
  if (count > 0) {
    return { mode: 'needs-you', count, label: `${count} ready` };
  }
  return { mode: 'idle', count: 0, label: 'Studio' };
}

export function nextMoveBanner(index: ProjectIndexRow[]): string {
  const next = (index || []).find((row) => row.bucket === 'needs-you') || (index || []).find((row) => row.bucket === 'drafts');
  if (!next) return 'All productions are live. Open the slate or start a new picture.';
  return `${next.nextAction} ${next.title} · ${next.stageLabel}`;
}
