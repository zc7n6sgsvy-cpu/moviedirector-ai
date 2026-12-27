'use client';

import React, { useState } from 'react';
import Link from 'next/link';

type Status = 'idle' | 'saving' | 'success' | 'duplicate' | 'error';

export default function NewsletterSignupForm() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [unsubscribePath, setUnsubscribePath] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'saving') return;
    setStatus('saving');
    setMessage(null);
    setUnsubscribePath(null);

    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus('error');
        setMessage(typeof data.error === 'string' ? data.error : 'Could not save this subscription.');
        return;
      }
      if (data.alreadySubscribed) {
        setStatus('duplicate');
        setMessage(typeof data.message === 'string' ? data.message : 'This email is already subscribed.');
        return;
      }
      setStatus('success');
      setMessage(typeof data.message === 'string' ? data.message : 'You are subscribed.');
      if (typeof data.unsubscribePath === 'string') setUnsubscribePath(data.unsubscribePath);
    } catch {
      setStatus('error');
      setMessage('Could not save this subscription. Try again in a moment.');
    }
  }

  return (
    <form onSubmit={onSubmit} className="director-card rounded-3xl p-5 sm:p-6" noValidate>
      <label htmlFor="newsletter-email" className="text-xs uppercase tracking-[1.5px] text-white/60">
        Email
      </label>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <input
          id="newsletter-email"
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
          className="btn-gold shrink-0 rounded-full px-5 py-3 text-sm disabled:opacity-60"
        >
          {status === 'saving' ? 'Saving…' : 'Subscribe'}
        </button>
      </div>
      <p className="mt-3 text-xs text-white/45">
        Stored on MovieDirector.ai. No confirmation email is sent from this form.
      </p>
      {message && (
        <p
          role="status"
          className={`mt-3 text-sm ${status === 'error' ? 'text-red-300' : 'text-[var(--tungsten)]'}`}
        >
          {message}
        </p>
      )}
      {unsubscribePath && (
        <p className="mt-2 text-xs text-white/55">
          Keep this private leave link:{' '}
          <Link href={unsubscribePath} className="text-[var(--gold)] underline-offset-2 hover:underline">
            Unsubscribe
          </Link>
        </p>
      )}
    </form>
  );
}
