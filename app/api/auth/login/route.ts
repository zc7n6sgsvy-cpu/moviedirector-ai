import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import bcrypt from 'bcryptjs';
import { getJwtSecret, signAuthToken } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { rateLimit, clientIp } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(`login:${clientIp(request)}`, 30, 15 * 60 * 1000);
    if (!limited.ok) {
      return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 });
    }

    let jwtSecret: string;
    try {
      jwtSecret = getJwtSecret();
    } catch {
      return NextResponse.json(
        { error: 'Server auth is not configured (JWT_SECRET). Add it in Vercel and redeploy.', code: 'JWT_SECRET_MISSING' },
        { status: 503 }
      );
    }

    let body: { username?: unknown; password?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password required' }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    await dbConnect();
    const user = await User.findOne({ username: username.toLowerCase() });
    if (!user) {
      logSecurityEvent('login_failed', { route: '/api/auth/login', ip: clientIp(request), reason: 'user_not_found' });
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      logSecurityEvent('login_failed', { route: '/api/auth/login', ip: clientIp(request), userId: user._id.toString(), reason: 'bad_password' });
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    const token = signAuthToken({ userId: user._id.toString(), username: user.username }, jwtSecret);
    logSecurityEvent('login_succeeded', { route: '/api/auth/login', userId: user._id.toString() });

    return NextResponse.json({ token, user: { id: user._id.toString(), username: user.username } });
  } catch (err) {
    console.error('Login error:', err);
    const message = err instanceof Error ? err.message : 'Login failed';
    if (/MONGODB|mongo|ServerSelection|whitelist/i.test(message)) {
      return NextResponse.json(
        { error: 'Database unavailable. Check MONGODB_URI and Atlas Network Access.', code: 'DB_ERROR' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Login failed. Try again.' }, { status: 500 });
  }
}