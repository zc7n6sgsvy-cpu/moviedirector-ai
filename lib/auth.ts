import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from '@/lib/ids';
import { logSecurityEvent } from '@/lib/security-log';

export type AuthUser = { userId: string; username: string };

export const AUTH_TOKEN_TTL = '7d';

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

export function signAuthToken(user: AuthUser, secret?: string): string {
  return jwt.sign(
    { userId: user.userId, username: user.username },
    secret ?? getJwtSecret(),
    { algorithm: 'HS256', expiresIn: AUTH_TOKEN_TTL }
  );
}

function asAuthUser(payload: unknown): AuthUser | null {
  if (!payload || typeof payload !== 'object') return null;
  const userId = (payload as { userId?: unknown }).userId;
  const username = (payload as { username?: unknown }).username;
  if (typeof userId !== 'string' || typeof username !== 'string') return null;
  if (!isValidObjectId(userId) || !username.trim()) return null;
  return { userId, username };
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
    logSecurityEvent('auth_invalid', {
      route: req.nextUrl?.pathname,
      reason: 'jwt_verify_failed',
    });
    return null;
  }
}

export function requireAuth(req: NextRequest): AuthUser | { error: string; status: number } {
  const user = getUserFromToken(req);
  if (!user) return { error: 'Unauthorized', status: 401 };
  return user;
}
