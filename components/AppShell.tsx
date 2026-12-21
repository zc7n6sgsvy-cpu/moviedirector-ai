'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X } from 'lucide-react';
import { toast } from 'sonner';
import { clearSession, readSession, rememberReturnTo, writeSession, type SessionUser } from '@/lib/session';

const NAV = [
  { href: '/?view=feed', label: 'Feed', match: (path: string, view: string | null) => path === '/' && (view === 'feed' || view === 'landing' || !view) },
  { href: '/studio', label: 'Studio', match: (path: string) => path.startsWith('/studio') || path.startsWith('/?view=dashboard') },
  { href: '/commercials', label: 'Commercials', match: (path: string) => path.startsWith('/commercials') },
  { href: '/?view=channels', label: 'Channels', match: (path: string, view: string | null) => path === '/' && view === 'channels' },
  { href: '/?view=messages', label: 'Messages', match: (path: string, view: string | null) => path === '/' && view === 'messages' },
];

async function startDemoDirectorPreview() {
  const res = await fetch('/api/auth/demo', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not open the demo studio');
  writeSession(data.token, { id: data.user.id, username: data.user.username, isDemo: true });
  window.location.href = data.redirectTo || '/studio';
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [trialTokens, setTrialTokens] = useState<number | null>(null);
  const [trialStills, setTrialStills] = useState<number | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const accountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => {
      const session = readSession();
      setUser(session.user);
      setView(new URLSearchParams(window.location.search).get('view'));
      if (session.token) {
        fetch('/api/users/me', { headers: { Authorization: `Bearer ${session.token}` } })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data) return;
            setTrialTokens(typeof data.trialTokensRemaining === 'number' ? data.trialTokensRemaining : 0);
            setTrialStills(typeof data.trialStillsRemaining === 'number' ? data.trialStillsRemaining : 0);
            setCredits(typeof data.creditBalance === 'number' ? data.creditBalance : 0);
            if (data.isDemo) {
              setUser((current) => (current ? { ...current, isDemo: true } : current));
            }
          })
          .catch(() => {});
      } else {
        setTrialTokens(null);
        setCredits(null);
      }
    };
    const id = window.setInterval(sync, 800);
    window.addEventListener('storage', sync);
    window.addEventListener('popstate', sync);
    queueMicrotask(sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('popstate', sync);
      window.clearInterval(id);
    };
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, [accountOpen]);

  const profileHref = user ? `/u/${user.username}` : '/login';
  const isDemo = Boolean(user?.isDemo);

  async function previewDemo() {
    if (demoBusy) return;
    setDemoBusy(true);
    setAccountOpen(false);
    setOpen(false);
    try {
      await startDemoDirectorPreview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open the demo studio');
      setDemoBusy(false);
    }
  }

  function exitDemo() {
    clearSession();
    window.location.href = '/';
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="studio-nav sticky top-0 z-[80]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/?view=feed" className="flex items-center gap-3 min-w-0">
            <img src="/logo.png" alt="MovieDirector.ai" className="h-9 w-auto" />
            <div className="hidden sm:block leading-tight">
              <div className="font-display text-lg tracking-tight">MovieDirector.ai</div>
              <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">The Studio For Movie Directors</div>
            </div>
          </Link>

          <nav className="hidden lg:flex items-center gap-1">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`studio-nav-link ${item.match(pathname, view) ? 'active' : ''}`}
              >
                {item.label}
              </Link>
            ))}
            <Link href={profileHref} className={`studio-nav-link ${pathname.startsWith('/u/') ? 'active' : ''}`}>
              Studio Profile
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                {!isDemo && ((trialTokens != null && trialTokens > 0) || (trialStills != null && trialStills > 0)) && (credits ?? 0) <= 0 && (
                  <span className="hidden rounded-full border border-[var(--gold)]/40 px-3 py-1 text-[10px] uppercase tracking-widest text-[var(--gold)] sm:inline-flex">
                    Trial · {trialStills ?? 0} stills + {trialTokens ?? 0}s lite
                  </span>
                )}
                {credits != null && credits > 0 && (
                  <span className="hidden text-xs text-white/55 sm:inline">{credits} cr</span>
                )}
                <Link href="/studio" className="btn-gold hidden sm:inline-flex rounded-full px-4 py-1.5 text-sm">
                  Produce
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    clearSession();
                    window.location.href = '/';
                  }}
                  className="btn-ghost hidden sm:inline-flex rounded-full px-3 py-1.5 text-sm"
                >
                  {isDemo ? 'Exit demo' : 'Sign out'}
                </button>
              </>
            ) : (
              <>
                <div className="relative" ref={accountRef}>
                  <button
                    type="button"
                    className="btn-ghost inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm"
                    aria-haspopup="menu"
                    aria-expanded={accountOpen}
                    onClick={() => setAccountOpen((value) => !value)}
                  >
                    Sign in
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  {accountOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 mt-2 w-64 rounded-2xl border border-white/10 bg-[#100e14] p-2 shadow-2xl"
                    >
                      <Link
                        href="/login"
                        role="menuitem"
                        onClick={() => {
                          rememberReturnTo();
                          setAccountOpen(false);
                        }}
                        className="block rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/5"
                      >
                        Sign in
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={demoBusy}
                        onClick={() => void previewDemo()}
                        className="block w-full rounded-xl px-3 py-2 text-left text-sm text-[var(--gold)] hover:bg-white/5"
                      >
                        {demoBusy ? 'Opening the studio…' : 'Preview as Demo Director'}
                      </button>
                    </div>
                  )}
                </div>
                <Link href="/signup" onClick={() => rememberReturnTo()} className="btn-gold rounded-full px-4 py-1.5 text-sm">
                  Join free
                </Link>
              </>
            )}
            <button
              type="button"
              className="lg:hidden rounded-full p-2 text-white/70"
              onClick={() => setOpen((v) => !v)}
              aria-label="Open navigation"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        {isDemo && (
          <div className="border-t border-white/10 bg-black/30">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
              <div className="inline-flex items-center rounded-full border border-[var(--gold)]/30 px-3 py-1 text-[11px] tracking-wide text-[var(--gold)]">
                Demo Director · Sign up to save your own studio
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/signup"
                  onClick={() => rememberReturnTo('/studio')}
                  className="btn-gold rounded-full px-3 py-1 text-xs"
                >
                  Create account
                </Link>
                <button type="button" onClick={exitDemo} className="btn-ghost rounded-full px-3 py-1 text-xs">
                  Exit demo
                </button>
              </div>
            </div>
          </div>
        )}
        {open && (
          <div className="border-t border-white/10 px-4 py-3 lg:hidden">
            <div className="flex flex-col gap-1">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} onClick={() => setOpen(false)} className="studio-nav-link">
                  {item.label}
                </Link>
              ))}
              <Link href={profileHref} onClick={() => setOpen(false)} className="studio-nav-link">
                Studio Profile
              </Link>
              {!user && (
                <>
                  <Link
                    href="/login"
                    onClick={() => {
                      rememberReturnTo();
                      setOpen(false);
                    }}
                    className="studio-nav-link"
                  >
                    Sign in
                  </Link>
                  <button
                    type="button"
                    disabled={demoBusy}
                    onClick={() => void previewDemo()}
                    className="studio-nav-link text-left text-[var(--gold)]"
                  >
                    {demoBusy ? 'Opening the studio…' : 'Preview as Demo Director'}
                  </button>
                </>
              )}
              {isDemo && (
                <button type="button" onClick={exitDemo} className="studio-nav-link text-left">
                  Exit demo
                </button>
              )}
            </div>
          </div>
        )}
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
