import { Suspense } from 'react';
import NativeEditorWorkspace from '@/components/editor/NativeEditorWorkspace';

export default function NativeEditorPage() {
  return (
    <Suspense fallback={<div className="px-6 py-10 text-sm text-white/50">Opening Native Editor…</div>}>
      <NativeEditorWorkspace />
    </Suspense>
  );
}
