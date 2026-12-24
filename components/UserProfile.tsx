'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { MessageCircle, Share2, Film, Users, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import StarRating from './StarRating';
import SharePanel from './SharePanel';
import BrandWatermarkCard from './BrandWatermarkCard';
import type { FeedFilm } from './FilmDetailModal';
import FollowButton from './FollowButton';
import { FollowCounts, ProfilePosts } from './ProfileSocialPanel';
import type { CrewCredit, PartnerRecord } from '@/lib/studio-profile';
import { cssUrlValue, sanitizeHttpsUrl } from '@/lib/safe-url';
import { normalizeBrandWatermark, type BrandWatermarkSettings } from '@/lib/brand-watermark';

export type ProfileData = {
  id: string;
  username: string;
  displayName: string;
  studioName?: string;
  bio: string;
  avatarUrl?: string;
  bannerUrl?: string;
  crew?: CrewCredit[];
  partners?: PartnerRecord[];
  partnerRosterPublic?: boolean;
  trainingDataOptOut?: boolean;
  partnerRosterVisible?: boolean;
  isOwnProfile?: boolean;
  followerCount?: number;
  followingCount?: number;
  isFollowing?: boolean;
  postCount?: number;
  degraded?: boolean;
  error?: string;
  stats: { films: number; avgRating: number; totalSubscribers: number };
  films: FeedFilm[];
  channels: {
    id: string;
    name: string;
    description: string;
    price: number;
    subscriberCount: number;
    isSubscribed: boolean;
    episodes: { id: string; title: string; type: string; logline: string }[];
  }[];
};

type UserProfileProps = {
  username: string;
  token: string | null;
  currentUserId?: string;
  onBack?: () => void;
  onOpenFilm: (film: FeedFilm) => void;
  onMessage: (userId: string, username: string) => void;
  onAuthRequired: () => void;
  onEditProfile?: () => void;
};

export default function UserProfile({
  username,
  token,
  currentUserId,
  onBack,
  onOpenFilm,
  onMessage,
  onAuthRequired,
}: UserProfileProps) {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editBio, setEditBio] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editStudioName, setEditStudioName] = useState('');
  const [editBanner, setEditBanner] = useState('');
  const [rosterPublic, setRosterPublic] = useState(false);
  const [trainingDataOptOut, setTrainingDataOptOut] = useState(false);
  const [partners, setPartners] = useState<PartnerRecord[]>([]);
  const [crew, setCrew] = useState<CrewCredit[]>([]);
  const [partnerName, setPartnerName] = useState('');
  const [partnerKind, setPartnerKind] = useState<PartnerRecord['kind']>('sponsor');
  const [crewName, setCrewName] = useState('');
  const [crewRole, setCrewRole] = useState('');
  const [brandWatermark, setBrandWatermark] = useState<BrandWatermarkSettings>(normalizeBrandWatermark(null));
  const [watermarkReady, setWatermarkReady] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setLoading(true));
    fetch(`/api/users/${username}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => r.json())
      .then((data) => {
        if (data.error && !data.degraded) throw new Error(data.error);
        setProfile(data);
        setEditBio(data.bio || '');
        setEditDisplayName(data.displayName || data.username);
        setEditStudioName(data.studioName || data.displayName || data.username);
        setEditBanner(data.bannerUrl || '');
        setRosterPublic(Boolean(data.partnerRosterPublic));
        setPartners(data.partners || []);
        setCrew(data.crew || []);
        if (token && data.isOwnProfile) {
          fetch('/api/users/me', { headers: { Authorization: `Bearer ${token}` } })
            .then((r) => (r.ok ? r.json() : null))
            .then((me) => {
              if (me && typeof me.trainingDataOptOut === 'boolean') {
                setTrainingDataOptOut(me.trainingDataOptOut);
              }
              if (me?.brandWatermark) setBrandWatermark(normalizeBrandWatermark(me.brandWatermark));
            })
            .catch(() => {})
            .finally(() => setWatermarkReady(true));
        } else {
          setWatermarkReady(false);
        }
      })
      .catch(() => toast.error('Studio profile unavailable'))
      .finally(() => setLoading(false));
  }, [username, token]);

  async function saveTrainingPreference(next: boolean) {
    if (!token) return;
    setTrainingDataOptOut(next);
    const res = await fetch('/api/users/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ trainingDataOptOut: next }),
    });
    if (!res.ok) {
      setTrainingDataOptOut(!next);
      toast.error('Could not update training preference');
      return;
    }
    toast.success(next ? 'Training data paused' : 'Training data enabled');
  }

  async function toggleSubscribe(channelId: string) {
    if (!token) { onAuthRequired(); return; }
    const res = await fetch('/api/channels/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ channelId }),
    });
    if (!res.ok) return;
    const data = await res.json();
    setProfile((prev) => prev ? {
      ...prev,
      channels: prev.channels.map((c) =>
        c.id === channelId
          ? { ...c, isSubscribed: data.subscribed, subscriberCount: data.subscriberCount }
          : c
      ),
    } : prev);
    toast.success(data.subscribed ? 'Subscribed' : 'Unsubscribed');
  }

  async function saveProfile() {
    if (!token) return;
    const res = await fetch('/api/users/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        displayName: editDisplayName,
        studioName: editStudioName,
        bio: editBio,
        bannerUrl: editBanner,
        partnerRosterPublic: rosterPublic,
        partners,
        crew,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setProfile((prev) => prev ? { ...prev, ...data, partnerRosterVisible: true } : prev);
      setEditing(false);
      toast.success('Studio profile updated');
    } else {
      toast.error('Could not save studio profile');
    }
  }

  if (loading) {
    return <div className="mx-auto max-w-5xl px-6 py-20 text-center text-white/50">Opening the studio…</div>;
  }
  if (!profile || (!profile.username && profile.degraded)) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20">
        <div className="degraded-banner rounded-3xl p-8 text-center">
          The studio archive is temporarily unreachable. Try this profile again in a moment.
        </div>
      </div>
    );
  }
  if (!profile.username) {
    return <div className="mx-auto max-w-4xl px-8 py-20 text-center text-white/50">Studio not found</div>;
  }

  const profileUrl = typeof window !== 'undefined' ? `${window.location.origin}/u/${profile.username}` : '';
  const shows = (profile.films || []).filter((f) => (f as FeedFilm & { format?: string }).format === 'show' || f.project?.type === 'sitcom');
  const movies = (profile.films || []).filter((f) => !shows.includes(f));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
      {onBack && (
        <button onClick={onBack} className="mb-6 text-sm text-white/50 hover:text-white">← Back</button>
      )}

      {profile.degraded && (
        <div className="degraded-banner mb-6 rounded-2xl px-4 py-3 text-sm">
          Showing a degraded studio profile while the archive reconnects.
        </div>
      )}

      <div className="overflow-hidden rounded-[2rem] border border-white/10 bg-[#0e0c12]">
        <div
          className="h-40 bg-cover bg-center sm:h-56"
          style={{
            backgroundImage: cssUrlValue(profile.bannerUrl)
              ? `url("${cssUrlValue(profile.bannerUrl)}")`
              : 'linear-gradient(120deg, #1a1420, #3a2a18 55%, #0e0c12)',
          }}
        />
        <div className="px-6 pb-8 sm:px-8">
          <div className="-mt-10 flex flex-col gap-5 sm:flex-row sm:items-end">
            <div className="flex h-24 w-24 items-center justify-center rounded-full border border-[var(--gold)]/40 bg-[#14121a] font-display text-4xl text-[var(--gold)]">
              {(profile.studioName || profile.displayName || profile.username)[0]?.toUpperCase()}
            </div>
            <div className="flex-1">
              <div className="marquee-kicker">Studio profile</div>
              <h1 className="font-display text-4xl tracking-tight">{profile.studioName || profile.displayName}</h1>
              <div className="text-sm text-[var(--gold)]">@{profile.username}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {!profile.isOwnProfile && (
                <FollowButton
                  username={profile.username}
                  initialFollowing={Boolean(profile.isFollowing)}
                  token={token}
                  size="md"
                  onAuthRequired={onAuthRequired}
                  onChange={(following, counts) =>
                    setProfile((prev) =>
                      prev
                        ? { ...prev, isFollowing: following, followerCount: counts?.followerCount ?? prev.followerCount }
                        : prev
                    )
                  }
                />
              )}
              {profile.isOwnProfile ? (
                <button onClick={() => setEditing((v) => !v)} className="btn-outline rounded-xl px-5 py-2 text-sm">
                  {editing ? 'Close editor' : 'Edit studio'}
                </button>
              ) : currentUserId && (
                <button onClick={() => onMessage(profile.id, profile.username)} className="btn-gold flex items-center gap-2 rounded-xl px-5 py-2 text-sm">
                  <MessageCircle className="h-4 w-4" /> Message
                </button>
              )}
              <button
                onClick={() => { navigator.clipboard.writeText(profileUrl); toast.success('Studio link copied'); }}
                className="btn-outline flex items-center gap-2 rounded-xl px-5 py-2 text-sm"
              >
                <Share2 className="h-4 w-4" /> Share
              </button>
            </div>
          </div>

          {editing ? (
            <div className="mt-6 space-y-3">
              <input value={editStudioName} onChange={(e) => setEditStudioName(e.target.value)} className="director-input w-full rounded-xl px-4 py-2" placeholder="Studio name" />
              <input value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} className="director-input w-full rounded-xl px-4 py-2" placeholder="Director name" />
              <input value={editBanner} onChange={(e) => setEditBanner(e.target.value)} className="director-input w-full rounded-xl px-4 py-2" placeholder="Banner image URL" />
              <textarea value={editBio} onChange={(e) => setEditBio(e.target.value)} className="director-input w-full rounded-xl px-4 py-3 text-sm" rows={4} placeholder="Studio bio" />
              <label className="flex items-center gap-2 text-sm text-white/70">
                <input type="checkbox" checked={rosterPublic} onChange={(e) => setRosterPublic(e.target.checked)} />
                Make Partner Roster public
              </label>
              <button onClick={saveProfile} className="btn-gold rounded-xl px-5 py-2 text-sm">Save studio</button>
            </div>
          ) : (
            profile.bio && <p className="mt-5 max-w-2xl text-white/70">{profile.bio}</p>
          )}

          {profile.isOwnProfile && token && watermarkReady && (
            <BrandWatermarkCard token={token} initial={brandWatermark} onChange={setBrandWatermark} />
          )}

          {profile.isOwnProfile && (
            <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4">
              <label className="flex items-start gap-3 text-sm text-white/75">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={trainingDataOptOut}
                  onChange={(e) => saveTrainingPreference(e.target.checked)}
                />
                <span>
                  <span className="block text-white/90">Opt out of directing-agent training data</span>
                  <span className="mt-1 block text-xs leading-relaxed text-white/50">
                    Anonymized beat and script edits help improve MovieDirector.ai&apos;s directing agent.
                    Emails, phone numbers, and account names are stripped. You can opt out anytime.
                  </span>
                </span>
              </label>
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-8 border-t border-white/10 pt-6 text-sm">
            <div><span className="font-mono text-xl text-[var(--gold)]">{profile.stats?.films ?? 0}</span><div className="text-xs text-white/50">Published</div></div>
            <div><span className="font-mono text-xl">{profile.stats?.avgRating || '—'}</span><div className="text-xs text-white/50">Avg rating</div></div>
            <div><span className="font-mono text-xl">{profile.stats?.totalSubscribers ?? 0}</span><div className="text-xs text-white/50">Channel seats</div></div>
            <FollowCounts
              username={profile.username}
              followerCount={profile.followerCount ?? 0}
              followingCount={profile.followingCount ?? 0}
              token={token}
              onAuthRequired={onAuthRequired}
            />
          </div>
        </div>
      </div>

      <ProfilePosts username={profile.username} token={token} onAuthRequired={onAuthRequired} />

      <section className="mt-10">
        <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-widest text-[var(--gold)]">
          <Film className="h-4 w-4" /> Movies
        </div>
        <FilmGrid films={movies} empty="No movies published yet" onOpenFilm={onOpenFilm} />
      </section>

      <section className="mt-10">
        <div className="mb-4 text-xs uppercase tracking-widest text-[var(--gold)]">Shows</div>
        <FilmGrid films={shows} empty="No shows published yet" onOpenFilm={onOpenFilm} />
      </section>

      <section className="mt-10">
        <div className="mb-4 text-xs uppercase tracking-widest text-white/50">Credited crew</div>
        {(profile.crew || crew).length === 0 && !editing ? (
          <div className="empty-stage rounded-3xl p-8 text-center text-white/45">No crew credits listed.</div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {(editing ? crew : profile.crew || []).map((member, idx) => (
              <div key={`${member.name}-${idx}`} className="director-card rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium">{member.name}</div>
                    <div className="text-sm text-white/50">{member.role}{member.username ? ` · @${member.username}` : ''}</div>
                  </div>
                  {editing && (
                    <button
                      type="button"
                      className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-white/55 hover:text-white"
                      aria-label={`Remove crew credit ${member.name}`}
                      onClick={() => setCrew((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {editing && (
          <div className="mt-3 flex flex-wrap gap-2">
            <input value={crewName} onChange={(e) => setCrewName(e.target.value)} placeholder="Name" className="director-input rounded-xl px-3 py-2 text-sm" />
            <input value={crewRole} onChange={(e) => setCrewRole(e.target.value)} placeholder="Role" className="director-input rounded-xl px-3 py-2 text-sm" />
            <button
              type="button"
              className="btn-outline rounded-xl px-4 py-2 text-sm"
              onClick={() => {
                if (!crewName.trim() || !crewRole.trim()) return;
                setCrew([...crew, { name: crewName.trim(), role: crewRole.trim() }]);
                setCrewName('');
                setCrewRole('');
              }}
            >
              Add credit
            </button>
          </div>
        )}
      </section>

      <section className="mt-10">
        <div className="mb-4 text-xs uppercase tracking-widest text-white/50">Partner Roster</div>
        {!profile.partnerRosterVisible && !profile.isOwnProfile ? (
          <div className="empty-stage rounded-3xl p-8 text-center text-white/45">
            This studio keeps its partner roster private.
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {(editing ? partners : profile.partners || []).map((partner) => (
                <div key={partner.id} className="director-card rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium">{partner.name}</div>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-widest ${partner.verification === 'verified' ? 'badge-verified' : 'badge-claimed'}`}>
                        {partner.verification === 'verified' ? 'Verified' : 'Self-claimed'}
                      </span>
                      {editing && (
                        <button
                          type="button"
                          className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-white/55 hover:text-white"
                          aria-label={`Remove partner ${partner.name}`}
                          onClick={() => setPartners((prev) => prev.filter((p) => p.id !== partner.id))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 text-xs uppercase tracking-widest text-white/40">{partner.kind}</div>
                  {sanitizeHttpsUrl(partner.url) && <a href={sanitizeHttpsUrl(partner.url)} className="mt-2 block text-sm text-[var(--gold)]" target="_blank" rel="noreferrer">{partner.url}</a>}
                </div>
              ))}
            </div>
            {(profile.partners || []).length === 0 && !editing && (
              <div className="empty-stage rounded-3xl p-8 text-center text-white/45">No partners listed.</div>
            )}
            {editing && (
              <div className="mt-3 flex flex-wrap gap-2">
                <input value={partnerName} onChange={(e) => setPartnerName(e.target.value)} placeholder="Partner name" className="director-input rounded-xl px-3 py-2 text-sm" />
                <select value={partnerKind} onChange={(e) => setPartnerKind(e.target.value as PartnerRecord['kind'])} className="director-input rounded-xl px-3 py-2 text-sm">
                  <option value="sponsor">Sponsor</option>
                  <option value="distribution">Distribution</option>
                  <option value="backer">Backer</option>
                </select>
                <button
                  type="button"
                  className="btn-outline rounded-xl px-4 py-2 text-sm"
                  onClick={() => {
                    if (!partnerName.trim()) return;
                    setPartners([...partners, {
                      id: Math.random().toString(36).slice(2, 9),
                      name: partnerName.trim(),
                      kind: partnerKind,
                      verification: 'self_claimed',
                    }]);
                    setPartnerName('');
                  }}
                >
                  Add self-claimed partner
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {profile.channels?.length > 0 && (
        <section className="mt-10">
          <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-widest text-[var(--gold)]">
            <Users className="h-4 w-4" /> Channels
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {profile.channels.map((ch) => (
              <div key={ch.id} className="director-card rounded-3xl p-6">
                <div className="font-display text-2xl tracking-tight">{ch.name}</div>
                <div className="mt-1 text-sm text-white/50">{ch.subscriberCount} subscribers · {ch.episodes.length} titles</div>
                <p className="mt-3 text-sm text-white/70">{ch.description}</p>
                {!profile.isOwnProfile && (
                  <button
                    onClick={() => toggleSubscribe(ch.id)}
                    className={`mt-4 w-full rounded-xl py-2.5 text-sm ${ch.isSubscribed ? 'btn-outline' : 'btn-gold'}`}
                  >
                    {ch.isSubscribed ? 'Subscribed' : 'Subscribe'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {profile.isOwnProfile && profile.films?.[0] && (
        <div className="mt-10 director-card rounded-3xl p-6">
          <SharePanel title={profile.films[0].title} logline={profile.films[0].logline} feedItemId={profile.films[0].id} />
        </div>
      )}
    </div>
  );
}

function FilmGrid({
  films,
  empty,
  onOpenFilm,
}: {
  films: FeedFilm[];
  empty: string;
  onOpenFilm: (film: FeedFilm) => void;
}) {
  if (!films.length) {
    return <div className="empty-stage rounded-3xl p-8 text-center text-white/45">{empty}</div>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {films.map((film) => (
        <div key={film.id} className="director-card rounded-2xl p-5">
          <button onClick={() => onOpenFilm(film)} className="w-full text-left">
            <div className="font-display text-xl tracking-tight">{film.title}</div>
            <p className="mt-1 line-clamp-2 text-sm text-white/60">{film.logline}</p>
            <div className="mt-2">
              <StarRating value={film.ratingAvg || 0} readonly size="sm" />
            </div>
          </button>
          <Link href={`/watch/${film.id}`} className="mt-3 inline-block text-xs uppercase tracking-widest text-[var(--gold)]">
            Open screening
          </Link>
        </div>
      ))}
    </div>
  );
}
