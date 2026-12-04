import { getJson, postJson, query, send } from './http';
import type { Sources } from './types';
import { readPlayerHost, readPlayerInputCatalog } from './playerRecords';
import { readPublishedTimelineScene, readQuickDescriptionReply, readQuickScenes, readQuickStatusReply, type PreviewQuickJobId, type PreviewQuickRequest, type PreviewQuickRetimeRequest, type PreviewQuickSeekRequest, type PreviewQuickTarget } from './previewQuickRecords';

const base = '/api/preview';

async function planQuick(request: PreviewQuickRequest, signal: AbortSignal) {
  const response = await send(base + '/quick/plans?lifetime=page', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  }, [409]);
  if (response.body === null) throw new Error('宿主没有返回快预览回执。');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    let record = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error('宿主的快预览回执未读完。');
      const end = value.indexOf('\n');
      if (end >= 0) {
        const reply = readQuickStatusReply(JSON.parse(record + value.slice(0, end)), 'PreviewQuick.start');
        return { reply, finished: reader.read().finally(() => reader.releaseLock()) };
      }
      record += value;
    }
  } catch (error) {
    reader.releaseLock();
    throw error;
  }
}

export const previewApi = {
  host: (signal?: AbortSignal) => getJson<unknown>(`${base}/host`, signal).then(value => readPlayerHost(value)),
  sources: (signal?: AbortSignal) => getJson<Sources>(`${base}/sources`, signal).then(sources => ({
    ...sources, quickScenes: readQuickScenes(sources.quickScenes, 'Preview.sources.quickScenes'),
    timelines: sources.timelines.map((timeline, index) => ({ ...timeline,
      scene: readPublishedTimelineScene(timeline.scene, `Preview.sources.timelines[${index}].scene`),
    })),
  })),
  inputs: (scene: string, revision: string, signal?: AbortSignal) =>
    getJson<unknown>(`${base}/inputs${query({ scene, revision })}`, signal).then(value => readPlayerInputCatalog(value)),
  describeQuick: (target: PreviewQuickTarget, signal?: AbortSignal) =>
    postJson<unknown>(`${base}/quick/describe`, target, signal, [409]).then(value => readQuickDescriptionReply(value, 'PreviewQuick.describe')),
  planQuick,
  // waitWhileStage：宿主等到作业离开该阶段或结束再答复，不必定时轮询。
  quickStatus: (jobId: PreviewQuickJobId, signal?: AbortSignal, waitWhileStage?: string) =>
    getJson<unknown>(`${base}/quick/plans/${encodeURIComponent(jobId)}${query({ stage: waitWhileStage })}`, signal, [409])
      .then(value => readQuickStatusReply(value, 'PreviewQuick.status')),
  seekQuick: (jobId: PreviewQuickJobId, request: PreviewQuickSeekRequest, signal?: AbortSignal) =>
    postJson<unknown>(`${base}/quick/plans/${encodeURIComponent(jobId)}/seek`, request, signal, [409])
      .then(value => readQuickStatusReply(value, 'PreviewQuick.seek')),
  retimeQuick: (jobId: PreviewQuickJobId, request: PreviewQuickRetimeRequest, signal?: AbortSignal) =>
    postJson<unknown>(`${base}/quick/plans/${encodeURIComponent(jobId)}/retime`, request, signal, [409])
      .then(value => readQuickStatusReply(value, 'PreviewQuick.retime')),
  cancelQuick: (jobId: PreviewQuickJobId, signal?: AbortSignal) =>
    postJson<unknown>(`${base}/quick/plans/${encodeURIComponent(jobId)}/cancel`, undefined, signal, [409])
      .then(value => readQuickStatusReply(value, 'PreviewQuick.cancel')),
};
