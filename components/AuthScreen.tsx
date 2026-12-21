'use client';

import { useRouter } from 'next/navigation';
import AuthModal from '@/components/AuthModal';
import { writeSession } from '@/lib/session';

export default function AuthScreen({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-12">
      <AuthModal
        open
        initialMode={mode}
        redirectOnSuccess
        onClose={() => router.push('/')}
        onSuccess={(data) => {
          writeSession(data.token, data.user);
        }}
      />
    </div>
  );
}
