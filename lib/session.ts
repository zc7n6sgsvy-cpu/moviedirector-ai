export type SessionUser = { id: string; username: string; isDemo?: boolean };

const TOKEN_KEY = 'moviedirector_token';
const USER_KEY = 'moviedirector_user';
const RETURN_KEY = 'moviedirector_return_to';

export function readSession(): { token: string | null; user: SessionUser | null } {
  if (typeof window === 'undefined') return { token: null, user: null };
  const token = localStorage.getItem(TOKEN_KEY);
  const raw = localStorage.getItem(USER_KEY);
  if (!token || !raw) return { token: null, user: null };
  try {
    const user = JSON.parse(raw) as SessionUser;
    if (!user?.id || !user?.username) return { token: null, user: null };
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function writeSession(token: string, user: SessionUser) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function rememberReturnTo(path?: string) {
  if (typeof window === 'undefined') return;
  const next = path || `${window.location.pathname}${window.location.search}`;
  if (next && next !== '/login' && next !== '/signup') {
    sessionStorage.setItem(RETURN_KEY, next);
  }
}

export function consumeReturnTo(fallback = '/'): string {
  if (typeof window === 'undefined') return fallback;
  const next = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return next || fallback;
}

export function isDemoSession(): boolean {
  return Boolean(readSession().user?.isDemo);
}
