'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X } from 'lucide-react';
import { toast } from 'sonner';
import { clearSession, readSession, rememberReturnTo, type SessionUser } from '@/lib/session';
import { startDemoDirectorSession } from '@/lib/demo-client';

const NAV = [
  { href: '/?view=feed', label: 'Feed', match: (path: string, view: string | null) => path === '/' && (view === 'feed' || view === 'landing' || !view) },
  { href: '/studio', label: 'Studio', match: (path: string) => path.startsWith('/studio') || path.startsWith('/?view=dashboard') },
  { href: '/commercials', label: 'Commercials', match: (path: string) => path.startsWith('/commercials') },
  { href: '/?view=channels', label: 'Channels', match: (path: string, view: string | null) => path === '/' && view === 'channels' },
  { href: '/?view=messages', label: 'Messages', match: (path: string, view: string | null) => path === '/' && view === 'messages' },
];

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
              setUser((prev) => (prev ? { ...prev, isDemo: true } : prev));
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
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);

  const profileHref = user ? `/u/${user.username}` : '/login';
  const isDemo = Boolean(user?.isDemo);

  async function previewDemo() {
    if (demoBusy) return;
    setDemoBusy(true);
    setAccountOpen(false);
    setOpen(false);
    try {
      await startDemoDirectorSession();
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
                {((trialTokens != null && trialTokens > 0) || (trialStills != null && trialStills > 0)) && (credits ?? 0) <= 0 && !isDemo && (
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
                <Link href="/login" onClick={() => rememberReturnTo()} className="btn-ghost rounded-full px-3 py-1.5 text-sm">
                  Sign in
                </Link>
                <Link href="/signup" onClick={() => rememberReturnTo()} className="btn-gold rounded-full px-4 py-1.5 text-sm">
                  Join free
                </Link>
                <div className="relative hidden sm:block" ref={accountRef}>
                  <button
                    type="button"
                    className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
                    aria-haspopup="menu"
                    aria-expanded={accountOpen}
                    aria-label="Account menu"
                    onClick={() => setAccountOpen((v) => !v)}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  {accountOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 mt-2 w-64 rounded-2xl border border-white/10 bg-[#100e16] p-2 shadow-2xl"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full rounded-xl px-3 py-2 text-left text-sm text-white/85 hover:bg-white/5"
                        disabled={demoBusy}
                        onClick={() => void previewDemo()}
                      >
                        {demoBusy ? 'Opening the demo studio…' : 'Preview as Demo Director'}
                      </button>
                      <Link
                        href="/login"
                        role="menuitem"
                        onClick={() => {
                          rememberReturnTo();
                          setAccountOpen(false);
                        }}
                        className="block rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/5"
                      >
                        Sign in
                      </Link>
                      <Link
                        href="/signup"
                        role="menuitem"
                        onClick={() => {
                          rememberReturnTo();
                          setAccountOpen(false);
                        }}
                        className="block rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/5"
                      >
                        Create account
                      </Link>
                    </div>
                  )}
                </div>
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
                  <button
                    type="button"
                    className="studio-nav-link text-left"
                    disabled={demoBusy}
                    onClick={() => void previewDemo()}
                  >
                    {demoBusy ? 'Opening the demo studio…' : 'Preview as Demo Director'}
                  </button>
                  <Link href="/login" onClick={() => { rememberReturnTo(); setOpen(false); }} className="studio-nav-link">
                    Sign in
                  </Link>
                  <Link href="/signup" onClick={() => { rememberReturnTo(); setOpen(false); }} className="studio-nav-link">
                    Create account
                  </Link>
                </>
              )}
              {user && (
                <button
                  type="button"
                  className="studio-nav-link text-left"
                  onClick={() => {
                    clearSession();
                    window.location.href = '/';
                  }}
                >
                  {isDemo ? 'Exit demo' : 'Sign out'}
                </button>
              )}
            </div>
          </div>
        )}
      </header>
      {isDemo && (
        <div className="border-b border-[var(--gold)]/20 bg-[rgba(212,180,131,0.08)]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <p className="text-xs tracking-wide text-[var(--tungsten)] sm:text-sm">
              Demo Director · Sign up to save your own studio
            </p>
            <div className="flex items-center gap-2">
              <Link href="/signup" className="btn-gold rounded-full px-3 py-1 text-xs">
                Create account
              </Link>
              <button type="button" onClick={exitDemo} className="btn-ghost rounded-full px-3 py-1 text-xs">
                Exit demo
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="flex-1">{children}</div>
    </div>
  );
}
