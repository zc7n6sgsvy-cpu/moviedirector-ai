'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { clearSession, readSession, rememberReturnTo, type SessionUser } from '@/lib/session';
import {
  ACCOUNT_REFRESH_INTERVAL_MS,
  sessionFingerprint,
  shouldRefreshAccountSnapshot,
} from '@/lib/app-shell-sync';

const NAV = [
  { href: '/?view=feed', label: 'Feed', match: (path: string, view: string | null) => path === '/' && view === 'feed' },
  { href: '/studio', label: 'Studio', match: (path: string) => path.startsWith('/studio') || path.startsWith('/?view=dashboard') },
  { href: '/lab', label: 'Lab', match: (path: string) => path.startsWith('/lab') },
  { href: '/commercials', label: 'Sponsors', match: (path: string) => path.startsWith('/commercials') },
  { href: '/?view=channels', label: 'Channels', match: (path: string, view: string | null) => path === '/' && view === 'channels' },
  { href: '/feed', label: 'Community', match: (path: string) => path.startsWith('/feed') },
  { href: '/inbox', label: 'Inbox', match: (path: string, view: string | null) => path.startsWith('/inbox') || (path === '/' && view === 'messages') },
];

function NavLabel({ label, unreadCount }: { label: string; unreadCount: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      {label === 'Inbox' && unreadCount > 0 && (
        <span className="inline-flex min-w-[1.15rem] items-center justify-center rounded-full bg-[var(--gold)] px-1 text-[10px] font-semibold leading-4 text-black">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </span>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [trialTokens, setTrialTokens] = useState<number | null>(null);
  const [trialStills, setTrialStills] = useState<number | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [dmUnread, setDmUnread] = useState(0);
  const [notifUnread, setNotifUnread] = useState(0);
  const unreadCount = dmUnread + notifUnread;

  const lastSessionFpRef = useRef<string>('');
  const lastAccountFetchRef = useRef<number>(0);
  const accountAbortRef = useRef<AbortController | null>(null);

  const fetchAccountSnapshot = useCallback((token: string, force = false) => {
    const now = Date.now();
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (
      !shouldRefreshAccountSnapshot({
        hasToken: Boolean(token),
        hidden,
        lastFetchedAt: lastAccountFetchRef.current,
        now,
        force,
      })
    ) {
      return;
    }

    lastAccountFetchRef.current = now;
    accountAbortRef.current?.abort();
    const controller = new AbortController();
    accountAbortRef.current = controller;

    fetch('/api/users/me', {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || controller.signal.aborted) return;
        setTrialTokens(typeof data.trialTokensRemaining === 'number' ? data.trialTokensRemaining : 0);
        setTrialStills(typeof data.trialStillsRemaining === 'number' ? data.trialStillsRemaining : 0);
        setCredits(typeof data.creditBalance === 'number' ? data.creditBalance : 0);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const syncLocalState = (forceFetch = false) => {
      const session = readSession();
      const fp = sessionFingerprint(session.user, session.token);
      if (fp !== lastSessionFpRef.current) {
        lastSessionFpRef.current = fp;
        setUser(session.user);
      }

      const nextView = new URLSearchParams(window.location.search).get('view');
      setView((prev) => (prev === nextView ? prev : nextView));

      if (session.token) {
        fetchAccountSnapshot(session.token, forceFetch);
      } else {
        lastAccountFetchRef.current = 0;
        accountAbortRef.current?.abort();
        setTrialTokens(null);
        setTrialStills(null);
        setCredits(null);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncLocalState(false);
      }
    };
    const onBalanceRefresh = () => syncLocalState(true);
    const onStorageOrPop = () => syncLocalState(false);

    queueMicrotask(() => syncLocalState(true));
    window.addEventListener('storage', onStorageOrPop);
    window.addEventListener('popstate', onStorageOrPop);
    window.addEventListener('moviedirector:balance-refresh', onBalanceRefresh);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Gentle 60s refresh only when tab is visible (replaces the old 800ms loop).
    const accountTimer = window.setInterval(() => {
      const session = readSession();
      if (session.token) {
        fetchAccountSnapshot(session.token, false);
      }
    }, ACCOUNT_REFRESH_INTERVAL_MS);

    return () => {
      window.removeEventListener('storage', onStorageOrPop);
      window.removeEventListener('popstate', onStorageOrPop);
      window.removeEventListener('moviedirector:balance-refresh', onBalanceRefresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(accountTimer);
      accountAbortRef.current?.abort();
    };
  }, [pathname, fetchAccountSnapshot]);

  useEffect(() => {
    const session = readSession();
    if (!session.token) {
      setDmUnread(0);
      return;
    }
    let cancelled = false;
    const loadUnread = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetch('/api/messages', { headers: { Authorization: `Bearer ${session.token}` } })
        .then((r) => (r.ok ? r.json() : []))
        .then((rows) => {
          if (cancelled || !Array.isArray(rows)) return;
          setDmUnread(rows.reduce((sum: number, row: { unread?: number }) => sum + (row.unread || 0), 0));
        })
        .catch(() => {});
    };
    loadUnread();
    const id = window.setInterval(loadUnread, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [user?.id, pathname, view]);

  // Close mobile drawer on route/view change or Escape key.
  useEffect(() => {
    setOpen(false);
  }, [pathname, view]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    const session = readSession();
    if (!session.token) {
      queueMicrotask(() => setNotifUnread(0));
      return;
    }
    let cancelled = false;
    const loadNotifications = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/api/notifications?countOnly=1', { headers: { Authorization: `Bearer ${session.token}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data.unreadCount === 'number') setNotifUnread(data.unreadCount);
        })
        .catch(() => {});
    };
    loadNotifications();
    const id = window.setInterval(loadNotifications, 60000);
    window.addEventListener('moviedirector:social-changed', loadNotifications);
    document.addEventListener('visibilitychange', loadNotifications);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('moviedirector:social-changed', loadNotifications);
      document.removeEventListener('visibilitychange', loadNotifications);
    };
  }, [user?.id, pathname]);

  const profileHref = user ? `/u/${user.username}` : '/login';
  const showTrialBadge =
    ((trialTokens != null && trialTokens > 0) || (trialStills != null && trialStills > 0)) &&
    (credits ?? 0) <= 0;

  const handleSignOut = () => {
    setOpen(false);
    clearSession();
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen flex flex-col">
      <header className="studio-nav sticky top-0 z-[80]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/?view=feed" className="flex items-center gap-3 min-w-0">
            <img src="/logo.png" alt="MovieDirector.ai" className="h-9 w-auto shrink-0" />
            <div className="hidden sm:block leading-tight">
              <div className="font-display text-lg tracking-tight">MovieDirector.ai</div>
              <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">The Studio For Movie Directors</div>
            </div>
          </Link>

          <nav className="hidden lg:flex items-center gap-1" aria-label="Primary navigation">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`studio-nav-link ${item.match(pathname, view) ? 'active' : ''}`}
              >
                <NavLabel label={item.label} unreadCount={unreadCount} />
              </Link>
            ))}
            <Link href={profileHref} className={`studio-nav-link ${pathname.startsWith('/u/') ? 'active' : ''}`}>
              Studio Profile
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                {showTrialBadge && (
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
                  onClick={handleSignOut}
                  className="btn-ghost hidden sm:inline-flex rounded-full px-3 py-1.5 text-sm"
                >
                  Sign out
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
              </>
            )}
            <button
              type="button"
              className="lg:hidden rounded-full p-2 text-white/70 hover:text-white"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? 'Close navigation' : 'Open navigation'}
              aria-expanded={open}
              aria-controls="mobile-studio-nav"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        {open && (
          <div id="mobile-studio-nav" className="border-t border-white/10 px-4 py-3 lg:hidden">
            <div className="flex flex-col gap-1">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`studio-nav-link ${item.match(pathname, view) ? 'active' : ''}`}
                >
                  <NavLabel label={item.label} unreadCount={unreadCount} />
                </Link>
              ))}
              <Link
                href={profileHref}
                onClick={() => setOpen(false)}
                className={`studio-nav-link ${pathname.startsWith('/u/') ? 'active' : ''}`}
              >
                Studio Profile
              </Link>
              {user && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                  <div className="flex items-center gap-2 text-xs text-white/70">
                    {showTrialBadge && (
                      <span className="rounded-full border border-[var(--gold)]/40 px-2.5 py-1 text-[10px] uppercase tracking-widest text-[var(--gold)]">
                        Trial · {trialStills ?? 0} stills + {trialTokens ?? 0}s lite
                      </span>
                    )}
                    {credits != null && credits > 0 && (
                      <span className="rounded-full border border-white/15 px-2.5 py-1 text-xs text-white/75">
                        {credits} cr
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href="/studio"
                      onClick={() => setOpen(false)}
                      className="btn-gold inline-flex rounded-full px-4 py-1.5 text-sm"
                    >
                      Produce
                    </Link>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="btn-ghost inline-flex rounded-full px-3 py-1.5 text-sm"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-5 text-xs text-white/45 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>The Studio For Movie Directors</div>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/newsletter" className="hover:text-[var(--gold)]">
              Newsletter
            </Link>
            <Link href="/newsletter/unsubscribe" className="hover:text-[var(--gold)]">
              Unsubscribe
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
