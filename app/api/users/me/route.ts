import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Project from '@/models/Project';
import FeedItem from '@/models/FeedItem';
import { requireAuth } from '@/lib/auth';
import { sanitizeOwnerPartners } from '@/lib/studio-profile';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { mergeBrandWatermark, normalizeBrandWatermark } from '@/lib/brand-watermark';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { readJsonObject } from '@/lib/request-json';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select('-passwordHash');
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const projectCount = await Project.countDocuments({ userId: auth.userId });
  const publishedCount = await FeedItem.countDocuments({ creatorId: auth.userId });

  return NextResponse.json({
    id: user._id.toString(),
    username: user.username,
    displayName: user.displayName || user.username,
    studioName: user.studioName || user.displayName || user.username,
    bio: user.bio || '',
    avatarUrl: user.avatarUrl,
    bannerUrl: user.bannerUrl,
    brandWatermark: normalizeBrandWatermark(user.brandWatermark),
    crew: user.crew || [],
    partners: user.partners || [],
    partnerRosterPublic: Boolean(user.partnerRosterPublic),
    trainingDataOptOut: Boolean(user.trainingDataOptOut),
    email: user.email || null,
    plan: user.plan || 'free',
    planStatus: user.planStatus || 'active',
    creditBalance: user.creditBalance ?? 0,
    trialTokensRemaining: user.trialTokensRemaining ?? 0,
    trialTokensGranted: user.trialTokensGranted ?? 0,
    trialTokensUsed: user.trialTokensUsed ?? 0,
    trialStillsRemaining: user.trialStillsRemaining ?? 0,
    trialStillsGranted: user.trialStillsGranted ?? 0,
    trialStillsUsed: user.trialStillsUsed ?? 0,
    projectCount,
    publishedCount,
    createdAt: user.createdAt,
  });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  await dbConnect();
  const current = await User.findById(auth.userId);
  if (!current) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const updates: Record<string, unknown> = {};
  if (body.displayName !== undefined) updates.displayName = String(body.displayName).trim().slice(0, 50);
  if (body.studioName !== undefined) updates.studioName = String(body.studioName).trim().slice(0, 80);
  if (body.bio !== undefined) updates.bio = String(body.bio).trim().slice(0, 600);
  if (body.avatarUrl !== undefined) {
    if (body.avatarUrl === '' || body.avatarUrl == null) updates.avatarUrl = '';
    else {
      const avatarUrl = sanitizeHttpsUrl(String(body.avatarUrl), 500);
      if (!avatarUrl) return NextResponse.json({ error: 'avatarUrl must be a public https URL' }, { status: 400 });
      updates.avatarUrl = avatarUrl;
    }
  }
  if (body.bannerUrl !== undefined) {
    if (body.bannerUrl === '' || body.bannerUrl == null) updates.bannerUrl = '';
    else {
      const bannerUrl = sanitizeHttpsUrl(String(body.bannerUrl), 500);
      if (!bannerUrl) return NextResponse.json({ error: 'bannerUrl must be a public https URL' }, { status: 400 });
      updates.bannerUrl = bannerUrl;
    }
  }
  if (body.partnerRosterPublic !== undefined) updates.partnerRosterPublic = Boolean(body.partnerRosterPublic);
  if (body.trainingDataOptOut !== undefined) updates.trainingDataOptOut = Boolean(body.trainingDataOptOut);
  if (body.brandWatermark !== undefined) {
    updates.brandWatermark = mergeBrandWatermark(current.brandWatermark, body.brandWatermark as Parameters<typeof mergeBrandWatermark>[1]);
  }
  if (body.crew !== undefined) {
    updates.crew = Array.isArray(body.crew)
      ? body.crew
          .map((row: { name?: string; role?: string; username?: string }) => ({
            name: String(row?.name || '').trim().slice(0, 80),
            role: String(row?.role || '').trim().slice(0, 80),
            username: row?.username ? String(row.username).trim().slice(0, 40) : undefined,
          }))
          .filter((row: { name: string; role: string }) => row.name && row.role)
          .slice(0, 40)
      : [];
  }
  if (body.partners !== undefined) {
    updates.partners = sanitizeOwnerPartners(body.partners, current.partners);
  }

  const user = await User.findByIdAndUpdate(auth.userId, { $set: updates }, RETURN_AFTER).select('-passwordHash');
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  return NextResponse.json({
    id: user._id.toString(),
    username: user.username,
    displayName: user.displayName || user.username,
    studioName: user.studioName || user.displayName || user.username,
    bio: user.bio || '',
    avatarUrl: user.avatarUrl,
    bannerUrl: user.bannerUrl,
    brandWatermark: normalizeBrandWatermark(user.brandWatermark),
    crew: user.crew || [],
    partners: user.partners || [],
    partnerRosterPublic: Boolean(user.partnerRosterPublic),
    trainingDataOptOut: Boolean(user.trainingDataOptOut),
  });
}
