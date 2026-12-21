import { writeSession } from '@/lib/session';

export async function startDemoDirectorSession(): Promise<void> {
  const res = await fetch('/api/auth/demo', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Could not open the demo studio');
  }
  if (!data?.token || !data?.user?.id || !data?.user?.username) {
    throw new Error('Demo studio opened without a session');
  }
  writeSession(data.token, {
    id: data.user.id,
    username: data.user.username,
    isDemo: true,
  });
  window.location.href = '/studio';
}
