'use client';

import React, { useState } from 'react';
import Link from 'next/link';

type Status = 'idle' | 'saving' | 'success' | 'error';

export default function NewsletterUnsubscribeForm({
  tokenResult,
}: {
  tokenResult?: { ok: boolean; message: string } | null;
}) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'saving') return;
    setStatus('saving');
    setMessage(null);
    try {
      const res = await fetch('/api/newsletter/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus('error');
        setMessage(typeof data.error === 'string' ? data.error : 'Could not update this subscription.');
        return;
      }
      setStatus('success');
      setMessage(
        typeof data.message === 'string'
          ? data.message
          : 'If that address was on the list, it is now unsubscribed.'
      );
    } catch {
      setStatus('error');
      setMessage('Could not update this subscription. Try again in a moment.');
    }
  }

  return (
    <div className="director-card rounded-3xl p-5 sm:p-6">
      {tokenResult ? (
        <p
          role="status"
          className={`text-sm ${tokenResult.ok ? 'text-[var(--tungsten)]' : 'text-red-300'}`}
        >
          {tokenResult.message}
        </p>
      ) : (
        <form onSubmit={onSubmit} noValidate>
          <label htmlFor="newsletter-unsubscribe-email" className="text-xs uppercase tracking-[1.5px] text-white/60">
            Email
          </label>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <input
              id="newsletter-unsubscribe-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="director@studio.com"
              className="director-input w-full rounded-2xl px-4 py-3 text-sm"
            />
            <button
              type="submit"
              disabled={status === 'saving'}
              className="btn-outline shrink-0 rounded-full px-5 py-3 text-sm disabled:opacity-60"
            >
              {status === 'saving' ? 'Updating…' : 'Unsubscribe'}
            </button>
          </div>
        </form>
      )}
      {message && (
        <p
          role="status"
          className={`mt-3 text-sm ${status === 'error' ? 'text-red-300' : 'text-[var(--tungsten)]'}`}
        >
          {message}
        </p>
      )}
      <p className="mt-4 text-xs text-white/45">
        <Link href="/newsletter" className="text-[var(--gold)] underline-offset-2 hover:underline">
          Back to the newsletter
        </Link>
      </p>
    </div>
  );
}
