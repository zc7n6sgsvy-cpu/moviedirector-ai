import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { verifyProjectAccess } from '@/lib/project-auth';
import {
  SOUNDTRACK_PRESETS,
  normalizeSoundtrackPlan,
  presetsForSlot,
  suggestSoundtrackForScene,
  type SoundtrackSlot,
} from '@/lib/soundtrack';
import type { Shot } from '@/lib/types';
import { compactSoundtrackPlan, hydrateSoundtrackPlan } from '@/lib/soundtrack-assets';

export const dynamic = 'force-dynamic';

function presetsPayload() {
  return SOUNDTRACK_PRESETS.map((p) => ({
    id: p.id,
    label: p.label,
    blurb: p.blurb,
    bpm: p.bpm,
    mood: p.mood,
    defaultIntensity: p.defaultIntensity,
    slots: p.slots,
    defaultDuckUnderDialogue: p.defaultDuckUnderDialogue,
    builtInFallback: p.builtInFallback,
  }));
}

/**
 * GET /api/soundtrack — preset catalog (public, static).
 * With ?projectId=... (auth required) also returns the saved plan and per-scene suggestions.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const projectId = url.searchParams.get('projectId');
  const slotParam = url.searchParams.get('slot');
  const slot: SoundtrackSlot | null =
    slotParam === 'opening' || slotParam === 'closing' || slotParam === 'trailer' || slotParam === 'mid' || slotParam === 'ending' ? slotParam : null;
  const base = {
    presets: presetsPayload(),
    bySlot: {
      opening: presetsForSlot('opening').map((p) => p.id),
      closing: presetsForSlot('closing').map((p) => p.id),
      trailer: presetsForSlot('trailer').map((p) => p.id),
      mid: presetsForSlot('mid').map((p) => p.id),
      ending: presetsForSlot('ending').map((p) => p.id),
    },
  };
  if (!projectId) return NextResponse.json(base);

  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  await dbConnect();
  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const project = access.project;
  const shots = ((project.shots || []) as Shot[]).slice().sort((a, b) => (a.number || 0) - (b.number || 0));
  const suggestions = shots.map((shot, index) => ({
    shotId: shot.id,
    shotNumber: shot.number || index + 1,
    ...suggestSoundtrackForScene(shot, { index, total: shots.length, slot: slot || 'mid' }),
  }));
  return NextResponse.json({
    ...base,
    soundtrack: await hydrateSoundtrackPlan(normalizeSoundtrackPlan(project.get('soundtrack'))),
    suggestions,
  });
}

/** POST /api/soundtrack — save/update project.soundtrack (owner only). */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  const raw = body.soundtrack;
  if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    return NextResponse.json({ error: 'soundtrack must be an object' }, { status: 400 });
  }
  if (raw && typeof raw === 'object') {
    const mid = (raw as Record<string, unknown>).mid;
    if (mid !== undefined && !Array.isArray(mid)) {
      return NextResponse.json({ error: 'soundtrack.mid must be an array' }, { status: 400 });
    }
  }
  await dbConnect();
  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const plan = raw === null ? { mid: [] } : normalizeSoundtrackPlan(raw);
  const stored = await compactSoundtrackPlan(plan, { userId: auth.userId, projectId });
  access.project.set('soundtrack', stored);
  access.project.markModified('soundtrack');
  await access.project.save();
  return NextResponse.json({ ok: true, soundtrack: await hydrateSoundtrackPlan(stored) });
}
