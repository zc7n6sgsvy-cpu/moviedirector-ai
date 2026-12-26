import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import bcrypt from 'bcryptjs';
import { getJwtSecret, signAuthToken } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { PLANS } from '@/lib/plans';
import { grantCredits } from '@/lib/billing';
import { grantSignupTrialTokens } from '@/lib/trial-ledger';
import { trialTokenGrant } from '@/lib/trial-tokens';
import { liveFreeFirstCutAllowance } from '@/lib/vendor-credit-gate';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(`signup:${clientIp(request)}`, 20, 60 * 60 * 1000);
    if (!limited.ok) {
      return NextResponse.json(
        { error: 'Too many signups from this network. Wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    let body: { username?: string; password?: string; email?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';

    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password required' }, { status: 400 });
    }

    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Enter a valid email, or leave it blank' }, { status: 400 });
    }

    if (!/^[a-z0-9_]{3,24}$/.test(username.toLowerCase())) {
      return NextResponse.json(
        { error: 'Username must be 3-24 chars: letters, numbers, underscore' },
        { status: 400 }
      );
    }

    let jwtSecret: string;
    try {
      jwtSecret = getJwtSecret();
    } catch {
      console.error('JWT_SECRET missing in production');
      return NextResponse.json(
        {
          error: 'Server auth is not configured (JWT_SECRET). Add it in Vercel env and redeploy.',
          code: 'JWT_SECRET_MISSING',
        },
        { status: 503 }
      );
    }

    await dbConnect();

    const existing = await User.findOne({ username: username.toLowerCase() });
    if (existing) {
      return NextResponse.json({ error: 'Username taken' }, { status: 409 });
    }

    const freePlan = PLANS.free;
    // Live free First Cut generations are 0 unless vendor/partner credits remain.
    const liveFree = await liveFreeFirstCutAllowance();
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      username: username.toLowerCase(),
      passwordHash,
      email: email?.toLowerCase() || undefined,
      plan: 'free',
      planStatus: 'active',
      creditBalance: 0,
      trialTokensRemaining: 0,
      trialTokensGranted: 0,
      trialTokensUsed: 0,
      trialStillsRemaining: 0,
      trialStillsGranted: 0,
      trialStillsUsed: 0,
      firstCutStatus: 'not_started',
      firstCutFreeImagesRemaining: liveFree.images,
      firstCutFreeVideosRemaining: liveFree.videos,
      hasUsedTrial: false,
      onboardingStep: 'first_cut',
    });

    if (freePlan.signupCredits > 0) {
      await grantCredits(user._id.toString(), freePlan.signupCredits, 'signup_grant', {
        description: `Welcome grant — ${freePlan.signupCredits} credits`,
      }).catch((err) => console.error('signup grantCredits failed', err));
    }

    const trialTokens = await grantSignupTrialTokens(user._id.toString()).catch((err) => {
      console.error('signup trial token grant failed', err);
      return 0;
    });

    if (email) {
      import('@/lib/beehiiv').then(({ subscribeToBeehiiv }) => {
        subscribeToBeehiiv(email, username).catch(() => {});
      });
      import('@/lib/sendgrid').then(({ sendWelcomeEmail }) => {
        sendWelcomeEmail(email, username).catch(() => {});
      });
    }

    const token = signAuthToken({ userId: user._id.toString(), username: user.username }, jwtSecret);
    logSecurityEvent('signup_succeeded', { route: '/api/auth/signup', userId: user._id.toString() });

    const refreshed = await User.findById(user._id).select('creditBalance plan trialTokensRemaining trialStillsRemaining');

    return NextResponse.json({
      token,
      user: {
        id: user._id.toString(),
        username: user.username,
        plan: refreshed?.plan || 'free',
        creditBalance: refreshed?.creditBalance ?? 0,
        trialTokensRemaining: refreshed?.trialTokensRemaining ?? trialTokens ?? trialTokenGrant(),
        trialStillsRemaining: refreshed?.trialStillsRemaining ?? 0,
        firstCutStatus: 'not_started',
        onboarding: 'first_cut',
      },
    });
  } catch (err) {
    console.error('Signup error:', err);
    const message = err instanceof Error ? err.message : 'Signup failed';
    // Never leak stack; give actionable hints for common ops mistakes
    if (/JWT_SECRET/i.test(message)) {
      return NextResponse.json(
        { error: 'Server auth is not configured (JWT_SECRET). Add it in Vercel and redeploy.', code: 'JWT_SECRET_MISSING' },
        { status: 503 }
      );
    }
    if (/MONGODB|mongo|ServerSelection|whitelist/i.test(message)) {
      return NextResponse.json(
        { error: 'Database unavailable. Check MONGODB_URI and Atlas Network Access.', code: 'DB_ERROR' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Signup failed. Try again in a moment.', code: 'SIGNUP_FAILED' }, { status: 500 });
  }
}