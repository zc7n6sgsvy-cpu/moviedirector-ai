import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from '@/lib/ids';

export type AuthUser = { userId: string; username: string; isDemo?: boolean };

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1') {
      throw new Error('JWT_SECRET must be set in production');
    }
    return 'dev-secret-change-in-prod';
  }
  return secret;
}

function asAuthUser(payload: unknown): AuthUser | null {
  if (!payload || typeof payload !== 'object') return null;
  const userId = (payload as { userId?: unknown }).userId;
  const username = (payload as { username?: unknown }).username;
  if (typeof userId !== 'string' || typeof username !== 'string') return null;
  if (!isValidObjectId(userId) || !username.trim()) return null;
  const isDemo = (payload as { isDemo?: unknown }).isDemo === true;
  return isDemo ? { userId, username, isDemo: true } : { userId, username };
}

export function getUserFromToken(req: NextRequest): AuthUser | null {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  try {
    const token = auth.slice('Bearer '.length).trim();
    if (!token) return null;
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    return asAuthUser(payload);
  } catch {
    return null;
  }
}

export function requireAuth(req: NextRequest): AuthUser | { error: string; status: number } {
  const user = getUserFromToken(req);
  if (!user) return { error: 'Unauthorized', status: 401 };
  return user;
}
