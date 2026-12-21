'use client';

import React, { useEffect, useState } from 'react';
import UserProfile from '@/components/UserProfile';
import FilmDetailModal, { type FeedFilm } from '@/components/FilmDetailModal';
import AuthModal from '@/components/AuthModal';
import { readSession, writeSession } from '@/lib/session';

export default function PublicProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const [username, setUsername] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{ id: string; username: string } | null>(null);
  const [selectedFilm, setSelectedFilm] = useState<FeedFilm | null>(null);
  const [showAuth, setShowAuth] = useState(false);

  useEffect(() => {
    params.then((p) => setUsername(p.username));
    const session = readSession();
    queueMicrotask(() => {
      setToken(session.token);
      setCurrentUser(session.user);
    });
  }, [params]);

  if (!username) {
    return <div className="px-6 py-20 text-center text-white/50">Opening studio…</div>;
  }

  return (
    <div className="min-h-[calc(100vh-4rem)]">
      <UserProfile
        username={username}
        token={token}
        currentUserId={currentUser?.id}
        onOpenFilm={(film) => setSelectedFilm(film)}
        onMessage={() => { window.location.href = '/?view=messages'; }}
        onAuthRequired={() => setShowAuth(true)}
      />

      <FilmDetailModal
        film={selectedFilm}
        token={token}
        currentUserId={currentUser?.id}
        onClose={() => setSelectedFilm(null)}
        onAuthRequired={() => setShowAuth(true)}
        onMessageCreator={() => setShowAuth(true)}
        onUpdate={() => {}}
      />

      <AuthModal
        open={showAuth}
        onClose={() => setShowAuth(false)}
        onSuccess={(data) => {
          setToken(data.token);
          setCurrentUser(data.user);
          writeSession(data.token, data.user);
        }}
      />
    </div>
  );
}
