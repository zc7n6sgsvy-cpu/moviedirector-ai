import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { diffProjectAuthorship } from '@/lib/authorship-trail';
import { recordAuthorshipEvents } from '@/lib/authorship-record';

const ALLOWED_FIELDS = [
  'title',
  'type',
  'logline',
  'concept',
  'synopsis',
  'style',
  'berserker',
  'shots',
  'characters',
  'script',
  'worldBible',
  'continuity',
  'generationSettings',
  'brandKit',
  'brandFusion',
  'adFormatId',
  'environments',
  'defaultEnvironmentId',
  'directorsMarkInserted',
  'calibrationReport',
  'isPublic',
  'isFirstCut',
  'firstCutPath',
  'format',
  'episodes',
  'scenes',
  'seasons',
  'assetRig',
  'commercialBreaks',
  'props',
  'masterRenders',
] as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  await dbConnect();
  const project = await Project.findOne({ _id: id, userId: auth.userId });
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  return NextResponse.json(serializeDoc(project.toObject()));
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  const body = await req.json();
  await dbConnect();

  const existing = await Project.findOne({ _id: id, userId: auth.userId });
  if (!existing) return NextResponse.json({ error: 'Project not found' }, { status: 404 });

  const updates: Record<string, unknown> = {};
  for (const field of ALLOWED_FIELDS) {
    if (field in body) updates[field] = body[field];
  }
  updates.updatedAt = new Date();

  const before = existing.toObject();
  const project = await Project.findOneAndUpdate(
    { _id: id, userId: auth.userId },
    { $set: updates },
    RETURN_AFTER
  );

  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });

  const drafts = diffProjectAuthorship(before, project.toObject());
  if (drafts.length) {
    await recordAuthorshipEvents(id, { userId: auth.userId, username: auth.username }, drafts);
  }

  const refreshed = await Project.findOne({ _id: id, userId: auth.userId });
  return NextResponse.json(serializeDoc((refreshed || project).toObject()));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  await dbConnect();
  const result = await Project.deleteOne({ _id: id, userId: auth.userId });
  if (!result.deletedCount) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}