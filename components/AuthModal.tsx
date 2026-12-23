'use client';

import React, { useMemo, useState } from 'react';
import { consumeReturnTo } from '@/lib/session';

type AuthModalProps = {
  open: boolean;
  onClose: () => void;
  onSuccess: (data: { token: string; user: { id: string; username: string } }) => void;
  initialMode?: 'login' | 'signup';
  redirectOnSuccess?: boolean;
};

export default function AuthModal({
  open,
  onClose,
  onSuccess,
  initialMode = 'login',
  redirectOnSuccess = false,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>(initialMode);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState(false);

  const usernameHint = useMemo(() => {
    if (mode !== 'signup' || !username) return '';
    return /^[a-z0-9_]{3,24}$/.test(username.trim().toLowerCase())
      ? 'Studio handle looks good.'
      : 'Use 3–24 letters, numbers, or underscores.';
  }, [mode, username]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser) {
      setError('Enter your studio username.');
      setLoading(false);
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      setLoading(false);
      return;
    }
    if (mode === 'signup') {
      if (!/^[a-z0-9_]{3,24}$/.test(cleanUser)) {
        setError('Username must be 3-24 chars: letters, numbers, underscore only');
        setLoading(false);
        return;
      }
      if (password !== confirm) {
        setError('Passwords do not match.');
        setLoading(false);
        return;
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('Enter a valid email, or leave it blank.');
        setLoading(false);
        return;
      }
    }

    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUser,
          password,
          ...(mode === 'signup' && email ? { email: email.trim() } : {}),
        }),
      });

      let data: { error?: string; token?: string; user?: { id: string; username: string }; code?: string } = {};
      try {
        data = await res.json();
      } catch {
        setError(
          res.status === 500 || res.status === 503
            ? 'The studio could not reach its database. Try again in a moment.'
            : `Request failed (${res.status}). Try again.`
        );
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      if (!data.token || !data.user) {
        setError('Invalid server response. Try again.');
        return;
      }
      onSuccess(data as { token: string; user: { id: string; username: string } });
      onClose();
      setUsername('');
      setEmail('');
      setPassword('');
      setConfirm('');
      if (redirectOnSuccess) {
        window.location.href = consumeReturnTo(mode === 'signup' ? '/studio' : '/');
      }
    } catch {
      setError('Network error. Check connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    setForgotSuccess(false);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim().toLowerCase() }),
      });
      if (res.ok) {
        setForgotSuccess(true);
      } else {
        const data = await res.json();
        setError(data.error || 'Failed to send reset email');
      }
    } catch {
      setError('Network error. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 px-4">
      <div className="w-full max-w-md rounded-3xl border border-[var(--gold)]/20 bg-[#0e0c12] p-8 shadow-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <div className="marquee-kicker mb-1">{mode === 'signup' ? 'Open a studio' : 'Return to the lot'}</div>
            <h2 className="font-display text-3xl tracking-tight">
              {mode === 'forgot' ? 'Reset password' : mode === 'login' ? 'Sign in' : 'Create your studio'}
            </h2>
          </div>
          <button onClick={onClose} className="text-white/50 hover:text-white" aria-label="Close">✕</button>
        </div>

        {mode === 'forgot' ? (
          <form onSubmit={handleForgot} className="space-y-4">
            <p className="text-sm text-white/70">Enter your username and we will email a reset link if an address is on file.</p>
            <div>
              <label className="mb-1 block text-xs uppercase tracking-widest text-white/50">Username</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="director-input w-full rounded-xl px-4 py-3"
                required
                autoComplete="username"
              />
            </div>
            {error && <p className="text-sm text-red-400">{error}</p>}
            {forgotSuccess && <p className="text-sm text-green-400">If an account exists with an email, a reset link was sent.</p>}
            <button type="submit" disabled={loading} className="btn-gold w-full rounded-2xl py-3 text-sm disabled:opacity-50">
              {loading ? 'Sending…' : 'Send Reset Link'}
            </button>
            <button type="button" onClick={() => { setMode('login'); setForgotSuccess(false); setError(''); }} className="mt-2 w-full text-sm text-white/60 hover:text-white">Back to login</button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs uppercase tracking-widest text-white/50">Username</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="director-input w-full rounded-xl px-4 py-3"
                required
                autoComplete="username"
              />
              {usernameHint && <p className="mt-1 text-xs text-white/45">{usernameHint}</p>}
            </div>
            {mode === 'signup' && (
              <p className="rounded-2xl border border-[var(--gold)]/25 bg-[var(--gold)]/8 px-4 py-3 text-sm text-white/75">
                Direct your free First Cut: 5 free frames + 3 free clips with Grok Imagine. Join the repertory feed, message directors in the Inbox, and publish your picture. Continuity Lock unlocks with paid or Pro credits.
              </p>
            )}
            {mode === 'signup' && (
              <div>
                <label className="mb-1 block text-xs uppercase tracking-widest text-white/50">Email (optional, for resets)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="director-input w-full rounded-xl px-4 py-3"
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs uppercase tracking-widest text-white/50">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="director-input w-full rounded-xl px-4 py-3"
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>
            {mode === 'signup' && (
              <div>
                <label className="mb-1 block text-xs uppercase tracking-widest text-white/50">Confirm password</label>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className="director-input w-full rounded-xl px-4 py-3"
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
              </div>
            )}

            {error && <p className="text-sm text-red-400">{error}</p>}

            <button type="submit" disabled={loading} className="btn-gold w-full rounded-2xl py-3 text-sm disabled:opacity-50">
              {loading ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create studio account'}
            </button>
          </form>
        )}

        {mode !== 'forgot' && (
          <>
            {mode === 'login' && (
              <button type="button" onClick={() => setMode('forgot')} className="mt-2 w-full text-center text-xs text-white/50 hover:text-white">
                Forgot password?
              </button>
            )}
            <button
              onClick={() => {
                setMode(mode === 'login' ? 'signup' : 'login');
                setEmail('');
                setConfirm('');
                setError('');
              }}
              className="mt-4 w-full text-center text-sm text-white/60 hover:text-white"
            >
              {mode === 'login' ? 'Need a studio? Sign up' : 'Already directing here? Sign in'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
