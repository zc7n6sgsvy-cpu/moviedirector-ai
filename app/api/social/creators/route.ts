import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { getUserFromToken } from '@/lib/auth';
import { serverError, suggestCreators } from '@/lib/social-server';

export async function GET(req: NextRequest) {
  const limit = Math.min(12, Math.max(1, Math.floor(Number(req.nextUrl.searchParams.get('limit') || 6)) || 6));
  try {
    await dbConnect();
    const viewer = getUserFromToken(req);
    const creators = await suggestCreators(viewer?.userId ?? null, limit);
    return NextResponse.json({ creators });
  } catch (err) {
    return serverError('GET /api/social/creators', err);
  }
}
