import { array, boolean, choice, identity, nullable, number, object, opaque, optional, text, type Decoder } from './playerRecords';
import type { SourceFile } from './types';
import type { WorkspaceEditingView } from './workspaceDocuments';

export const readQuickScenes = array(object({ publication: object({ path: text, revision: text }), scenePath: text, sceneGuid: text, sceneRevision: text }));
export const readPublishedTimelineScene = object({ path: text, guid: text, dependencyHash: text });
export const readQuickEntry = (value: unknown, path = 'PreviewQuick.entry') => {
  const { kind } = object({ kind: choice('graph', 'timeline', 'graphEntry') })(value, path);
  switch (kind) {
    case 'graph': return { kind, ...object({ graphId: text, machine: number })(value, path) };
    case 'timeline': return { kind, ...object({ timelineId: text })(value, path) };
    case 'graphEntry': return { kind, ...object({ graphId: text, entryId: text })(value, path) };
  }
};
const authoring = object({ documentPath: text, savedRevision: text, entry: readQuickEntry });
const document = object({ kind: text, documentPath: text, identity: text, revision: text, savedRevision: text, hasUnsavedChanges: boolean });
const source = object({ kind: text, authoring, revision: text, sceneRevision: nullable(text), documents: array(document) });
const documentInput = object({ kind: choice('documentInput'), documentPath: text, savedRevision: text, inputId: text, schemeId: text });
const inputSource = (value: unknown, path = 'PreviewQuick.input.source') => {
  const { kind } = object({ kind: choice('documentInput', 'rootDefaults') })(value, path);
  switch (kind) {
    case 'documentInput': return documentInput(value, path);
    case 'rootDefaults': return { kind };
  }
};
const inputDeclaration = object({ inputId: text, kind: text, type: nullable(text) });
const inputPoint = object({ inputId: text, time: number, value: opaque });
const conditionPoint = object({ key: text, time: number, satisfied: boolean, restoreDefault: boolean });
const condition = object({
  key: text, label: text, source: text, operationIndex: number, undeterminable: boolean, defaultSatisfied: boolean, group: nullable(text),
});
const location = object({ documentPath: text, graphId: text, nodeId: text, edgeId: text, displayPath: text });
// 执行实例与按实例分道的路线：快速推演和真实运行档案交出同一种实例表。
const routeInstance = object({
  id: number, parent: nullable(number), carrier: text, root: text, documentPath: nullable(text),
  start: number, end: number, endReason: nullable(text), command: nullable(location),
});
export const readRouteLanes = object({
  instances: array(routeInstance),
  segments: array(object({ instance: number, timelineId: text, start: number, end: number, localStart: number, localEnd: number })),
  frameSeconds: array(number),
});
export type RouteLanes = ReturnType<typeof readRouteLanes>;
const scheme = object({ source: inputSource, name: text, revision: text, timelineId: nullable(text) });
const description = object({
  scenePath: nullable(text), carrierPath: text, carrierIdentity: text, actorId: text, actorScope: text, tickRate: number,
  documents: array(object({ kind: text, documentPath: text, identity: text, displayName: text, savedRevision: text,
    entries: array(object({ entry: readQuickEntry, displayName: text, isDefault: boolean })) })),
  inputs: array(inputDeclaration), actionRequests: array(object({ inputId: text, bufferSeconds: number })),
  root: nullable(object({
    authoring, label: text, machines: array(object({ authoring, operation: number, entryTimeline: nullable(text), entryTimelineId: nullable(text) })),
    inputSchemes: array(scheme), currentInputScheme: nullable(inputSource), defaultInput: nullable(documentInput),
    sceneApplyUnavailableReason: nullable(text), conditions: array(condition),
  })),
  source: nullable(source), note: text,
});
const graphValueSeries = object({
  clipId: nullable(text), documentPath: text, graphId: text, nodeId: text, portId: text, invocationPath: text,
  samples: array(object({ seconds: number, value: text })),
});
const graphExecution = (value: unknown, path = 'PreviewQuick.plan.graphExecution') => {
  const { kind } = object({ kind: choice('completed', 'inProgress', 'failed') })(value, path);
  switch (kind) {
    case 'completed':
    case 'inProgress': return { kind, ...object({ series: array(graphValueSeries) })(value, path) };
    case 'failed': return { kind, ...object({ error: text })(value, path) };
  }
};
const plan = object({
  root: text, sourceType: text, clock: object({ unit: text, origin: number, owner: text, tickRate: number }),
  input: inputSource, inputSchemeRevision: text, inputRevision: text, conditionsUsed: array(conditionPoint),
  assumptions: array(text), duration: number, stopReason: nullable(text), stopDetail: nullable(text), status: text,
  instances: array(routeInstance),
  segments: array(object({
    instance: number, timeline: nullable(text), timelineId: nullable(text), documentPath: nullable(text), state: text, stateSource: nullable(location),
    start: number, end: number, localStart: number, localEnd: number, playback: number, cycle: number,
    occurrence: number, playbackCompleted: boolean, callerPlayback: number, callerClipId: text,
    conditionDependencies: array(object({ key: text, label: text, written: boolean })),
  })),
  conditions: array(condition),
  suggestions: array(object({
    fromState: text, toState: text, transition: text, fromSource: nullable(location), toSource: nullable(location), transitionSource: location,
    start: number, end: number, missing: array(object({ key: text, label: text })), branch: choice('None', 'Taken', 'Other'),
  })),
  declaredInputs: array(inputDeclaration), inputsUsed: array(inputPoint), inputSource: text,
  graphExecution: optional(graphExecution),
});
// 快预览播放器：按其进程与画面尺寸建共享画面区；画面像素在画面区帧槽 surfaceSequence 里。
const player = object({ liveId: text, processId: nullable(number), width: number, height: number });
const frame = object({
  jobId: identity<'quick-job'>(), requestId: text, sourceRevision: text, inputRevision: text,
  requestedSeconds: number, sampledSeconds: number, sampledRevision: text, surfaceSequence: text, flipY: boolean,
});
const status = object({
  jobId: identity<'quick-job'>(), stage: text, completed: boolean, cancellationRequested: boolean,
  nativeMode: text, adoptedMode: nullable(text), source: nullable(source), samplesDone: number, samplesTotal: number,
  outputDirectory: nullable(text), summaryPath: nullable(text), plan: nullable(plan), error: nullable(text),
  cleanupErrors: array(text), notes: array(text), logErrors: array(text), frame: nullable(frame), description: nullable(description),
  player: nullable(player),
});
const reply = <T>(data: Decoder<T>) => object({ success: boolean, pending: boolean, code: nullable(text), message: nullable(text), data: nullable(data), rawJson: text });

export const readQuickDescriptionReply = reply(description);
export const readQuickStatusReply = reply(status);
export type PreviewQuickDescription = ReturnType<typeof description>;
export type PreviewQuickSource = ReturnType<typeof source>;
export type PreviewQuickPlan = ReturnType<typeof plan>;
export type PreviewQuickLocation = ReturnType<typeof location>;
export type RouteInstance = ReturnType<typeof routeInstance>;
export type PreviewQuickStatus = ReturnType<typeof status>;
export type PreviewQuickJobId = PreviewQuickStatus['jobId'];
export type PreviewQuickFrame = ReturnType<typeof frame>;
export type PreviewQuickPlayer = ReturnType<typeof player>;
export type PreviewQuickSeekRequest = Pick<PreviewQuickFrame, 'requestId' | 'sourceRevision' | 'inputRevision'> & { seconds: number };
export type PreviewQuickRetimeRequest = PreviewQuickSeekRequest & { timelineId: string;
  clips: { clipId: string; startRaw: number; endRaw: number; clipInRaw?: number }[] };
export type PreviewQuickStatusReply = ReturnType<typeof readQuickStatusReply>;
export type PreviewQuickDescriptionReply = ReturnType<typeof readQuickDescriptionReply>;
export type PreviewQuickEntry = ReturnType<typeof readQuickEntry>;
export type PreviewQuickAuthoringTarget = ReturnType<typeof authoring>;
export type PreviewQuickInputSource = ReturnType<typeof inputSource>;
export type PreviewQuickRoot = { kind: 'nativeDocument'; authoring: PreviewQuickAuthoringTarget }
  | { kind: 'webEditingView'; authoring: PreviewQuickAuthoringTarget; editingView: WorkspaceEditingView }
  | { kind: 'authoringDocument'; authoring: PreviewQuickAuthoringTarget };
export interface PreviewQuickTarget {
  scenePath: string | null;
  scenePublication?: SourceFile;
  root: PreviewQuickRoot | null;
}
// 两个修订为 null 表示跟随当前内容：宿主只捕获一次，在作业状态里交回实际修订与完整来源描述。
export interface PreviewQuickInput {
  source: PreviewQuickInputSource;
  revision: string | null;
}
export interface PreviewQuickRequest {
  mode: 'quick';
  target: PreviewQuickTarget & { root: PreviewQuickRoot };
  sourceRevision: string | null;
  input: PreviewQuickInput;
  outputDirectory: string;
  initialSeconds: number;
  timeoutSeconds?: number;
}
