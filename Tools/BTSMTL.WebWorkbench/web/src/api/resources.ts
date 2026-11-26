import { send } from './http';
import type { AnimationLibrary } from './types';
import { array, boolean, choice, nullable, number, object, text } from './playerRecords';

const readAnimationLibrary = object({
  schema: choice('btsmtl-web-animation-library/1'), complete: boolean, file: text, sha256: text, sourceSha256: text,
  clips: array(object({ name: text, category: text, animationIndex: number, duration: number, exportedDuration: number,
    frameRate: number, unityAsset: text, value: nullable(text), provenance: object({ description: text }),
    resource: object({ identity: text, guid: text, localFileId: text, contentRevision: text }) })),
});

export type AnimationLibrarySnapshot = { kind: 'ready'; etag: string; library: AnimationLibrary };

export const resourceApi = {
  async animations(etag: string | null): Promise<AnimationLibrarySnapshot | { kind: 'unchanged' }> {
    const response = await send('/api/resources/animations', {
      cache: 'no-store',
      headers: etag === null ? undefined : { 'If-None-Match': etag },
    }, [304]);
    if (response.status === 304) return { kind: 'unchanged' };
    const revision = response.headers.get('ETag');
    if (revision === null) throw new Error('动画素材清单的响应缺少 ETag。');
    const library = readAnimationLibrary(await response.json(), 'AnimationLibrary');
    return { kind: 'ready', etag: revision, library };
  },
  animationFilePath: (sha256: string) => `/api/resources/animations/file/${encodeURIComponent(sha256)}`,
};
