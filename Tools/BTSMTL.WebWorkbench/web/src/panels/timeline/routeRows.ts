import type { PreviewQuickPlan, RouteInstance, RouteLanes } from '../../api/previewQuickRecords';
import type { AuthorTimeline } from '../../api/types';
import { documentSegmentId, type TimelineSegment } from '../../state/timelineModel';

export type RouteSource = { kind: 'quick'; route: PreviewQuickPlan } | { kind: 'archive'; route: RouteLanes };

export interface RecordedPlaybackRow {
  kind: 'recorded';
  id: string;
  playback: RouteLanes['segments'][number];
  label: string;
  hasAuthorTimeline: boolean;
}

type LaneSegment = RecordedPlaybackRow | { kind: 'quick'; segment: TimelineSegment };
export interface RouteLane { instance: RouteInstance; label: string; segments: LaneSegment[] }

export function routeLanes(source: RouteSource, timelines: AuthorTimeline[], inputTimeline: string | null,
  rootName: (root: string) => string): RouteLane[] {
  const byId = new Map(timelines.map(timeline => [timeline.documentId, timeline]));
  const { instances, segments } = source.route;
  const carriers = new Map<string, number>();
  for (const instance of instances)
    carriers.set(instance.carrier, (carriers.get(instance.carrier) ?? 0) + 1);
  const lanes = new Map<number, RouteLane>();
  for (const instance of instances) {
    const suffix = carriers.get(instance.carrier)! > 1 ? ` #${instance.id}` : '';
    lanes.set(instance.id, { instance, label: `${instance.carrier}${suffix} · ${rootName(instance.root)}`, segments: [] });
  }
  for (const [index, { instance, timelineId }] of segments.entries()) {
    const lane = lanes.get(instance);
    if (lane === undefined) throw new Error(`路线第 ${index} 段属于未声明的实例 ${instance}`);
    const timeline = timelineId === null ? undefined : byId.get(timelineId);
    if (source.kind === 'archive') {
      const playback = source.route.segments[index];
      lane.segments.push({ kind: 'recorded', id: `recorded:${index}`, playback,
        label: timeline?.displayName ?? `Timeline ${playback.timelineId.slice(0, 8)}`, hasAuthorTimeline: timeline !== undefined });
      continue;
    }
    if (timeline && timeline.documentId !== inputTimeline) {
      const segment = source.route.segments[index];
      const origin = segment.start - segment.localStart;
      const id = segments.length === 1 && origin === 0 ? documentSegmentId(timeline.documentId) : `route:${index}`;
      lane.segments.push({ kind: 'quick', segment: { id, documentId: timeline.documentId, quickIndex: index,
        owner: segment.documentPath ?? undefined, origin, start: segment.start, end: segment.end,
        timeline, length: segment.localEnd - segment.localStart } });
    }
  }
  return [...lanes.values()];
}
