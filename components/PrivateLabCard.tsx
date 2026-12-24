'use client';

import React, { useMemo, useState } from 'react';

/**
 * Standalone Private Lab card: 5-season roadmap with proposed tier locks and inline editing.
 * Not mounted anywhere by default (avoids merge conflicts with app/page.tsx and UserProfile).
 *
 * Props mirror the /api/lab/seasons response. Lock state comes from the server plan
 * (proposed PRIVATE_LAB_SEASON_LIMITS in lib/private-lab.ts, awaiting approval).
 */

export type PrivateLabCardEpisode = {
  number: number;
  title: string;
  premise: string;
  cliffhangerHook: string;
  sceneCount: number;
  estimatedRuntimeSec: number;
  note?: string;
  dialogueNote?: string;
};

export type PrivateLabCardSeason = {
  seasonNumber: number;
  title: string;
  seasonArc: string;
  locked: boolean;
  previewOnly?: boolean;
  savedToLab?: boolean;
  episodes: PrivateLabCardEpisode[];
  seasonCast?: string[];
  castNotes?: string;
  estimatedRuntimeSec: number;
};

export type PrivateLabCardPlan = {
  title: string;
  seasons: PrivateLabCardSeason[];
  unlockedSeasons: number[];
  lockedSeasons: number[];
  access: { tier: string; unlockedSeasonCount: number; upgradeHint: string | null; limitsStatus?: string; tierNote?: string };
};

function minutes(sec: number): string {
  return (sec / 60).toFixed(1) + ' min';
}

export default function PrivateLabCard({
  plan,
  onSaveSeason,
  onReorderEpisodes,
  onExportTeleplay,
}: {
  plan: PrivateLabCardPlan;
  onSaveSeason?: (season: PrivateLabCardSeason) => void | Promise<void>;
  /** Persist a new episode order: original episode numbers listed in the desired order (a permutation). */
  onReorderEpisodes?: (seasonNumber: number, reorderEpisodes: number[]) => void | Promise<void>;
  onExportTeleplay?: (seasonNumber: number) => void | Promise<void>;
}) {
  const [seasons, setSeasons] = useState<PrivateLabCardSeason[]>(plan.seasons);
  const [editing, setEditing] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(plan.seasons[0]?.seasonNumber ?? null);
  // Per-season list of stable episode ids (original numbers) in display order, used to build reorder permutations.
  const [orders, setOrders] = useState<Record<number, number[]>>({});

  const unlocked = useMemo(() => seasons.filter((s) => !s.locked).length, [seasons]);

  const moveEpisode = (season: PrivateLabCardSeason, index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= season.episodes.length) return;
    const episodes = [...season.episodes];
    [episodes[index], episodes[target]] = [episodes[target], episodes[index]];
    const ids = [...(orders[season.seasonNumber] ?? season.episodes.map((e) => e.number))];
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setOrders((prev) => ({ ...prev, [season.seasonNumber]: ids }));
    // Display positions are renumbered locally to match what the server stores after a reorder.
    update(season.seasonNumber, { episodes: episodes.map((e, i) => ({ ...e, number: i + 1 })) });
  };

  const saveSeason = async (season: PrivateLabCardSeason) => {
    const order = orders[season.seasonNumber];
    if (order && onReorderEpisodes) await onReorderEpisodes(season.seasonNumber, order);
    if (onSaveSeason) await onSaveSeason(season);
    setOrders((prev) => {
      const next = { ...prev };
      delete next[season.seasonNumber];
      return next;
    });
  };

  const update = (seasonNumber: number, patch: Partial<PrivateLabCardSeason>) => {
    setSeasons((prev) => prev.map((s) => (s.seasonNumber === seasonNumber ? { ...s, ...patch } : s)));
  };

  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4" aria-label="Private Lab">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[2px] text-white/40">Private Lab</div>
          <div className="mt-1 font-medium">{plan.title}</div>
          <p className="mt-1 text-xs leading-relaxed text-white/55">
            Up to 5 seasons mapped from your script, kept private as editable drafts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-[10px] uppercase tracking-[1.5px]">
          <span className="rounded-full border border-white/15 px-2 py-1 text-white/70">Private draft</span>
          <span className="rounded-full border border-white/15 px-2 py-1 text-white/70">
            {unlocked}/{seasons.length} unlocked · {plan.access.tier}
          </span>
        </div>
      </div>

      {plan.access.tierNote ? (
        <p className="mt-3 rounded-xl border border-white/10 px-3 py-2 text-xs text-white/60">{plan.access.tierNote}</p>
      ) : null}

      {plan.access.upgradeHint ? (
        <p className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100/80">{plan.access.upgradeHint}</p>
      ) : null}

      <ol className="mt-4 space-y-2">
        {seasons.map((season) => {
          const isOpen = open === season.seasonNumber;
          const isEditing = editing === season.seasonNumber;
          const teaserOnly = season.locked && !season.previewOnly;
          return (
            <li key={season.seasonNumber} className={'rounded-xl border px-3 py-2 ' + (season.locked ? 'border-white/5 bg-white/[0.02]' : 'border-white/10')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="text-left text-sm text-white/85"
                  onClick={() => setOpen(isOpen ? null : season.seasonNumber)}
                  aria-expanded={isOpen}
                >
                  {season.title}
                </button>
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-[1.5px]">
                  <span className="text-white/40">
                    {season.episodes.length} eps · {minutes(season.estimatedRuntimeSec)}
                  </span>
                  {onExportTeleplay ? (
                    <button
                      type="button"
                      className="rounded-full border border-white/15 px-2 py-0.5 text-white/70"
                      onClick={() => onExportTeleplay(season.seasonNumber)}
                    >
                      Export teleplay
                    </button>
                  ) : null}
                  {season.locked ? (
                    <span className="rounded-full border border-white/15 px-2 py-0.5 text-white/50">
                      {season.previewOnly ? 'Locked preview' : 'Locked'}
                    </span>
                  ) : (
                    <span className="rounded-full border border-emerald-300/30 px-2 py-0.5 text-emerald-200/80">Unlocked</span>
                  )}
                  {!season.locked ? (
                    <button
                      type="button"
                      className="rounded-full border border-white/15 px-2 py-0.5 text-white/70"
                      onClick={() => {
                        setEditing(isEditing ? null : season.seasonNumber);
                        setOpen(season.seasonNumber);
                      }}
                    >
                      {isEditing ? 'Done' : 'Edit'}
                    </button>
                  ) : null}
                </div>
              </div>

              {isOpen ? (
                <div className="mt-2 space-y-2">
                  {teaserOnly ? (
                    <p className="text-xs text-white/45">Season outline locked. Upgrade preview unlocks editing for this season.</p>
                  ) : (
                    <>
                      {isEditing ? (
                        <textarea
                          className="w-full rounded-lg border border-white/10 bg-black/40 p-2 text-xs text-white/80"
                          value={season.seasonArc}
                          rows={3}
                          onChange={(e) => update(season.seasonNumber, { seasonArc: e.target.value })}
                          aria-label={'Season ' + season.seasonNumber + ' arc'}
                        />
                      ) : (
                        <p className="text-xs leading-relaxed text-white/60">{season.seasonArc}</p>
                      )}
                      {isEditing ? (
                        <div className="space-y-1">
                          <input
                            className="w-full rounded border border-white/10 bg-black/40 px-1.5 py-1 text-xs text-white/80"
                            placeholder="Season cast (comma separated)"
                            value={(season.seasonCast ?? []).join(', ')}
                            onChange={(e) =>
                              update(season.seasonNumber, {
                                seasonCast: e.target.value.split(',').map((c) => c.trim()).filter(Boolean),
                              })
                            }
                            aria-label={'Season ' + season.seasonNumber + ' cast'}
                          />
                          <textarea
                            className="w-full rounded border border-white/10 bg-black/40 px-1.5 py-1 text-xs text-white/70"
                            placeholder="Cast notes"
                            rows={2}
                            value={season.castNotes ?? ''}
                            onChange={(e) => update(season.seasonNumber, { castNotes: e.target.value })}
                            aria-label={'Season ' + season.seasonNumber + ' cast notes'}
                          />
                        </div>
                      ) : season.seasonCast?.length || season.castNotes ? (
                        <p className="text-xs text-white/50">
                          {season.seasonCast?.length ? 'Cast: ' + season.seasonCast.join(', ') : ''}
                          {season.castNotes ? ' · ' + season.castNotes : ''}
                        </p>
                      ) : null}
                      <ul className="space-y-1">
                        {season.episodes.map((ep, epIndex) => (
                          <li key={epIndex} className="rounded-lg border border-white/5 px-2 py-1.5 text-xs">
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  className="rounded border border-white/15 px-1.5 text-white/70 disabled:opacity-30"
                                  disabled={epIndex === 0}
                                  onClick={() => moveEpisode(season, epIndex, -1)}
                                  aria-label={'Move episode ' + ep.number + ' up'}
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  className="rounded border border-white/15 px-1.5 text-white/70 disabled:opacity-30"
                                  disabled={epIndex === season.episodes.length - 1}
                                  onClick={() => moveEpisode(season, epIndex, 1)}
                                  aria-label={'Move episode ' + ep.number + ' down'}
                                >
                                  ↓
                                </button>
                                <input
                                  className="w-full rounded border border-white/10 bg-black/40 px-1.5 py-1 text-white/85"
                                  value={ep.title}
                                  onChange={(e) =>
                                    update(season.seasonNumber, {
                                      episodes: season.episodes.map((x) => (x === ep ? { ...x, title: e.target.value } : x)),
                                    })
                                  }
                                  aria-label={'Episode ' + ep.number + ' title'}
                                />
                              </div>
                            ) : (
                              <div className="text-white/80">{ep.title}</div>
                            )}

                            <div className="mt-0.5 text-white/50">{ep.premise}</div>
                            <div className="mt-0.5 text-white/40">
                              Hook: {ep.cliffhangerHook} · {ep.sceneCount} scenes · {minutes(ep.estimatedRuntimeSec)}
                            </div>
                            {isEditing ? (
                              <input
                                className="mt-1 w-full rounded border border-white/10 bg-black/40 px-1.5 py-1 text-white/70"
                                placeholder="Episode note"
                                value={ep.note ?? ''}
                                onChange={(e) =>
                                  update(season.seasonNumber, {
                                    episodes: season.episodes.map((x, i) => (i === epIndex ? { ...x, note: e.target.value } : x)),
                                  })
                                }
                                aria-label={'Episode ' + ep.number + ' note'}
                              />
                            ) : ep.note ? (
                              <div className="mt-0.5 text-white/45">Note: {ep.note}</div>
                            ) : null}
                            {isEditing ? (
                              <textarea
                                className="mt-1 w-full rounded border border-white/10 bg-black/40 px-1.5 py-1 text-white/70"
                                placeholder="Dialogue note"
                                rows={2}
                                value={ep.dialogueNote ?? ''}
                                onChange={(e) =>
                                  update(season.seasonNumber, {
                                    episodes: season.episodes.map((x, i) => (i === epIndex ? { ...x, dialogueNote: e.target.value } : x)),
                                  })
                                }
                                aria-label={'Episode ' + ep.number + ' dialogue note'}
                              />
                            ) : ep.dialogueNote ? (
                              <div className="mt-0.5 text-white/45">Dialogue: {ep.dialogueNote}</div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      {isEditing && (onSaveSeason || onReorderEpisodes) ? (
                        <button
                          type="button"
                          className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/80"
                          onClick={() => saveSeason(season)}
                        >
                          Save to Private Lab
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
