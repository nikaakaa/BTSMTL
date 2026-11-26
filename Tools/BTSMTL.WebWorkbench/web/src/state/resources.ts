import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { getBlob } from '../api/http';
import { resourceApi, type AnimationLibrarySnapshot } from '../api/resources';
import type { AnimationClip } from '../api/types';
import { useAuthoring } from './authoring';
import { readReferenceDrop, type ReferenceCatalog } from './referenceSelection';

export type AnimationLibraryState =
  | { kind: 'loading' }
  | AnimationLibrarySnapshot
  | { kind: 'unavailable'; reason: string };

const loadingLibrary = { kind: 'loading' } satisfies AnimationLibraryState;
const unconfiguredLibrary = { kind: 'unavailable', reason: '当前工作台没有配置动画库' } satisfies AnimationLibraryState;
const useLibrary = create<AnimationLibraryState>(() => loadingLibrary);
let pending: Promise<void> | null = null;
let cachedFile: { sha256: string; data: Promise<ArrayBuffer> } | null = null;

function readLibrary() {
  const read = async () => {
    const current = useLibrary.getState();
    if (current.kind === 'unavailable') useLibrary.setState(loadingLibrary, true);
    try {
      const result = await resourceApi.animations(current.kind === 'ready' ? current.etag : null);
      if (result.kind === 'ready') useLibrary.setState(result, true);
    } catch (error) {
      useLibrary.setState({ kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) }, true);
    }
  };
  const request = pending === null ? read() : pending.then(read);
  pending = request;
  void request.then(() => { if (pending === request) pending = null; });
}

export const resourceCache = {
  refreshLibrary() {
    if (useAuthoring.getState().workspaceFeatures?.animationLibrary === true) readLibrary();
  },
  file(sha256: string): Promise<ArrayBuffer> {
    if (cachedFile?.sha256 === sha256) return cachedFile.data;
    const data = getBlob(resourceApi.animationFilePath(sha256)).then(response => response.arrayBuffer());
    cachedFile = { sha256, data };
    void data.catch(() => { if (cachedFile?.data === data) cachedFile = null; });
    return data;
  },
};

export const animationReferenceKind = 'animation-clip';
type ReferencedAnimationClip = AnimationClip & { value: string };
const hasAnimationValue = (clip: AnimationClip): clip is ReferencedAnimationClip => clip.value !== null;

export function readAnimationDrop(transfer: DataTransfer, state: AnimationLibraryState, catalog: ReferenceCatalog):
  { kind: 'selected'; clip: ReferencedAnimationClip } | { kind: 'rejected'; reason: string } {
  const selection = readReferenceDrop(transfer, catalog);
  if (selection.kind === 'rejected') return selection;
  if (state.kind === 'loading') return { kind: 'rejected', reason: '动画库清单尚未取得，原值已保留' };
  if (state.kind === 'unavailable') return { kind: 'rejected', reason: state.reason };
  const clips = state.library.clips.filter((item): item is ReferencedAnimationClip => hasAnimationValue(item) && item.value === selection.choice.value);
  return clips.length === 1 ? { kind: 'selected', clip: clips[0] }
    : { kind: 'rejected', reason: `当前素材库对该资源提供 ${clips.length} 个片段，无法确定素材时长；原值已保留。` };
}

export function useAnimationLibrary(enabled: boolean): AnimationLibraryState {
  const available = useAuthoring(state => state.workspaceFeatures?.animationLibrary);
  const value = useLibrary(state => enabled && available === true ? state : loadingLibrary);
  useEffect(() => {
    if (enabled && available === true && pending === null && useLibrary.getState().kind !== 'ready') readLibrary();
  }, [available, enabled]);
  return enabled && available === false ? unconfiguredLibrary : value;
}

// 动画资源作者值到素材帧率；资源清单未读到时为 null。
export function useAnimationFrameRates(enabled: boolean): ReadonlyMap<string, number> | null {
  const value = useAnimationLibrary(enabled);
  return useMemo(() => value.kind === 'ready'
    ? new Map(value.library.clips.filter(hasAnimationValue).map(clip => [clip.value, clip.frameRate])) : null, [value]);
}
