import {
  defaultFinishing,
  type EditLayer,
  type EditLayerVersion,
  type EditorHistorySnapshot,
  type EditorProjectState,
  type FinishingState,
} from '@/lib/editor/types';
import { newEditorId } from '@/lib/editor/ids';

function snapshot(state: EditorProjectState): EditorHistorySnapshot {
  return {
    editLayers: state.editLayers.map((layer) => ({
      ...layer,
      params: { ...layer.params },
      targetScope: { ...layer.targetScope, shotIds: [...layer.targetScope.shotIds] },
      versions: layer.versions.map((version) => ({ ...version, warnings: [...version.warnings] })),
    })),
    finishing: {
      ...state.finishing,
      titleCard: { ...state.finishing.titleCard },
      endCard: { ...state.finishing.endCard },
    },
  };
}

function withHistory(state: EditorProjectState, next: Partial<EditorProjectState>): EditorProjectState {
  return {
    ...state,
    ...next,
    history: {
      past: [...state.history.past, snapshot(state)],
      future: [],
    },
  };
}

export function createEditorProjectState(
  partial: Pick<EditorProjectState, 'source' | 'analysis'> & Partial<EditorProjectState>
): EditorProjectState {
  return {
    source: partial.source,
    analysis: partial.analysis,
    editLayers: partial.editLayers || [],
    history: partial.history || { past: [], future: [] },
    finishing: partial.finishing || defaultFinishing(),
  };
}

export function addLayer(
  state: EditorProjectState,
  input: Omit<EditLayer, 'layerId' | 'enabled' | 'activeVersionId' | 'versions'> & {
    layerId?: string;
    version?: Partial<EditLayerVersion>;
  }
): EditorProjectState {
  const versionId = newEditorId('ver');
  const version: EditLayerVersion = {
    versionId,
    createdAt: new Date().toISOString(),
    label: input.version?.label || 'V1',
    executionMode: input.version?.executionMode || 'local_ffmpeg',
    outputUrl: input.version?.outputUrl,
    previewFrameUrl: input.version?.previewFrameUrl,
    warnings: input.version?.warnings || [],
  };
  const layer: EditLayer = {
    layerId: input.layerId || newEditorId('layer'),
    parentLayerId: input.parentLayerId,
    operation: input.operation,
    label: input.label,
    prompt: input.prompt,
    params: { ...input.params },
    targetScope: { ...input.targetScope, shotIds: [...input.targetScope.shotIds], preserveAudio: input.targetScope.preserveAudio !== false },
    enabled: true,
    activeVersionId: versionId,
    versions: [version],
  };
  return withHistory(state, { editLayers: [...state.editLayers, layer] });
}

export function updateLayer(
  state: EditorProjectState,
  layerId: string,
  patch: Partial<Pick<EditLayer, 'label' | 'prompt' | 'params' | 'targetScope' | 'enabled'>>
): EditorProjectState {
  const editLayers = state.editLayers.map((layer) => {
    if (layer.layerId !== layerId) return layer;
    return {
      ...layer,
      ...patch,
      params: patch.params ? { ...layer.params, ...patch.params } : layer.params,
      targetScope: patch.targetScope ? { ...layer.targetScope, ...patch.targetScope } : layer.targetScope,
    };
  });
  return withHistory(state, { editLayers });
}

export function addLayerVersion(
  state: EditorProjectState,
  layerId: string,
  versionInput: Omit<EditLayerVersion, 'versionId' | 'createdAt' | 'label'> & { label?: string }
): EditorProjectState {
  const editLayers = state.editLayers.map((layer) => {
    if (layer.layerId !== layerId) return layer;
    const version: EditLayerVersion = {
      versionId: newEditorId('ver'),
      createdAt: new Date().toISOString(),
      label: versionInput.label || `V${layer.versions.length + 1}`,
      executionMode: versionInput.executionMode,
      outputUrl: versionInput.outputUrl,
      previewFrameUrl: versionInput.previewFrameUrl,
      warnings: versionInput.warnings || [],
    };
    return {
      ...layer,
      versions: [...layer.versions, version],
      activeVersionId: version.versionId,
    };
  });
  return withHistory(state, { editLayers });
}

export function setActiveVersion(state: EditorProjectState, layerId: string, versionId: string): EditorProjectState {
  const editLayers = state.editLayers.map((layer) => {
    if (layer.layerId !== layerId) return layer;
    if (!layer.versions.some((version) => version.versionId === versionId)) return layer;
    return { ...layer, activeVersionId: versionId };
  });
  return withHistory(state, { editLayers });
}

export function toggleLayerVisibility(state: EditorProjectState, layerId: string): EditorProjectState {
  const editLayers = state.editLayers.map((layer) =>
    layer.layerId === layerId ? { ...layer, enabled: !layer.enabled } : layer
  );
  return withHistory(state, { editLayers });
}

export function softRemoveLayer(state: EditorProjectState, layerId: string): EditorProjectState {
  const editLayers = state.editLayers.map((layer) =>
    layer.layerId === layerId ? { ...layer, removed: true, enabled: false } : layer
  );
  return withHistory(state, { editLayers });
}

export function restoreLayer(state: EditorProjectState, layerId: string): EditorProjectState {
  const editLayers = state.editLayers.map((layer) =>
    layer.layerId === layerId ? { ...layer, removed: false, enabled: true } : layer
  );
  return withHistory(state, { editLayers });
}

export function reorderLayers(state: EditorProjectState, fromIndex: number, toIndex: number): EditorProjectState {
  const next = state.editLayers.slice();
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= next.length || toIndex >= next.length) return state;
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return withHistory(state, { editLayers: next });
}

export function updateFinishing(state: EditorProjectState, patch: Partial<FinishingState>): EditorProjectState {
  return withHistory(state, {
    finishing: {
      ...state.finishing,
      ...patch,
      titleCard: patch.titleCard ? { ...state.finishing.titleCard, ...patch.titleCard } : state.finishing.titleCard,
      endCard: patch.endCard ? { ...state.finishing.endCard, ...patch.endCard } : state.finishing.endCard,
    },
  });
}

export function undo(state: EditorProjectState): EditorProjectState {
  const previous = state.history.past[state.history.past.length - 1];
  if (!previous) return state;
  return {
    ...state,
    editLayers: previous.editLayers,
    finishing: previous.finishing,
    history: {
      past: state.history.past.slice(0, -1),
      future: [snapshot(state), ...state.history.future],
    },
  };
}

export function redo(state: EditorProjectState): EditorProjectState {
  const next = state.history.future[0];
  if (!next) return state;
  return {
    ...state,
    editLayers: next.editLayers,
    finishing: next.finishing,
    history: {
      past: [...state.history.past, snapshot(state)],
      future: state.history.future.slice(1),
    },
  };
}

export function computeActiveStack(state: EditorProjectState): EditLayer[] {
  return state.editLayers.filter((layer) => layer.enabled && !layer.removed);
}

export function activeLayerCount(state: EditorProjectState): number {
  return computeActiveStack(state).length;
}

export function findLayer(state: EditorProjectState, layerId: string): EditLayer | undefined {
  return state.editLayers.find((layer) => layer.layerId === layerId);
}
