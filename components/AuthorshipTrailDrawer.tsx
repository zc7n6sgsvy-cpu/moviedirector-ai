'use client';

import React, { useState } from 'react';
import AuthorshipTrailPanel from '@/components/AuthorshipTrailPanel';

export default function AuthorshipTrailDrawer({ watchId }: { watchId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-8">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm text-[var(--gold)] underline-offset-4 hover:underline"
      >
        Verified Authorship Trail
      </button>
      {open && (
        <div className="fixed inset-0 z-[90] flex justify-end bg-black/60" onClick={() => setOpen(false)}>
          <aside
            className="h-full w-full max-w-xl overflow-y-auto border-l border-white/10 bg-[#0b0910] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Public ledger</div>
              <button type="button" className="btn-ghost rounded-full px-3 py-1 text-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <AuthorshipTrailPanel watchId={watchId} />
          </aside>
        </div>
      )}
    </div>
  );
}
