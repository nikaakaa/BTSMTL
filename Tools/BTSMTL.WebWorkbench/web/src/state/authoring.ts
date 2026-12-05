import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  authoringApi, authoringOwner, authoringRootFiles, authoringTarget, authoringTargetKey, type AuthoringTarget, type ReferenceReplacementCompleted, type ReferenceReplacementPrepared, type ReferenceReplacementResult, type ElementTemplate,
  type GraphTemplate, type InputPlanContext, type InputRevision, type InputSaveResult, type PlayerContentRefreshReceipt, type PlayerContentRefreshTarget,
  type ScenarioDraftRequest, type DocumentCreationRequest, type AuthoringGraph, type AuthoringGraphRelation, type AuthoringEditingView, type AuthoringElements,
  type DocumentDeleteResult, type AuthoringFormatError, type DocumentSaveResult,
} from '../api/authoring';
import { ApiError, isAbort } from '../api/http';
import { workspaceDocumentsApi, WorkspaceDocumentSaveConflict, type DocumentType, type MacroInterfaceEdit, type StorageRoles, type WorkspaceDocumentChange, type WorkspaceDocumentElement, type WorkspaceDocumentInfo, type WorkspaceDocumentRead, type WorkspaceDocumentRevisionConflict, type WorkspaceDocumentSnapshot, type WorkspaceDocumentWrite, type WorkspaceFeatures } from '../api/workspaceDocuments';
import type { VariablesQuery, VariablesValue } from '../api/variables';
import { playerApi } from '../api/player';
import { resourceRegistrationApi, scopeQueryKey, type AuthoringScope, type ScopeQuery } from '../api/resourceRegistration';
import type { PlayerJobId, PlayerJobReceipt } from '../api/playerRecords';
import type { PreviewQuickEntry } from '../api/previewQuickRecords';
import type { AuthorTimeline, ExecutionCall, GraphNode, GraphPort, RunSource } from '../api/types';
import {
  JsonFloat, cloneJson, fpRaw, fpSeconds, numberOf, parseSkillJson, setIn, shapeOf, sortedObject, stringifySkillJson, writeSkillJson, type JsonObject, type JsonValue,
} from './skillJson';
import {
  connectionId, connectionSourcePort, connectionTarget, connectionTargetPort, connectionsOf, layoutNodesOf, nodeId, nodeType, nodesOf,
  storedNodeName, transitionPayload,
} from './graphDocument';
import { isWeighted, splitCurve } from './curveSplit';
import { consoleActions, selectedScene, selectionActions, useWorkbench, type SelectionSlice } from './store';
import { documentObservationNotice, graphHierarchy, nodeTypeDisplayNames, routeObservation, type DocumentObservationBinding } from './graphModel';
import { findTimelineClip as findTimelineClipInViews, findTimelineMarker, findTimelineTrack, type TimelineObservationBinding } from './timelineModel';
import { playerService } from './player';
import { session } from './session';

// 作者编辑（共享文档 9.x）：当前运行所属文档的 JSON 文件。原文按路径保存；编辑过的文件解析后改写，
// 保存时整份写回。宿主未启用作者接口时 available=false，作者模式不可用。

export interface AuthoringState {
  // null 为尚未探测；false 为宿主未启用作者接口。
  available: boolean | null;
  unavailableReason: string | null;
  // 作者模式：Timeline、节点图可编辑；运行观察时只读。
  author: boolean;
  target: AuthoringTarget | null;
  documents: Record<string, AuthoringDocument>;
  directory: WorkspaceDocumentInfo[] | null;
  documentTypes: DocumentType[];
  workspaceFeatures: WorkspaceFeatures | null;
  carrierRevision: string | null;
  resourceTarget: { kind: 'scope'; query: ScopeQuery } | null;
  scopes: Record<string, ScopeDocument>;
}

export interface ScopeDocument {
  source: AuthoringScope;
}

type MacroInterfaceParameters = Pick<MacroInterfaceEdit, 'inputs' | 'outputs'>;

export const scopeDocument = (state: AuthoringState, target = state.resourceTarget?.kind === 'scope' ? state.resourceTarget.query : null) =>
  target === null ? undefined : state.scopes[scopeQueryKey(target)];

export interface AuthoringDocument {
  kind: WorkspaceDocumentInfo['kind'];
  rootFile: WorkspaceDocumentInfo['rootFile'];
  identity: WorkspaceDocumentInfo['identity'] | null;
  sourceIdentity: string | null;
  contentDomain: string | null;
  authoringType: string | null;
  name: string;
  roles: StorageRoles;
  draftPreviewEntry?: PreviewQuickEntry;
  variables: VariablesQuery | null;
  variablesWriting: boolean;
  programId: string | null;
  inputActorId: string | null;
  inputRevision: { kind: 'catalog' } | { kind: 'saved'; items: InputRevision[] } | { kind: 'rejected'; reason: string };
  saveRunId: PlayerJobId | null;
  revision: string | null;
  sourceRevision: string | null;
  documentRevision: string | null;
  files: Readonly<Record<string, string>>;
  sourceFiles: Record<string, string>;
  // 编辑过及新建的文件（路径 → 解析后的文档），逐次修改递增 version。
  edited: Record<string, JsonValue>;
  // 待删除的原文件（删除状态、节点或片段后不再被引用的专属图与 Timeline）。
  removed: string[];
  macroInterfaceDraft: MacroInterfaceParameters | null;
  version: number;
  undo: Snapshot[];
  redo: Snapshot[];
  loading: boolean;
  externalChange: 'modified' | 'deleted' | null;
  // 网页新增（含粘贴）节点的端口：来自类型描述或复制源，保存并重跑前用于显示与连线。
  addedPorts: Record<string, AddedPort[]>;
  saving: boolean;
  // 最近一次保存的编译结论；文件写入后由正式编译器判断。
  lastSave: SaveOutcome | null;
  // 作者 JSON 与当前未保存修改的图投影；来源被拒时给出原因。
  documentGraphs: AuthoringGraph[] | null;
  documentElements: WorkspaceDocumentElement[] | null;
  documentRelations: AuthoringGraphRelation[];
  dependencyReads: WorkspaceDocumentRead[];
  documentError: string | null;
  tickRate: number | null;
  execution: AuthoringEditingView['execution'];
}

interface SaveOutcomeMessage {
  ok: boolean;
  message: string;
  errors: AuthoringFormatError[];
}

export type SaveOutcome = SaveOutcomeMessage & (
  | (SavedCompilation & { preview: PlayerContentRefreshReceipt | null })
  | Pick<InputSaveResult, 'saved' | 'compilationState' | 'preview' | 'previewError' | 'jobError'>
  | { saved: true; compilationState: 'not-requested'; runtimeState: 'pending' | 'unavailable'; preview: null }
  | { saved: boolean; compilationState: 'not-started'; preview: null }
  | { saved: true; compilationState: 'failed'; preview: null }
  | (SavedCompilation & { publicationState: 'failed'; preview: null })
  | (SavedCompilation & { runtimeState: 'unavailable'; preview: null })
  | { saved: false | null; compilationState: null; preview: null }
);

export interface AddedPort {
  id: string;
  displayName: string;
  direction: 'input' | 'output';
  isTrigger: boolean;
  valueType: string;
  storageType?: string | null;
  objectKind?: string | null;
  objectKindName?: string | null;
  acceptedObjectKinds?: string[] | null;
}

export const newDocument = (): Omit<AuthoringDocument, 'kind'> => ({
  rootFile: null, identity: null, sourceIdentity: null, contentDomain: null, authoringType: null, name: '', roles: {}, variables: null, variablesWriting: false,
  programId: null, inputActorId: null,
  inputRevision: { kind: 'catalog' }, saveRunId: null, revision: null, sourceRevision: null, documentRevision: null,
  files: {}, sourceFiles: {}, edited: {}, removed: [], macroInterfaceDraft: null, version: 0, undo: [], redo: [],
  loading: false, externalChange: null, addedPorts: {},
  saving: false, lastSave: null,
  documentGraphs: null, documentElements: null, documentRelations: [], dependencyReads: [], documentError: null, tickRate: null,
  execution: { previewScope: null, runtimeScope: null },
});

export const variablesDrafts = (values: readonly VariablesValue[]): Record<string, AuthoringDocument> =>
  Object.fromEntries(values.map((value): [string, AuthoringDocument] => [authoringTarget('variables', value.m_OwnerId).documentPath,
    { ...newDocument(), kind: 'variables', rootFile: authoringRootFiles.variables, identity: value.m_OwnerId,
      edited: { [authoringRootFiles.variables]: cloneJson(value) }, version: 1 }]));

const closedDocument = newDocument();

export const useAuthoring = create<AuthoringState>()(() => ({
  available: null, unavailableReason: null, author: false, target: null, documents: {}, directory: null, documentTypes: [], workspaceFeatures: null,
  carrierRevision: null,
  resourceTarget: null, scopes: {},
}));

export const authoringDocument = (state: AuthoringState, target = state.target): Omit<AuthoringDocument, 'kind'> =>
  target === null ? closedDocument : state.documents[authoringTargetKey(target)];
export function authoringDocumentName({ rootFile, roles, edited, name }: Pick<AuthoringDocument, 'rootFile' | 'roles' | 'edited' | 'name'>): string {
  const root = rootFile === null ? undefined : edited[rootFile] as JsonObject | undefined;
  const field = roles.displayName;
  const draftName = field === undefined ? undefined : root?.[field];
  return typeof draftName === 'string' ? draftName : name;
}

export const authoringDependencyRevisions = (state: AuthoringState) =>
  new Map(authoringDocument(state).dependencyReads.map(({ documentPath, revision }) => [documentPath, revision]));

export const ownsAuthoringGraph = (state: AuthoringState, id: string): boolean => {
  const target = state.target;
  return target !== null && authoringDocument(state).documentGraphs?.some(graph => graph.id === id && graph.owner === target.documentPath) === true;
};

export const get = () => {
  const state = useAuthoring.getState();
  return { ...state, ...authoringDocument(state) };
};
export const set = useAuthoring.setState;
export const setDocument = (patch: Partial<AuthoringDocument>, target = get().target!) => {
  const state = useAuthoring.getState();
  const key = authoringTargetKey(target);
  set({ documents: { ...state.documents, [key]: { ...state.documents[key], ...patch } } });
};
const isActiveTarget = (target: AuthoringTarget) => {
  const current = get().target;
  return current !== null && authoringTargetKey(current) === authoringTargetKey(target);
};

export function useDocumentObservationBinding(): DocumentObservationBinding {
  const { graphs, dirty } = useAuthoring(useShallow(state => {
    const document = authoringDocument(state);
    const owners = new Set(document.documentGraphs?.map(graph => graph.owner));
    if (state.target !== null) owners.add(state.target.documentPath);
    return { graphs: document.documentError === null && document.sourceRevision !== null ? document.documentGraphs : null,
      dirty: Object.entries(state.documents).some(([key, owner]) => owners.has(key) && isDocumentDirty(owner)) };
  }));
  return useMemo(() => ({ programs: graphs === null ? null : new Map(graphs.map(graph => [graph.programId, graph.programRevision])), dirty }),
    [graphs, dirty]);
}

export function useDocumentObservationNotice(call: ExecutionCall | null = null): string | null {
  const binding = useDocumentObservationBinding();
  return useWorkbench(state => {
    if (state.runId === null) return null;
    const observation = routeObservation(state);
    return documentObservationNotice(observation.kind === 'ready' ? observation.route : null, binding, call)
      ?? (observation.kind === 'unavailable' ? observation.reason : null);
  });
}

export function useTimelineObservationBinding(dirty: boolean): TimelineObservationBinding {
  const { lastSave, sourceRevision } = useAuthoring(useShallow(state => {
    const document = authoringDocument(state);
    return { lastSave: document.lastSave, sourceRevision: document.sourceRevision };
  }));
  return useMemo(() => {
    if (dirty) return { kind: 'unavailable', reason: '作者内容已有修改，Timeline 运行叠加已过期；原档案保留。' };
    const receipt = lastSave?.compilationState === 'succeeded' ? lastSave.preview : null;
    if (receipt === null) return { kind: 'unavailable', reason: '尚未取得当前编辑内容的 Timeline 预览采用回执，运行叠加不可用。' };
    if (sourceRevision === null || receipt.sourceRevision !== sourceRevision)
      return { kind: 'unavailable', reason: '预览回执尚未对应当前完整编辑内容，Timeline 运行叠加不可用。' };
    switch (receipt.stage) {
      case 'accepted': return { kind: 'unavailable', reason: '当前 Timeline 已准备，Player 尚未确认采用，运行叠加不可用。' };
      case 'failed':
      case 'unavailable': return { kind: 'unavailable', reason: receipt.error };
      case 'adopted': return receipt.adoptedContent.kind === 'timeline'
        ? { kind: 'unavailable', reason: '独立 Timeline 在画面面板按自身时钟播放。' }
        : { kind: 'ready', sceneRevision: receipt.adoptedContent.revision, programs: receipt.package.observation.programs };
    }
  }, [dirty, lastSave, sourceRevision]);
}

export function useDocumentGraphHierarchy() {
  const { graphs, relations } = useAuthoring(useShallow(state => ({
    graphs: authoringDocument(state).documentGraphs, relations: authoringDocument(state).documentRelations,
  })));
  return useMemo(() => graphHierarchy(graphs ?? [], relations), [graphs, relations]);
}

export const isTimelineFile = (path: string) => path === 'timeline.json' || path.startsWith('timelines/') && path.endsWith('.json');
const usesGraphModels = (document: Pick<WorkspaceDocumentInfo, 'kind' | 'roles'>) =>
  document.roles.entryGraph !== undefined || document.kind === 'timeline' || document.kind === 'graph' || document.kind === 'scenario';

export function timelinePath(documentId: string) {
  const root = currentDocument('timeline.json') as JsonObject | null;
  return root?.m_AuthoringId === documentId ? 'timeline.json' : `timelines/${documentId}.json`;
}

let loadController: AbortController | null = null;
let previewEffects: AbortController | null = null;
let documentChangeWatch: AbortController | null = null;
type DocumentOpenResult = 'opened' | 'cancelled' | 'failed';

export function watchAuthoringChanges() {
  if (Object.values(useAuthoring.getState().documents).some(document => document.saving)) return null;
  documentChangeWatch?.abort();
  return documentChangeWatch = new AbortController();
}

function beginDocumentSave(target: AuthoringTarget, patch: Partial<AuthoringDocument> = {}) {
  documentChangeWatch?.abort();
  setDocument({ ...patch, saving: true }, target);
}

useAuthoring.subscribe((state, previous) => {
  if (state.target !== previous.target) previewEffects?.abort();
});

type PreviewSelection =
  | { kind: 'selected'; target: PlayerContentRefreshTarget; scene: { path: string; revision: string } }
  | { kind: 'unavailable'; reason: string };
type SavedCompilation = Pick<Extract<DocumentSaveResult, { compilationState: 'succeeded' }>, 'saved' | 'compilationState' | 'compilation'>;

export async function selectedPreview(inputSource?: RunSource, parameters?: Readonly<Record<string, unknown>>,
  timeline?: { scene: AuthoringEditingView['scene'] }): Promise<PreviewSelection> {
  const state = useWorkbench.getState();
  const mode = state.host?.modes.find(item => item.id === state.previewMode);
  if (!mode) return { kind: 'unavailable', reason: '未选择预览档位，运行未应用' };
  if (!mode.available || !mode.createsRun) return { kind: 'unavailable', reason: mode.reason };
  const liveId = state.liveId;
  if (!liveId) return { kind: 'unavailable', reason: '未选择 Player，预览未刷新' };
  try {
    const live = await playerApi.live(liveId);
    if (timeline) {
      const { scene } = timeline;
      if (!scene) return { kind: 'unavailable', reason: '请先选择已发布的场景，再应用独立 Timeline' };
      if (live.state !== 'connected') return { kind: 'unavailable', reason: 'Player 尚未连接，独立 Timeline 未载入' };
      return { kind: 'selected', target: { requestId: crypto.randomUUID(), liveId: live.identity.liveId,
        projectParameters: { kind: 'timeline', scene: scene.path, sceneRevision: scene.revision },
        channels: live.identity.channels }, scene };
    }
    const { player, previewTarget } = live;
    if (previewTarget === null) {
      const error = player?.state === 'failed' ? player.error : null;
      return { kind: 'unavailable', reason: error === null
        ? '所选 Player 尚无已确认载入的内容，预览未刷新' : `所选 Player 载入失败：${error}` };
    }
    const { liveId: targetLiveId, content, channels } = previewTarget;
    if (content.kind !== 'scene')
      return { kind: 'unavailable', reason: '所选 Player 当前载入 Timeline，文档刷新需要场景内容' };
    if (channels === null)
      return { kind: 'unavailable', reason: '所选 Player 上次载入未声明录制通道，重新载入内容后才能刷新预览' };
    return { kind: 'selected', target: { requestId: crypto.randomUUID(), liveId: targetLiveId,
      projectParameters: { ...parameters, scene: content.scene, sceneRevision: content.revision, source: inputSource ?? content.source },
      channels }, scene: { path: content.scene, revision: content.revision } };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { kind: 'unavailable', reason: `无法读取所选 Player，预览未刷新：${error.reason}` };
  }
}

const previewMessages = {
  accepted: '预览已受理，等待 Player 采用',
  adopted: 'Player 已采用本次内容',
  failed: 'Player 采用失败',
  unavailable: '预览不可用',
} satisfies Record<PlayerContentRefreshReceipt['stage'], string>;

function savedOutcome(save: SavedCompilation, preview: PlayerContentRefreshReceipt | null, unavailableReason: string | null = null): SaveOutcome {
  const { saved, compilationState, compilation } = save;
  const outcome = { saved, compilationState, compilation, errors: [] };
  const compiled = `已保存，${compilation.artifactReused ? '本次复用已编译产物' : '本次编译完成'}`;
  if (preview === null && unavailableReason !== null)
    return { ...outcome, preview, ok: false, runtimeState: 'unavailable', message: `${compiled}；${unavailableReason}` };

  const detail = preview === null ? '未请求运行应用' : `${previewMessages[preview.stage]}${preview.error === null ? '' : `：${preview.error}`}`;
  return { ...outcome, preview, ok: preview === null || preview.stage === 'accepted' || preview.stage === 'adopted',
    message: `${compiled}；${detail}` };
}

function inputSaveMessage(outcome: Pick<InputSaveResult, 'preview' | 'previewError' | 'jobError'>) {
  return ['输入方案已保存，无需编译文档',
    outcome.previewError === null ? outcome.preview === null ? null : `所选 Player 重载：${outcome.preview.stage}`
      : `预览提交失败：${outcome.previewError}`,
    outcome.jobError === null ? null : `作业提交失败：${outcome.jobError}`,
  ].filter(item => item !== null).join('；');
}

function documentSaveLog<T extends { documents: WorkspaceDocumentInfo[]; content?: unknown }>({ documents, content: _content, ...receipt }: T) {
  return JSON.stringify({ ...receipt, documents: documents.map(({ documentPath, revision }) => ({ documentPath, revision })) }, null, 2);
}

function bindSaveRun(target: AuthoringTarget, receipt: PlayerJobReceipt, controller: AbortController) {
  const document = useAuthoring.getState().documents[target.documentPath];
  if (document === undefined || document.saving) return;
  setDocument({ saveRunId: receipt.jobId }, target);
  if (!controller.signal.aborted && (receipt.stage === 'completed' ||
    useWorkbench.getState().archiveJobs.some(job => job.jobId === receipt.jobId && job.stage === 'completed')))
    session.selectRun(receipt.jobId, 'first-image');
}

function sameSaveScene(left: AuthoringEditingView['scene'], right: AuthoringEditingView['scene']) {
  return left?.path === right?.path && left?.revision === right?.revision;
}

function saveSceneOutcome(outcome: SaveOutcome, scene: AuthoringEditingView['scene'],
  current = sameSaveScene(scene, selectedScene(useWorkbench.getState()))): SaveOutcome {
  return current ? outcome : { ...outcome,
    message: `${outcome.message}。此回执对应保存时场景 ${scene?.path ?? '未选择'}，当前场景选择已改变` };
}

async function trackInputPreview(input: {
  target: AuthoringTarget; scene: AuthoringEditingView['scene']; preview: NonNullable<InputSaveResult['preview']>;
  liveId: string; controller: AbortController;
}) {
  const { target, scene, liveId, controller } = input;
  let receipt = input.preview;
  const commandId = receipt.commandId;
  if (commandId === null) return;
  const currentSave = () => {
    const outcome = useAuthoring.getState().documents[target.documentPath]?.lastSave;
    return outcome?.compilationState === 'not-required' && outcome.preview?.commandId === commandId ? outcome : null;
  };
  try {
    while (receipt.stage === 'sent' || receipt.stage === 'submitted') {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (currentSave() === null) return;
      const nextReceipt = await playerApi.readCommand(liveId, commandId);
      const outcome = currentSave();
      if (outcome === null) return;
      if (nextReceipt.stage !== receipt.stage) {
        const next = { ...outcome, preview: nextReceipt };
        setDocument({ lastSave: saveSceneOutcome({ ...next, message: inputSaveMessage(next) }, scene) }, target);
      }
      receipt = nextReceipt;
    }
    if (receipt.stage === 'applied' && !controller.signal.aborted) await playerService.refresh();
  } catch (error) {
    if (isAbort(error)) return;
    const outcome = currentSave();
    if (outcome === null) return;
    setDocument({ lastSave: saveSceneOutcome({ ...outcome,
      message: `${inputSaveMessage(outcome)}；预览状态读取失败：${error instanceof Error ? error.message : String(error)}` }, scene) }, target);
    consoleActions.error('预览', error);
  }
}

async function trackPreview(input: {
  target: AuthoringTarget; scene: AuthoringEditingView['scene']; save: SavedCompilation;
  receipt: PlayerContentRefreshReceipt; controller: AbortController; viewport: { width: number; height: number } | null;
}) {
  const { target, scene, save, controller, viewport } = input;
  let receipt = input.receipt;
  const ownsReceipt = () => {
    const outcome = useAuthoring.getState().documents[target.documentPath]?.lastSave;
    return outcome?.compilationState === 'succeeded' && outcome.preview?.requestId === input.receipt.requestId;
  };
  try {
    while (receipt.stage === 'accepted') {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!ownsReceipt()) return;
      const next = await authoringApi.refreshStatus(receipt.statusPath);
      if (!ownsReceipt()) return;
      if (next.stage !== receipt.stage) {
        const outcome = saveSceneOutcome(savedOutcome(save, next), scene);
        setDocument({ lastSave: outcome }, target);
        consoleActions.log(outcome.ok ? 'info' : 'error', '预览', `${target.documentPath}：${outcome.message}`, JSON.stringify(next));
      }
      receipt = next;
    }
    if (receipt.stage !== 'adopted' || controller.signal.aborted) return;
    const live = await playerApi.live(receipt.liveId, controller.signal);
    controller.signal.throwIfAborted();
    const previewTarget = live.previewTarget;
    if (previewTarget === null || previewTarget.content.kind === 'quick' || previewTarget.content.kind !== receipt.adoptedContent.kind ||
        previewTarget.content.revision !== receipt.adoptedContent.revision)
      throw new Error('Player 当前确认内容与本次采用回执不一致');
    const content = previewTarget.content;
    if (content.kind === 'timeline') {
      session.selectRun(null);
      await playerService.refresh();
      return;
    }
    if (previewTarget.channels === null || content.source.kind === 'device') {
      const reason = previewTarget.channels === null ? 'Player 未声明录制通道' : '设备输入没有固定修订';
      setDocument({ lastSave: { ...savedOutcome(save, receipt), message: `已保存、编译并采用；${reason}，未提交封存作业` } }, target);
      session.selectRun(null);
      await playerService.refresh();
      return;
    }
    const request = await session.prepareRun({ kind: 'adopted',
      target: { ...previewTarget, channels: previewTarget.channels, content: { ...content, source: content.source } }, viewport,
    }, controller.signal);
    controller.signal.throwIfAborted();
    const job = await playerApi.startJob(request);
    if (!ownsReceipt()) return;
    bindSaveRun(target, job, controller);
    if (!controller.signal.aborted) await Promise.all([playerService.refresh(), session.refresh()]);
  } catch (error) {
    if (isAbort(error) || !ownsReceipt()) return;
    const outcome = savedOutcome(save, receipt);
    setDocument({ lastSave: saveSceneOutcome({
      ...outcome, ok: false,
      message: `${outcome.message}；${receipt.stage === 'adopted' ? '采用后封存' : '预览状态读取'}失败：${error instanceof Error ? error.message : String(error)}`,
    }, scene) }, target);
    consoleActions.error('预览', error);
  }
}

// Timeline 文档中的轨道、片段与标记，时间由 FP 原始值换算；片段与标记的图为 m_AssetTree／m_Graph。
export function documentTimelines(files: AuthoringDocument['files']): AuthorTimeline[] {
  return Object.keys(files).filter(isTimelineFile).map(path => {
    const document = savedAuthoringFile(files, path) as JsonObject;
    return timelineOf(document.m_AuthoringId as string, document);
  });
}

export interface AuthorInputScheme {
  path: string;
  planId: string;
  schemeIndex: number;
  name: string;
  documentId: string;
  // 方案归属：技能／图文档的执行身份；Timeline 与场景方案为空。
  owner: string;
  scene: string;
  actorId: string;
  rangeEndSeconds: number;
}

export function useInputSchemes(): AuthorInputScheme[] {
  const { files, edited, removed } = useAuthoring(useShallow(state => {
    const document = authoringDocument(state);
    return { files: document.files, edited: document.edited, removed: document.removed };
  }));
  return useMemo(() => [...new Set([...Object.keys(files), ...Object.keys(edited)])]
    .filter(path => path.startsWith('inputs/') && path.endsWith('.json') && !removed.includes(path))
    .flatMap(path => {
      const plan = (edited[path] ?? savedAuthoringFile(files, path)) as JsonObject;
      return (plan.Schemes as JsonObject[]).map((scheme, schemeIndex) => ({
        path, planId: path.slice('inputs/'.length, -'.json'.length), schemeIndex, name: scheme.Name as string,
        documentId: scheme.InputTimeline as string, owner: plan.Owner as string, scene: plan.Scene as string, actorId: plan.Actor as string,
        rangeEndSeconds: numberOf(scheme.RangeEnd),
      }));
    }), [files, edited, removed]);
}

// 加按键所需的场景与角色：方案未绑定角色时按快预览实际执行的场景预览角色。
function usePreviewInputActor(schemeScene: string, schemeActor: string) {
  const actorId = useAuthoring(state => authoringDocument(state).inputActorId);
  const { catalog, scene, reading, failure, previewActor } = useWorkbench(useShallow(state => ({
    catalog: state.inputCatalog, scene: selectedScene(state),
    reading: state.inputCatalogReading, failure: state.inputCatalogFailure,
    previewActor: state.quickPreview.description.kind === 'ready' ? state.quickPreview.description.reply.data?.actorId ?? null : null,
  })));
  if (!scene) return { kind: 'unavailable', reason: '先从顶栏选择场景' } as const;
  if (!catalog || scene.revision !== catalog.revision)
    return { kind: 'unavailable', reason: failure !== null ? '输入声明读取失败，见控制台；可在场景检查器重新读取'
      : reading ? '正在读取场景的输入声明' : '场景的输入声明尚未读取' } as const;
  if (schemeScene && schemeScene !== scene.path)
    return { kind: 'unavailable', reason: '所选场景与输入方案的 Scene 不一致' } as const;
  // 快预览没读出角色（例如入口还生成不了预览）时，场景只有一个角色就是它；加按键不依赖预览先成功。
  const sole = catalog.players.length === 1 ? catalog.players[0].actorId : null;
  const actor = catalog.players.find(player => player.actorId === (schemeActor || actorId || previewActor || sole));
  if (!actor) return { kind: 'unavailable', reason: previewActor === null && sole === null ? '场景有多个角色，先让快预览读到预览角色' : '场景里没有这个输入方案的角色' } as const;
  return { kind: 'ready', scene, actor, tickRate: catalog.tickRate } as const;
}

export function useInputContext(documentId: string | null) {
  const scheme = useInputSchemes().find(item => item.documentId === documentId);
  const actor = usePreviewInputActor(scheme?.scene ?? '', scheme?.actorId ?? '');
  if (!scheme) return { kind: 'unavailable', reason: '当前不是输入 Timeline' } as const;
  return actor.kind === 'ready' ? { ...actor, scheme } : actor;
}

export function timelineOf(documentId: string, document: JsonObject): AuthorTimeline {
  return {
    documentId, contentIdentity: null, contentRevision: null, displayName: document.m_Name as string,
    tracks: (document.m_Tracks as JsonObject[]).map(track => ({
      id: track.m_AuthoringId as string, contract: track.ContractKind as string, displayName: track.Name as string,
      muted: track.m_PersistentMuted === true,
      clips: (track.m_Clips as JsonObject[]).map(clip => ({
        id: clip.m_AuthoringId as string, contract: clip.ContractKind as string, displayName: null,
        startSeconds: fpSeconds(numberOf(clip.m_StartTimeFPRawValue)), endSeconds: fpSeconds(numberOf(clip.m_EndTimeFPRawValue)),
        graphId: (clip.m_AssetTree as string | undefined) ?? null,
        easeInSeconds: fpSeconds(numberOf(clip.m_SelfEaseInTimeFPRawValue ?? 0)), easeOutSeconds: fpSeconds(numberOf(clip.m_SelfEaseOutTimeFPRawValue ?? 0)),
      })),
      markers: ((track.m_Markers as JsonObject[] | undefined) ?? []).map(marker => ({
        id: marker.m_AuthoringId as string, seconds: fpSeconds(numberOf(marker.m_TimeFPRawValue)), graphId: marker.m_Graph as string,
      })),
    })),
  };
}

// 结构始终来自当前文档 JSON；Player 档案只提供运行叠加。
function publishDocument() {
  const state = get();
  const closed = state.target === null || documentDeleted(state);
  useWorkbench.setState({
    graphs: closed ? null : state.documentGraphs, graphAvailability: [],
    timelines: closed ? [] : documentTimelines(state.files),
  });
  reconcileSelection();
}

function publishClosedDocument() {
  loadController?.abort();
  useWorkbench.setState({ graphRequest: null, timelineRequest: null });
  selectionActions.select(null);
  publishDocument();
}

useWorkbench.subscribe((state, previous) => {
  if (state.liveId !== previous.liveId) previewEffects?.abort();
  if (state.generation !== previous.generation) publishDocument();
  if ((state.sources !== previous.sources || state.contentSelection !== previous.contentSelection) &&
    !sameSaveScene(selectedScene(state), selectedScene(previous))) {
    previewEffects?.abort();
    scheduleDocumentReload(get().target);
  }
  if (state.archiveJobs === previous.archiveJobs || previewEffects === null || previewEffects.signal.aborted) return;
  const jobId = get().saveRunId;
  if (jobId === null || state.runId === jobId) return;
  const completed = (job: PlayerJobReceipt) => job.jobId === jobId && job.stage === 'completed';
  if (state.archiveJobs.some(completed) && !previous.archiveJobs.some(completed)) session.selectRun(jobId, 'first-image');
});

let pendingListing: { documents: AuthoringState['documents']; promise: Promise<void> } | null = null;

async function readDocuments(documents: AuthoringState['documents']) {
  try {
    const [directory, types] = await Promise.all([workspaceDocumentsApi.list(), workspaceDocumentsApi.types()]);
    if (pendingListing?.documents !== documents) return;
    set({ directory, documentTypes: types.types, workspaceFeatures: types.features, available: true, unavailableReason: null });
  } catch (error) {
    if (pendingListing?.documents !== documents) return;
    const reason = error instanceof ApiError && error.status === 404
      ? '宿主尚未挂载作者文档接口' : error instanceof Error ? error.message : String(error);
    set({ directory: [], available: false, unavailableReason: reason });
  }
}

function captureEditingView() {
  const { target, documents } = useAuthoring.getState();
  const capturedOwners = Object.entries(documents)
    .map(([key, document]) => ({ key, revision: document.revision, version: document.version }));
  const editingView = authoringActions.editingView();
  const isCurrentRequest = () => {
    const current = useAuthoring.getState();
    return current.target === target && Object.keys(current.documents).length === capturedOwners.length &&
      capturedOwners.every(owner => {
        const document = current.documents[owner.key];
        return document !== undefined && document.revision === owner.revision && document.version === owner.version;
      }) &&
      JSON.stringify(editingView.scene) === JSON.stringify(selectedScene(useWorkbench.getState()));
  };
  return { editingView, isCurrentRequest };
}

async function readDocument(target: AuthoringTarget, signal: AbortSignal) {
  const { editingView, isCurrentRequest } = captureEditingView();
  try {
    const document = await authoringApi.document(target, editingView, signal);
    signal.throwIfAborted();
    if (!isCurrentRequest()) return;
    const documents = { ...useAuthoring.getState().documents };
    for (const { document: owner, sourceFiles, projectedFiles } of document.sources) {
      const key = owner.documentPath;
      const current = documents[key];
      if (sourceFiles === null && current?.revision !== owner.revision)
        throw new Error(`作者图投影引用了未读取的原文修订：${key} · ${owner.revision}`);
      const original = sourceFiles ?? current.sourceFiles;
      const files = { ...original, ...projectedFiles };
      if (current === undefined) {
        documents[key] = { ...newDocument(), kind: owner.kind, rootFile: owner.rootFile,
          identity: owner.identity, sourceIdentity: owner.sourceIdentity, contentDomain: owner.contentDomain,
          authoringType: owner.authoringType ?? null, name: owner.name, roles: owner.roles,
          revision: owner.revision, execution: editingView.execution, sourceFiles: original, files };
      } else {
        const edited = { ...current.edited };
        for (const path of Object.keys(edited)) {
          const content = files[path];
          if (content !== undefined && !isTimelineFile(path)) edited[path] = parseSkillJson(content);
        }
        for (const path of [...Object.keys(edited), ...current.removed]) {
          if (current.files[path] === undefined) delete files[path];
          else files[path] = current.files[path];
        }
        documents[key] = { ...current, files, edited, roles: owner.roles,
          sourceIdentity: owner.sourceIdentity, contentDomain: owner.contentDomain,
          authoringType: owner.authoringType ?? null };
      }
    }
    const key = authoringTargetKey(target);
    documents[key] = { ...documents[key], documentGraphs: document.graphs, documentRelations: document.relations,
      dependencyReads: document.dependencyReads, documentElements: document.elements,
      sourceRevision: document.sourceRevision, documentRevision: document.inputRevision,
      documentError: null, tickRate: document.tickRate, programId: document.programId };
    set({ documents });
  } catch (error) {
    if (isAbort(error)) throw error;
    if (!isCurrentRequest()) return;
    const reason = error instanceof ApiError ? error.reason : String(error);
    setDocument({ sourceRevision: null, documentError: reason }, target);
    consoleActions.error('作者', error);
  }
}

function reconcileSelection() {
  const { selection, graphs, timelines } = useWorkbench.getState();
  if (!selection || selection.kind === 'actor' || selection.kind === 'resource' || selection.kind === 'catalog' || selection.kind === 'content' || selection.kind === 'scene' || selection.id.startsWith('input/') || selection.id.startsWith('curve/')) return;
  const { edited, removed, addedPorts } = get();
  const { kind, id } = selection;
  let exists: boolean;
  if (kind === 'node' || kind === 'edge') {
    const found = findEditedGraph(graphs, id, edited, addedPorts);
    exists = found !== null && !removed.includes(graphPath(found.graph.id)) && (kind === 'node'
      ? found.graph.nodes.some(node => node.id === found.id && node.invocationPath === found.path)
      : found.graph.edges.some(edge => edge.id === found.id && edge.invocationPath === found.path));
  } else {
    const current = applyTimelineEdits(timelines, edited, removed);
    exists = kind === 'track' ? findTimelineTrack(current, id) !== null
      : (findTimelineClipInViews(current, id) ?? findTimelineMarker(current, id)) !== null;
  }
  if (!exists) selectionActions.select(null);
}

// 保存或外部修改后重新展开图（端口、新节点与连线以宿主读取为准）。
async function reloadDocument(target: AuthoringTarget, signal: AbortSignal) {
  await readDocument(target, signal);
  if (isActiveTarget(target)) publishDocument();
}

let documentTimer: ReturnType<typeof setTimeout> | null = null;
let documentController: AbortController | null = null;
function cancelDocumentReload() {
  if (documentTimer !== null) clearTimeout(documentTimer);
  documentTimer = null;
  documentController?.abort();
}

function reloadEditedDocument(target: AuthoringTarget) {
  const controller = documentController = new AbortController();
  return reloadDocument(target, controller.signal);
}

function scheduleDocumentReload(target: AuthoringTarget | null) {
  if (target === null) return;
  cancelDocumentReload();
  const document = authoringDocument(useAuthoring.getState(), target);
  if (documentDeleted(document) || document.externalChange === 'deleted') {
    publishDocument();
    return;
  }
  setDocument({ sourceRevision: null }, target);
  documentTimer = setTimeout(() => {
    documentTimer = null;
    void reloadEditedDocument(target).catch(error => { if (!isAbort(error)) consoleActions.error('作者', error); });
  }, 150);
}
useAuthoring.subscribe((state, previous) => {
  if (state.target !== previous.target) {
    cancelDocumentReload();
    return;
  }
  const target = state.target;
  if (target === null || !Object.entries(previous.documents).some(([key, document]) =>
    document.version !== state.documents[key]?.version)) return;
  scheduleDocumentReload(target);
});

useWorkbench.subscribe((state, previous) => {
  if (state.selection !== null && state.selection !== previous.selection && useAuthoring.getState().resourceTarget !== null)
    useAuthoring.setState({ resourceTarget: null });
});

export const authoringActions = {
  async resolveGraph(target: AuthoringTarget, id: string) {
    if (!isActiveTarget(target)) throw new DOMException('作者文档打开已取消', 'AbortError');
    const { documentGraphs } = authoringDocument(useAuthoring.getState(), target);
    const graph = documentGraphs?.find(item => item.id === id);
    if (graph !== undefined || currentDocument(graphPath(id)) === null) return graph;
    cancelDocumentReload();
    await reloadEditedDocument(target);
    return authoringDocument(useAuthoring.getState(), target).documentGraphs?.find(item => item.id === id);
  },

  async createDocument(request: DocumentCreationRequest, roles: StorageRoles) {
    const draft = await authoringApi.createDocumentDraft(request);
    const target = authoringOwner(draft.documentPath);
    const key = authoringTargetKey(target);
    const state = useAuthoring.getState();
    if (state.directory?.some(document => document.documentPath === key) || state.documents[key] !== undefined)
      throw new Error(`文档目录 ${target.documentPath} 已存在或已经打开，请使用其他名称`);
    const identityOwner = Object.entries(state.documents).find(([, document]) => document.revision === null &&
      document.identity === draft.identity);
    if (identityOwner !== undefined)
      throw new Error(`文档身份 ${draft.identity} 已用于未保存草稿 ${identityOwner[0]}，请继续编辑该草稿或使用其他身份`);
    const edited = Object.fromEntries(draft.files.map(file => [file.path, parseSkillJson(file.content)]));
    set({ documents: { ...useAuthoring.getState().documents, ...variablesDrafts(draft.variables === null ? [] : [draft.variables]),
      [key]: { ...newDocument(), kind: target.kind, rootFile: draft.rootFile, identity: draft.identity,
      name: draft.name, roles, draftPreviewEntry: draft.previewEntry, edited, version: 1,
      sourceFiles: Object.fromEntries(draft.files.map(file => [file.path, file.content])) } } });
    await authoringActions.open(target);
    selectionActions.select(null);
    return target;
  },

  async createScenario(name: string, request: ScenarioDraftRequest) {
    const target = authoringTarget('scenario', name);
    const draft = await authoringApi.scenarioDraft(name, request);
    await workspaceDocumentsApi.save({ writes: [{ kind: 'scenario', documentPath: target.documentPath, expectedRevision: '',
      files: Object.fromEntries(draft.files.map(file => [file.path, file.content])) },
      ...Object.entries(variablesDrafts(draft.variables)).map(([path, document]) => documentWrite(path, document))], reads: [] });
    await authoringActions.open(target);
    setDocument({ inputActorId: request.actorId }, target);
    await Promise.all([authoringActions.listDocuments(), session.loadInputs()]);
  },

  // 多处同时要目录（启动时 Project 与顶栏）且编辑状态未变时共用同一次读取。
  listDocuments(): Promise<void> {
    const { documents } = useAuthoring.getState();
    if (pendingListing?.documents === documents) return pendingListing.promise;
    const listing = { documents, promise: readDocuments(documents).finally(() => { if (pendingListing === listing) pendingListing = null; }) };
    pendingListing = listing;
    return listing.promise;
  },

  // 直接打开文档文件夹：读原文件与图展开，不需要运行；进入作者模式。
  async open(target: AuthoringTarget): Promise<DocumentOpenResult> {
    const current = get().target;
    if (current && authoringTargetKey(current) === authoringTargetKey(target)) {
      if (authoringDocument(useAuthoring.getState(), current).documentGraphs !== null) {
        set({ author: true, resourceTarget: null });
        return 'opened';
      }
      target = current;
    }
    loadController?.abort();
    if (current !== null && authoringDocument(useAuthoring.getState()).loading)
      setDocument({ loading: false }, current);
    const controller = loadController = new AbortController();
    useWorkbench.setState({ graphRequest: null, timelineRequest: null });
    const state = useAuthoring.getState();
    const key = authoringTargetKey(target);
    const opened = state.documents[key];
    set({ target, author: true, resourceTarget: null, documents: opened ? state.documents
      : { ...state.documents, [key]: { ...newDocument(), kind: target.kind, loading: true } } });
    publishDocument();
    if (opened?.externalChange === 'deleted' && opened.documentGraphs !== null) return 'opened';
    if (!opened || opened.documentGraphs === null) setDocument({ loading: true }, target);
    try {
      if (opened?.revision != null) {
        const change = await workspaceDocumentsApi.reopen(key, opened.revision, controller.signal);
        controller.signal.throwIfAborted();
        authoringActions.acceptExternalChanges([change], state.documents);
      } else if (!opened || !isDocumentDirty(opened)) {
        const snapshot = await workspaceDocumentsApi.open(target.documentPath, controller.signal);
        controller.signal.throwIfAborted();
        setDocument({ kind: snapshot.kind, rootFile: snapshot.rootFile, identity: snapshot.identity,
          sourceIdentity: snapshot.sourceIdentity, contentDomain: snapshot.contentDomain, authoringType: snapshot.authoringType ?? null,
          name: snapshot.name, roles: snapshot.roles, revision: snapshot.revision, sourceFiles: snapshot.files,
          ...(usesGraphModels(snapshot) ? {} : { files: snapshot.files }),
        }, target);
      }
      cancelDocumentReload();
      await reloadDocument(target, controller.signal);
      controller.signal.throwIfAborted();
      setDocument({ loading: false }, target);
      return 'opened';
    } catch (error) {
      if (isAbort(error)) return 'cancelled';
      setDocument({ loading: false }, target);
      consoleActions.error('作者', error);
      return 'failed';
    }
  },

  async openInput(target: AuthoringTarget, path: string, schemeIndex: number, actorId: string) {
    if (await authoringActions.open(target) !== 'opened') return;
    const current = get().target;
    if (current === null || authoringTargetKey(current) !== authoringTargetKey(target)) return;
    const plan = currentDocument(path) as JsonObject;
    const scheme = (plan.Schemes as JsonObject[])[schemeIndex];
    setDocument({ inputActorId: actorId });
    selectionActions.select(null);
    selectionActions.showTimeline(scheme.InputTimeline as string, null, null);
  },

  edit(path: string, mutate: (document: JsonValue) => void) {
    const source = currentDocument(path);
    if (source === null) {
      consoleActions.log('error', '作者', `${get().target?.documentPath ?? '—'} 中没有文件 ${path}`);
      return;
    }
    const document = cloneJson(source);
    try {
      mutate(document);
    } catch (error) {
      consoleActions.error('作者', error);
      return;
    }
    const state = get();
    commitEdit(state, { edited: { ...state.edited, [path]: document } });
  },

  setFile(path: string, document: JsonValue, createdDocuments: Record<string, AuthoringDocument> = {}) {
    const state = get();
    commitEdit(state, {
      edited: { ...state.edited, [path]: document },
      removed: state.removed.filter(item => item !== path),
    }, { ...state.documents, ...createdDocuments }, Object.keys(createdDocuments));
  },

  // 删除文件：网页新建的直接丢弃，原有的保存时删除。图的变量文档随图删除：草稿丢弃，已保存的随本次保存删除整个文档。
  remove(paths: string[]) {
    if (!paths.length) return;
    const before = get();
    const removesDocument = before.rootFile !== null && paths.includes(before.rootFile);
    const graphFiles = removesDocument ? livePaths() : paths;
    const graphIds = new Set<string | null>(graphFiles.flatMap(path => /^graphs\/(.+)\.json$/.exec(path)?.slice(1) ?? []));
    if (removesDocument && before.target?.kind === 'graph')
      graphIds.add((currentDocument(before.rootFile!) as JsonObject).VariableOwnerId as string | null);
    const drafts = Object.entries(before.documents).filter(([, document]) => document.kind === 'variables' &&
      document.revision === null && graphIds.has(document.identity)).map(([key]) => key);
    const saved = (before.directory ?? []).filter(info => info.kind === 'variables' && graphIds.has(info.identity));
    const edited = { ...before.edited };
    for (const path of paths) delete edited[path];
    const documents = { ...before.documents };
    for (const path of drafts) delete documents[path];
    for (const info of saved) {
      const loaded = documents[info.documentPath];
      documents[info.documentPath] = { ...(loaded ?? { ...newDocument(), kind: 'variables', rootFile: authoringRootFiles.variables,
        identity: info.identity, revision: info.revision }), edited: {}, removed: [authoringRootFiles.variables], version: (loaded?.version ?? 0) + 1 };
    }
    const removed = [...new Set([...before.removed, ...paths.filter(path => before.files[path] !== undefined)])];
    commitEdit(before, { edited, removed }, documents, [...drafts, ...saved.map(info => info.documentPath)]);
  },

  acceptSkillDeletion(receipt: Extract<DocumentDeleteResult, { deleted: true }>) {
    const state = get();
    const target = authoringOwner(receipt.skill);
    const removed = new Set(receipt.removedDocuments);
    const documents = { ...state.documents };
    for (const documentPath of removed) delete documents[documentPath];
    const closing = isActiveTarget(target);
    if (closing) loadController?.abort();
    const directory = state.directory === null ? null : state.directory.filter(document => !removed.has(document.documentPath));
    set({ documents, directory, carrierRevision: receipt.authoringRevision, ...(closing ? { target: null } : {}) });
    if (closing) {
      useWorkbench.setState({ graphRequest: null, timelineRequest: null });
      publishDocument();
      // 删掉正在编辑的文档后落到同类的下一份文档，快预览与各面板随之跟过去，不停在已删除的内容上。
      const next = directory?.find(document => document.kind === target.kind) ?? directory?.[0];
      if (next !== undefined) void authoringActions.open(authoringOwner(next.documentPath));
    }
  },

  async commitReferenceReplacement(plan: ReferenceReplacementPrepared, onSaved: (result: ReferenceReplacementCompleted) => void) {
    const state = useAuthoring.getState();
    const conflicts = referenceReplacementConflicts(plan, state);
    if (conflicts.length !== 0)
      throw new Error(`先处理本次引用替换涉及的网页文档：${conflicts.map(item => `${item.owner}${item.path === null ? '' : `/${item.path}`}（${item.reason}）`).join('；')}`);
    const owner = state.target;
    if (owner !== null) {
      if (authoringDocument(state, owner).saving) throw new Error('作者文档正在保存，请等待当前保存完成。');
      beginDocumentSave(owner);
    }
    try {
      const result = await authoringApi.commitReferenceReplacement(plan);
      onSaved(result);
      return { result, refresh: await refreshReferenceReplacement(result, owner?.documentPath) };
    } finally {
      if (owner !== null) setDocument({ saving: false }, owner);
    }
  },

  refreshReferenceReplacement,

  editMacroInterface(documentPath: string, draft: MacroInterfaceParameters | null) {
    setDocument({ macroInterfaceDraft: draft, lastSave: null }, authoringOwner(documentPath));
  },

  revert() {
    const state = get();
    const close = state.target !== null && state.revision === null && isDocumentDirty(state);
    const documents = Object.fromEntries(Object.entries(state.documents).filter(([, document]) =>
      document.revision !== null || !isDocumentDirty(document)).map(([key, document]) => [key, {
      ...document, edited: {}, removed: [], macroInterfaceDraft: null, version: document.version + 1,
      addedPorts: {}, undo: [], redo: [], variables: null,
    }]));
    set({ documents, ...(close ? { target: null } : {}) });
    if (close) publishClosedDocument();
    else reconcileSelection();
  },

  undo() { void step('undo', 'redo'); },
  redo() { void step('redo', 'undo'); },

  activateScope(query: ScopeQuery) { set({ resourceTarget: { kind: 'scope', query } }); },
  releaseScope(query: ScopeQuery) {
    const current = get().resourceTarget;
    if (current?.kind === 'scope' && scopeQueryKey(current.query) === scopeQueryKey(query)) set({ resourceTarget: null });
  },
  async openScope(query: ScopeQuery, signal?: AbortSignal, reload = false) {
    set({ resourceTarget: { kind: 'scope', query } });
    if (scopeDocument(useAuthoring.getState(), query) !== undefined && !reload) return;
    const source = await resourceRegistrationApi.readScope(query, signal);
    signal?.throwIfAborted();
    updateScope(query, { source });
  },

  editingView(): AuthoringEditingView {
    const state = get();
    return editingViewFor(state, pendingDrafts(state.documents));
  },

  async save(operation: 'save' | 'compile' | 'apply' | 'inputs' = 'save', inputSource?: RunSource,
             parameters?: Readonly<Record<string, unknown>>): Promise<boolean | undefined> {
    const active = get().target;
    const variableResults = await Promise.allSettled(variableRequests.values());
    const current = get();
    const { documents } = current;
    if (current.target !== active || Object.values(documents).some(document => document.saving)) return;
    const macroInterface = operation === 'save' ? pendingMacroInterface(current) : null;
    const owner = macroInterface?.documentPath ?? (active === null && operation === 'save'
      ? Object.keys(documents).find(path => isDocumentDirty(documents[path])) : undefined);
    const target = owner === undefined || owner === active?.documentPath ? active : authoringOwner(owner);
    if (target === null || (operation !== 'save' && (current.resourceTarget !== null || documentDeleted(documents[target.documentPath])))) return;
    const variableFailure = variableResults.find(result => result.status === 'rejected');
    if (variableFailure?.status === 'rejected') {
      const error: unknown = variableFailure.reason;
      setDocument({ lastSave: { ok: false, saved: false, compilationState: null, preview: null, errors: [],
        message: `变量修改未完成，作者内容尚未保存：${error instanceof Error ? error.message : String(error)}` } }, target);
      consoleActions.error('变量保存', error);
      return;
    }
    const drafts = pendingDrafts(documents);
    const editingView = editingViewFor(current, drafts);
    const submittedFiles = new Map(drafts.map(({ write, files }) => [write.documentPath, files]));
    const apply = operation === 'apply';
    previewEffects?.abort();
    const controller = previewEffects = new AbortController();
    const viewport = useWorkbench.getState().playerViewport;
    const scene = editingView.scene;
    beginDocumentSave(target, { inputRevision: { kind: 'catalog' }, saveRunId: null });
    const rejectSave = (lastSave: SaveOutcome, conflicts: readonly WorkspaceDocumentRevisionConflict[] = []) => {
      const latest = useAuthoring.getState().documents;
      set({ documents: { ...latest, [target.documentPath]: { ...latest[target.documentPath], saving: false, lastSave } } });
      if (conflicts.length !== 0) authoringActions.acceptExternalChanges(
        conflicts.map(({ documentPath, actualRevision }) => ({ documentPath, revision: actualRevision, document: undefined })), documents);
    };
    const accept = (receipts: WorkspaceDocumentSnapshot[], content: DocumentSaveResult['content'], lastSave: SaveOutcome) => {
      const received = new Map(receipts.map(document => [document.documentPath, document]));
      const missing = editingView.writes.find(write => !write.deleted && !received.has(write.documentPath));
      if (missing !== undefined) throw new Error(`保存回执没有返回文档 ${missing.documentPath}。`);
      const currentScene = sameSaveScene(scene, selectedScene(useWorkbench.getState()));
      const previousDocuments = useAuthoring.getState().documents;
      const nextDocuments = { ...previousDocuments };
      const saved = new Map(receipts.flatMap(receipt => {
        const path = receipt.documentPath;
        const before = documents[path];
        if (before === undefined || previousDocuments[path] === undefined) return [];
        const submitted = submittedFiles.get(path) ?? before.files;
        const projected = path === target.documentPath && content !== null ? content.files : submitted;
        const files = macroInterface === null && usesGraphModels(receipt) ? savedTimelineFiles(projected, receipt.files) : receipt.files;
        return [[path, { receipt, files, submitted }] as const];
      }));
      for (const [path, current] of Object.entries(previousDocuments)) {
        const before = documents[path];
        if (before === undefined) {
          const receipt = received.get(path);
          if (receipt !== undefined && current.revision !== receipt.revision)
            nextDocuments[path] = { ...current, externalChange: 'modified' };
          continue;
        }
        const change = saved.get(path);
        if (change === undefined && current.undo.length === 0 && current.redo.length === 0) continue;
        const submittedHistory = new Set([...before.undo, ...before.redo]);
        const history = (items: Snapshot[]) => items.filter(item => !submittedHistory.has(item)).map(item => {
          const owner = item.owner.documentPath;
          const updated = saved.get(owner);
          return updated === undefined ? item : { ...item, ...rebaseSavedEdits(previousDocuments[owner].files,
            updated.submitted, updated.files, item, previousDocuments[owner].rootFile) };
        });
        const undo = history(current.undo);
        const redo = history(current.redo);
        if (change === undefined) {
          nextDocuments[path] = { ...current, undo, redo };
          continue;
        }
        const { receipt, files, submitted } = change;
        nextDocuments[path] = {
          ...current, kind: receipt.kind, rootFile: receipt.rootFile, identity: receipt.identity, authoringType: receipt.authoringType ?? null, revision: receipt.revision,
          sourceIdentity: receipt.sourceIdentity, contentDomain: receipt.contentDomain, roles: receipt.roles, name: receipt.name,
          draftPreviewEntry: undefined, sourceRevision: null, documentRevision: null, files, sourceFiles: receipt.files, variables: null,
          ...rebaseSavedEdits(current.files, submitted, files, current, current.rootFile), externalChange: null,
          macroInterfaceDraft: path === macroInterface?.documentPath && current.macroInterfaceDraft === before.macroInterfaceDraft
            ? null : current.macroInterfaceDraft,
          undo, redo, version: current.version + 1, lastSave: null, saveRunId: null,
        };
      }
      // 已删除的文档没有回执；保存后仍处于删除状态的从网页移除。
      const deleted = editingView.writes.filter(write => write.deleted && nextDocuments[write.documentPath] !== undefined &&
        documentDeleted(nextDocuments[write.documentPath])).map(write => write.documentPath);
      for (const path of deleted) delete nextDocuments[path];
      const selected = nextDocuments[target.documentPath];
      if (selected !== undefined) nextDocuments[target.documentPath] = { ...selected, saving: false,
        lastSave: saveSceneOutcome(lastSave, scene, currentScene) };
      const state = useAuthoring.getState();
      const closed = state.target !== null && deleted.includes(state.target.documentPath);
      const directory = state.directory?.filter(document => !deleted.includes(document.documentPath))
        .map(document => received.get(document.documentPath) ?? document) ?? null;
      set({ documents: nextDocuments, directory, ...(closed ? { target: null } : {}) });
      if (closed) publishClosedDocument();
      else if (state.target !== null && received.has(state.target.documentPath)) publishDocument();
      if (deleted.length !== 0 || receipts.some(document => documents[document.documentPath]?.revision === null))
        void authoringActions.listDocuments();
      if (!isActiveTarget(target) || !currentScene) controller.abort();
      return !controller.signal.aborted;
    };
    try {
      if (operation === 'save') {
        const result = await workspaceDocumentsApi.save(editingView, macroInterface);
        const projectTools = current.workspaceFeatures?.projectTools === true;
        const message = macroInterface !== null ? '共享子图接口已保存。'
          : projectTools ? '作者内容已保存；未请求编译与发布，运行未应用。' : '作者内容已保存。';
        accept(result.documents, null,
          { saved: true, compilationState: 'not-requested', runtimeState: projectTools ? 'pending' : 'unavailable', preview: null, ok: true, message, errors: [] });
        consoleActions.log('info', '作者', `${target.documentPath}：${message}`, documentSaveLog(result));
        if (macroInterface !== null && pendingMacroInterface(useAuthoring.getState()) !== null) return authoringActions.save();
        return true;
      }
      const documentKind = documents[target.documentPath].kind;
      const recording = apply && documentKind !== 'timeline' ? session.captureRecording() : null;
      const selection = apply ? await selectedPreview(inputSource, parameters, documentKind === 'timeline' ? { scene } : undefined) : null;
      const job = recording?.kind === 'selected' ? recording.job : undefined;
      const reply = await authoringApi.save(target, {
        editingView,
        preview: selection?.kind === 'selected' ? selection.target : null,
        job,
        ...(operation === 'inputs' ? { inputsOnly: true } : {}),
      });
      if (reply.kind === 'unchanged' || reply.kind === 'not-input-only') {
        setDocument({ saving: false }, target);
        if (reply.kind === 'not-input-only') consoleActions.log('info', '作者', `输入未自动保存。${reply.error}`);
        return;
      }
      if (reply.kind === 'conflict') {
        const { result: conflict } = reply;
        const outcome = { ok: false, message: conflict.message, errors: [], preview: null } satisfies SaveOutcomeMessage & { preview: null };
        if (conflict.saved) accept(conflict.documents, conflict.content,
          { ...outcome, saved: true, compilationState: 'not-started' });
        else rejectSave({ ...outcome, saved: false, compilationState: null }, conflict.documentConflicts);
        consoleActions.log('error', '作者', conflict.message, documentSaveLog(conflict));
        return;
      }
      if (reply.kind === 'rejected') {
        const { result: rejection } = reply;
        const errors = 'detail' in rejection ? rejection.detail.errors : [];
        const outcome = { ok: false, errors, preview: null } as const;
        let lastSave: SaveOutcome;
        switch (rejection.compilationState) {
          case 'not-required': {
            const message = `已保存，输入方案严格读取拒绝。${rejection.detail.message}`;
            lastSave = { ...outcome, saved: true, compilationState: 'not-required', previewError: null, jobError: null, message };
            setDocument({ inputRevision: { kind: 'rejected', reason: message } }, target);
            break;
          }
          case 'not-started':
            lastSave = { ...outcome, saved: rejection.saved, compilationState: 'not-started',
              message: `${rejection.saved ? '已保存' : '尚未保存'}，文档内容严格读取拒绝。${rejection.detail.message}` };
            break;
          case 'failed': {
            const message = rejection.stage === 'compilation-failed' ? `已保存，编译失败（结束代码 ${rejection.exitCode}）`
              : 'detail' in rejection ? `已保存，编译未通过。${rejection.detail.message}` : '已保存，编译诊断未通过';
            lastSave = { ...outcome, saved: true, compilationState: 'failed', message };
            break;
          }
          case 'succeeded':
            lastSave = rejection.stage === 'runtime-unavailable'
              ? { ...outcome, saved: true, compilationState: 'succeeded', compilation: rejection.compilation, runtimeState: 'unavailable',
                message: `已保存且编译成功，运行不可用。${rejection.error}` }
              : { ...outcome, saved: true, compilationState: 'succeeded', compilation: rejection.compilation, publicationState: 'failed',
                message: `已保存且编译成功，Unity 资产发布失败。${rejection.error}` };
            break;
        }
        if (rejection.saved) accept(rejection.documents, rejection.content, lastSave);
        else setDocument({ saving: false, lastSave }, target);
        consoleActions.log('error', '作者', lastSave.message, documentSaveLog(rejection));
        return;
      }
      const { result } = reply;
      if (result.compilationState === 'not-required') {
        const preview = result.preview;
        const stage = preview?.stage;
        const jobBlocked = recording?.kind === 'unavailable' ? recording.reason : '宿主未返回作业';
        const detail = !apply ? null : result.job === null ? result.jobError === null ? `未提交封存作业：${jobBlocked}` : null
          : '旧观察层已过期';
        const message = `${inputSaveMessage(result)}（${result.inputs.length} 项）${detail === null ? '' : `；${detail}`}`;
        const currentSkill = accept(result.documents, result.content, { saved: true, compilationState: 'not-required', preview,
          previewError: result.previewError, jobError: result.jobError, ok: true, message, errors: [] });
        consoleActions.log(result.previewError !== null || result.jobError !== null || stage === 'rejected' || stage === 'not-applied'
          ? 'error' : 'info', '作者', message, documentSaveLog(result));
        setDocument({ inputRevision: { kind: 'saved', items: result.inputs } }, target);
        if (apply && preview !== null && (stage === 'sent' || stage === 'submitted') && selection?.kind === 'selected')
          void trackInputPreview({ target, scene, preview, liveId: selection.target.liveId, controller });
        if (apply && result.job !== null) bindSaveRun(target, result.job, controller);
        if (apply && currentSkill) {
          if (stage === 'applied') await playerService.refresh();
          await session.loadInputs();
          if (result.job !== null) await session.refresh();
        }
        return;
      }
      const outcome = savedOutcome(result, result.preview, selection?.kind === 'unavailable' ? selection.reason : null);
      const currentSkill = accept(result.documents, result.content, outcome);
      consoleActions.log(outcome.ok ? 'info' : 'error', '作者', `${target.documentPath}：${outcome.message}`,
        documentSaveLog({ ...outcome, documents: result.documents }));
      if (apply && result.preview !== null) {
        consoleActions.log(outcome.ok ? 'info' : 'error', '预览', outcome.message, JSON.stringify(result.preview));
        void trackPreview({ target, scene, save: result, receipt: result.preview, controller, viewport });
      }
    } catch (error) {
      const saveConflict = error instanceof ApiError && error.status === 409;
      const sourceRejected = operation === 'save' && error instanceof ApiError && [400, 409, 422].includes(error.status);
      rejectSave({
        ok: false, message: error instanceof Error ? error.message : String(error), errors: [],
        saved: saveConflict || sourceRejected ? false : null, compilationState: null, preview: null,
      }, error instanceof WorkspaceDocumentSaveConflict ? error.documentConflicts : []);
      consoleActions.error('作者', error);
    }
  },

  acceptExternalChanges(changes: readonly WorkspaceDocumentChange[], watched: Readonly<Record<string, AuthoringDocument>>) {
    const state = useAuthoring.getState();
    const { target, documents } = state;
    if (Object.values(documents).some(document => document.saving)) return;
    const dependencyRevisions = authoringDependencyRevisions(state);
    const adopted = new Set<string>();
    const deleted = new Set<string>();
    let next = documents;
    let reloadActive = false;
    let dependencyChanged = false;
    for (const { documentPath, revision, document: snapshot } of changes) {
      const dependencyRevision = dependencyRevisions.get(documentPath);
      dependencyChanged ||= dependencyRevision !== undefined && dependencyRevision !== revision;
      const current = documents[documentPath];
      if (current === undefined || watched[documentPath]?.revision !== current.revision) continue;
      let updated: AuthoringDocument | null = null;
      if (revision === (current.revision ?? '')) {
        if (current.externalChange === null) continue;
        updated = { ...current, externalChange: null };
      } else if (isDocumentDirty(current) || (snapshot === undefined && revision !== '')) {
        const externalChange = revision === '' ? 'deleted' : 'modified';
        if (current.externalChange === externalChange) continue;
        updated = { ...current, externalChange };
      } else if (snapshot === undefined) {
        adopted.add(documentPath);
        deleted.add(documentPath);
      } else {
        updated = { ...current, identity: snapshot.identity, authoringType: snapshot.authoringType ?? null, revision,
          sourceIdentity: snapshot.sourceIdentity, contentDomain: snapshot.contentDomain, roles: snapshot.roles, name: snapshot.name,
          version: current.version + 1, externalChange: null, sourceFiles: snapshot.files, sourceRevision: null, variables: null,
          files: usesGraphModels(snapshot) ? savedTimelineFiles(current.files, snapshot.files) : snapshot.files };
        adopted.add(documentPath);
        reloadActive ||= target?.documentPath === documentPath;
      }
      if (next === documents) next = { ...documents };
      if (updated === null) delete next[documentPath];
      else next[documentPath] = updated;
    }
    if (adopted.size !== 0) {
      const affectsAdopted = (entry: Snapshot) => adopted.has(entry.owner.documentPath) ||
        Object.keys(entry.relatedDocuments).some(path => adopted.has(path));
      for (const [path, document] of Object.entries(next)) {
        if (document.undo.some(affectsAdopted) || document.redo.some(affectsAdopted))
          next[path] = { ...document, undo: [], redo: [] };
      }
    }
    const closed = target !== null && deleted.has(target.documentPath);
    const directory = deleted.size === 0 ? state.directory : state.directory?.filter(item => !deleted.has(item.documentPath)) ?? null;
    if (next !== documents) set({ documents: next, directory, ...(closed ? { target: null } : {}) });
    if (dependencyChanged && adopted.size === 0) scheduleDocumentReload(target);
    if (closed) publishClosedDocument();
    else if (reloadActive) publishDocument();
  },

  // ── Timeline ──

  createTimeline(template: ElementTemplate, name: string): string {
    const id = crypto.randomUUID();
    authoringActions.setFile(timelinePath(id), sortedObject({ ...cloneJson(template.value), m_AuthoringId: id, m_Name: name }));
    return id;
  },

  // 改起止；给出 clipInSeconds 时一并写 ClipIn（照 Slate 裁剪可设 ClipIn 片段的起点）。
  setClipTime(documentId: string, clipId: string, startSeconds: number, endSeconds: number, clipInSeconds?: number) {
    authoringActions.edit(timelinePath(documentId), document => {
      const clip = findTimelineClip(document as JsonObject, clipId);
      if (!clip) throw new Error(`Timeline ${documentId} 中没有片段 ${clipId}`);
      clip.m_StartTimeFPRawValue = fpRaw(startSeconds);
      clip.m_EndTimeFPRawValue = fpRaw(endSeconds);
      if (clipInSeconds !== undefined) clip.m_ClipInTimeFPRawValue = fpRaw(clipInSeconds);
    });
  },

  // 检查器字段：片段对象内按键路径写值。
  setClipValues(documentId: string, clipId: string, changes: readonly JsonMutation[]) {
    authoringActions.edit(timelinePath(documentId), document => {
      const clip = findTimelineClip(document as JsonObject, clipId);
      if (!clip) throw new Error(`Timeline ${documentId} 中没有片段 ${clipId}`);
      for (const change of changes) setIn(clip, change.keys, change.value);
    });
  },

  setTrackValue(documentId: string, trackId: string, keys: JsonKey[], value: JsonValue) {
    authoringActions.edit(timelinePath(documentId), document => {
      const track = tracksOf(document).find(item => item.m_AuthoringId === trackId);
      if (!track) throw new Error(`Timeline ${documentId} 中没有轨道 ${trackId}`);
      setIn(track, keys, value);
    });
  },

  // 轨道、片段与标记取原 C# 默认值，身份新建；删除时专属的片段图、标记图不再被引用就一并删除。
  addTrack(documentId: string, template: JsonObject, name: string): string {
    const id = crypto.randomUUID();
    authoringActions.edit(timelinePath(documentId), document => {
      tracksOf(document).push(sortedObject({ ...cloneJson(template), Name: name, m_AuthoringId: id, m_Clips: [], m_Markers: [] }));
    });
    return id;
  },

  deleteTracks(documentId: string, trackIds: string[]) {
    const removed = new Set(trackIds);
    const source = currentDocument(timelinePath(documentId));
    const seeds = source ? referencedFiles(tracksOf(source).filter(track => removed.has(track.m_AuthoringId as string))) : [];
    authoringActions.edit(timelinePath(documentId), document => {
      (document as JsonObject).m_Tracks = tracksOf(document).filter(track => !removed.has(track.m_AuthoringId as string));
    });
    dropOrphans(seeds);
  },

  addClip(documentId: string, trackId: string, template: JsonObject, startSeconds: number, endSeconds: number, graph: string | null): string {
    const id = crypto.randomUUID();
    authoringActions.edit(timelinePath(documentId), document => {
      const track = tracksOf(document).find(item => item.m_AuthoringId === trackId);
      if (!track) throw new Error(`Timeline ${documentId} 中没有轨道 ${trackId}`);
      const clip: JsonObject = { ...cloneJson(template), m_AuthoringId: id, m_StartTimeFPRawValue: fpRaw(startSeconds), m_EndTimeFPRawValue: fpRaw(endSeconds) };
      if (graph !== null) clip.m_AssetTree = graph;
      (track.m_Clips as JsonObject[]).push(sortedObject(clip));
    });
    return id;
  },

  deleteClips(documentId: string, clipIds: string[]) {
    const removed = new Set(clipIds);
    const source = currentDocument(timelinePath(documentId));
    const seeds = source ? referencedFiles(tracksOf(source)
      .flatMap(track => [...track.m_Clips as JsonObject[], ...(track.m_Markers as JsonObject[] | undefined) ?? []])
      .filter(item => removed.has(item.m_AuthoringId as string))) : [];
    authoringActions.edit(timelinePath(documentId), document => {
      for (const track of tracksOf(document)) {
        track.m_Clips = (track.m_Clips as JsonObject[]).filter(clip => !removed.has(clip.m_AuthoringId as string));
        if (track.m_Markers) track.m_Markers = (track.m_Markers as JsonObject[]).filter(marker => !removed.has(marker.m_AuthoringId as string));
      }
    });
    dropOrphans(seeds);
  },

  // 轨道排序（照 Unity MoveTrack）：移到 index 位置。
  moveTrack(documentId: string, trackId: string, index: number) {
    authoringActions.edit(timelinePath(documentId), document => {
      const tracks = tracksOf(document);
      const from = tracks.findIndex(track => track.m_AuthoringId === trackId);
      if (from < 0) throw new Error(`Timeline ${documentId} 中没有轨道 ${trackId}`);
      const [track] = tracks.splice(from, 1);
      tracks.splice(Math.max(0, Math.min(index, tracks.length)), 0, track);
    });
  },

  // 切分（照 Unity SplitClip）：原片段止于切点、去掉淡出，副本从切点开始、去掉淡入，权重与淡入淡出曲线按切点拆分；
  // 动画片段副本的起始偏移后移，位移曲线片段的素材区间在切点分开。tree 等片段没有正式切分。
  splitClip(documentId: string, clipId: string, seconds: number): string | null {
    const document = currentDocument(timelinePath(documentId));
    const source = document ? findTimelineClip(document as JsonObject, clipId) : null;
    if (!source) throw new Error(`Timeline ${documentId} 中没有片段 ${clipId}`);
    const kind = source.ContractKind as string;
    if (kind !== 'animation.clip' && kind !== 'motion-curve.clip') {
      consoleActions.log('warn', 'Timeline', `片段种类 ${kind} 没有正式切分`);
      return null;
    }
    const start = numberOf(source.m_StartTimeFPRawValue), end = numberOf(source.m_EndTimeFPRawValue), split = fpRaw(seconds);
    if (split <= start || split >= end) return null;
    const curves = ['WeightCurve', 'EaseInCurve', 'EaseOutCurve'].filter(key => source[key] && typeof source[key] === 'object');
    if (curves.some(key => isWeighted(source[key] as JsonObject))) {
      consoleActions.log('warn', 'Timeline', '片段含权重切线曲线，网页无法与 Unity 一致地拆分，请在 Unity 中切分');
      return null;
    }
    const ratio = (split - start) / (end - start);
    const id = crypto.randomUUID();
    authoringActions.edit(timelinePath(documentId), target => {
      const track = tracksOf(target).find(item => (item.m_Clips as JsonObject[]).some(clip => clip.m_AuthoringId === clipId))!;
      const first = (track.m_Clips as JsonObject[]).find(clip => clip.m_AuthoringId === clipId)!;
      const second: JsonObject = { ...cloneJson(first), m_AuthoringId: id, m_StartTimeFPRawValue: split, m_SelfEaseInTimeFPRawValue: 0 };
      if (kind === 'animation.clip') second.m_ClipInTimeFPRawValue = numberOf(first.m_ClipInTimeFPRawValue) + (split - start);
      else {
        const sourceSplit = numberOf(first.m_SourceStartTime) + fpSeconds(split - start);
        second.m_SourceStartTime = new JsonFloat(sourceSplit);
        first.m_SourceEndTime = new JsonFloat(sourceSplit);
      }
      for (const key of curves) {
        second[key] = splitCurve(first[key] as JsonObject, ratio, 1);
        first[key] = splitCurve(first[key] as JsonObject, 0, ratio);
      }
      first.m_EndTimeFPRawValue = split;
      first.m_SelfEaseOutTimeFPRawValue = 0;
      (track.m_Clips as JsonObject[]).push(sortedObject(second));
    });
    return id;
  },

  // 片段与标记平移、片段换轨：框选多个时整体移动同一位移，最早的不早于 0；标记落到同轨其它标记的时刻时不写回。
  // targetTrackId 只用于单个片段换到同一 Timeline 的另一轨道。
  moveItems(documentId: string, itemIds: string[], deltaSeconds: number, targetTrackId: string | null) {
    const ids = new Set(itemIds);
    const source = currentDocument(timelinePath(documentId));
    if (!source) throw new Error(`没有 Timeline ${documentId}`);
    const shift = moveShift(source, ids, deltaSeconds);
    if (markersCollide(source, ids, shift)) {
      consoleActions.log('warn', '作者', '标记落到同轨已有标记的时刻，标记不能重叠');
      return;
    }
    authoringActions.edit(timelinePath(documentId), document => {
      const tracks = tracksOf(document);
      const target = targetTrackId === null ? null : tracks.find(track => track.m_AuthoringId === targetTrackId);
      if (targetTrackId !== null && !target) throw new Error(`Timeline ${documentId} 中没有轨道 ${targetTrackId}`);
      for (const track of tracks) {
        for (const clip of (track.m_Clips as JsonObject[]).filter(item => ids.has(item.m_AuthoringId as string))) {
          clip.m_StartTimeFPRawValue = numberOf(clip.m_StartTimeFPRawValue) + shift;
          clip.m_EndTimeFPRawValue = numberOf(clip.m_EndTimeFPRawValue) + shift;
          if (target && target !== track) {
            track.m_Clips = (track.m_Clips as JsonObject[]).filter(item => item !== clip);
            (target.m_Clips as JsonObject[]).push(clip);
          }
        }
        for (const marker of markersOf(track).filter(item => ids.has(item.m_AuthoringId as string)))
          marker.m_TimeFPRawValue = numberOf(marker.m_TimeFPRawValue) + shift;
      }
    });
  },

  // 淡入淡出（自身）时长，秒；不超过片段时长。
  setClipEase(documentId: string, clipId: string, easeIn: number | null, easeOut: number | null) {
    authoringActions.edit(timelinePath(documentId), document => {
      const clip = findTimelineClip(document as JsonObject, clipId);
      if (!clip) throw new Error(`Timeline ${documentId} 中没有片段 ${clipId}`);
      const length = numberOf(clip.m_EndTimeFPRawValue) - numberOf(clip.m_StartTimeFPRawValue);
      if (easeIn !== null) clip.m_SelfEaseInTimeFPRawValue = Math.max(0, Math.min(length - numberOf(clip.m_SelfEaseOutTimeFPRawValue), fpRaw(easeIn)));
      if (easeOut !== null) clip.m_SelfEaseOutTimeFPRawValue = Math.max(0, Math.min(length - numberOf(clip.m_SelfEaseInTimeFPRawValue), fpRaw(easeOut)));
    });
  },

  setMarkerTime(documentId: string, markerId: string, seconds: number) {
    const track = markerTrack(documentId, markerId);
    if (track && markerTimeTaken(documentId, track, seconds, markerId)) {
      consoleActions.log('warn', '作者', `同一轨道在 ${seconds.toFixed(3)} s 已有标记，标记不能重叠`);
      return;
    }
    authoringActions.setMarkerValue(documentId, markerId, 'm_TimeFPRawValue', fpRaw(seconds));
  },

  setMarkerValue(documentId: string, markerId: string, field: 'm_TimeFPRawValue' | 'm_Graph', value: JsonValue) {
    authoringActions.edit(timelinePath(documentId), document => {
      const marker = tracksOf(document).flatMap(track => (track.m_Markers as JsonObject[] | undefined) ?? []).find(item => item.m_AuthoringId === markerId);
      if (!marker) throw new Error(`Timeline ${documentId} 中没有标记 ${markerId}`);
      marker[field] = value;
    });
  },

  // 片段图种类（tree.clip）带专属 TimelineBody 图；标记带专属 TimelineTrigger 图。
  async addClipAt(documentId: string, trackId: string, template: ElementTemplate, startSeconds: number, endSeconds: number): Promise<string> {
    const elements = await skillElements();
    const graph = 'm_AssetTree' in template.value ? createGraph(elements, { role: 'TimelineBody', name: '片段内容' }) : null;
    return authoringActions.addClip(documentId, trackId, template.value, startSeconds, endSeconds, graph);
  },

  async addMarkerAt(documentId: string, trackId: string, seconds: number): Promise<string | null> {
    const elements = await skillElements();
    if (markerTimeTaken(documentId, trackId, seconds, null)) {
      consoleActions.log('warn', '作者', `同一轨道在 ${seconds.toFixed(3)} s 已有标记，标记不能重叠`);
      return null;
    }
    return authoringActions.addMarker(documentId, trackId, elements.marker.value, seconds, createGraph(elements, { role: 'TimelineTrigger', name: '标记触发' }));
  },

  addMarker(documentId: string, trackId: string, template: JsonObject, seconds: number, graph: string): string {
    const id = crypto.randomUUID();
    authoringActions.edit(timelinePath(documentId), document => {
      const track = tracksOf(document).find(item => item.m_AuthoringId === trackId);
      if (!track) throw new Error(`Timeline ${documentId} 中没有轨道 ${trackId}`);
      ((track.m_Markers ??= []) as JsonObject[]).push(sortedObject({
        ...cloneJson(template), m_AuthoringId: id, m_Graph: graph, m_TimeFPRawValue: fpRaw(seconds),
      }));
    });
    return id;
  },
};

export const tracksOf = (document: JsonValue) => (document as JsonObject).m_Tracks as JsonObject[];

const markersOf = (track: JsonObject) => (track.m_Markers as JsonObject[] | undefined) ?? [];

// 标记所在轨道的作者身份；当前文档里找不到时为 null。
function markerTrack(documentId: string, markerId: string): string | null {
  const document = currentDocument(timelinePath(documentId));
  const track = document ? tracksOf(document).find(item => markersOf(item).some(marker => marker.m_AuthoringId === markerId)) : undefined;
  return (track?.m_AuthoringId as string | undefined) ?? null;
}

// 标记不许重叠：同一轨道上除 except 外是否已有标记在这一时刻（按定点时刻比较）。
export function markerTimeTaken(documentId: string, trackId: string, seconds: number, except: string | null): boolean {
  const document = currentDocument(timelinePath(documentId));
  const track = document ? tracksOf(document).find(item => item.m_AuthoringId === trackId) : undefined;
  return !!track && markersOf(track).some(marker => marker.m_AuthoringId !== except && numberOf(marker.m_TimeFPRawValue) === fpRaw(seconds));
}

// 一起平移 shift（定点值）的标记是否落到同轨其它标记的时刻；一起移动的标记之间不算。
// 平移位移（原始定点值）：最早的片段或标记不早于 0。
function moveShift(source: JsonValue, ids: ReadonlySet<string>, deltaSeconds: number) {
  return Math.max(fpRaw(deltaSeconds), -Math.min(...tracksOf(source).flatMap(track => [
    ...(track.m_Clips as JsonObject[]).filter(clip => ids.has(clip.m_AuthoringId as string)).map(clip => numberOf(clip.m_StartTimeFPRawValue)),
    ...markersOf(track).filter(marker => ids.has(marker.m_AuthoringId as string)).map(marker => numberOf(marker.m_TimeFPRawValue)),
  ])));
}

export interface ClipTimeRaw { clipId: string; startRaw: number; endRaw: number; clipInRaw?: number }

// 当前文档里各片段的起止（原始定点值）；moved 给出时按 moveItems 同样的位移平移其中的片段，用于拖动中的快预览时间候选。
export function clipTimes(documentId: string, moved?: { itemIds: readonly string[]; deltaSeconds: number }): ClipTimeRaw[] {
  const source = currentDocument(timelinePath(documentId));
  if (!source) throw new Error(`没有 Timeline ${documentId}`);
  const ids = new Set(moved?.itemIds ?? []);
  const shift = moved === undefined ? 0 : moveShift(source, ids, moved.deltaSeconds);
  return tracksOf(source).flatMap(track => (track.m_Clips as JsonObject[]).map(clip => {
    const offset = ids.has(clip.m_AuthoringId as string) ? shift : 0;
    const time: ClipTimeRaw = { clipId: clip.m_AuthoringId as string, startRaw: numberOf(clip.m_StartTimeFPRawValue) + offset,
      endRaw: numberOf(clip.m_EndTimeFPRawValue) + offset };
    if (clip.m_ClipInTimeFPRawValue !== undefined) time.clipInRaw = numberOf(clip.m_ClipInTimeFPRawValue);
    return time;
  }));
}

export function markersCollide(document: JsonValue, ids: ReadonlySet<string>, shift: number): boolean {
  return tracksOf(document).some(track => {
    const fixed = new Set(markersOf(track).filter(marker => !ids.has(marker.m_AuthoringId as string)).map(marker => numberOf(marker.m_TimeFPRawValue)));
    return markersOf(track).some(marker => ids.has(marker.m_AuthoringId as string) && fixed.has(numberOf(marker.m_TimeFPRawValue) + shift));
  });
}


const fileChangeCount = (document: Pick<AuthoringDocument, 'edited' | 'removed'>) =>
  Object.keys(document.edited).length + document.removed.length;

export function authoringChangedFileCount(document: Pick<AuthoringDocument, 'edited' | 'removed' | 'rootFile' | 'macroInterfaceDraft'>) {
  const files = fileChangeCount(document);
  if (document.macroInterfaceDraft === null) return files;
  const root = document.rootFile;
  return root !== null && (Object.hasOwn(document.edited, root) || document.removed.includes(root)) ? files : files + 1;
}

export const isDocumentDirty = (document: Parameters<typeof authoringChangedFileCount>[0]) => authoringChangedFileCount(document) > 0;

export const hasChanges = (target = get().target) => isDocumentDirty(authoringDocument(useAuthoring.getState(), target));

function referenceReplacementOwners(plan: ReferenceReplacementResult) {
  const pathsByOwner = new Map(plan.affectedDocuments.map(documentPath => [documentPath, new Set<string>()]));
  for (const file of plan.files) pathsByOwner.get(file.documentPath)!.add(file.relativePath);
  return Array.from(pathsByOwner, ([documentPath, paths]) => ({ target: authoringOwner(documentPath), paths }));
}

export function referenceReplacementConflicts(plan: ReferenceReplacementResult, state = useAuthoring.getState(),
  phase: 'commit' | 'refresh' = 'commit', saveOwner?: string) {
  const conflicts: { owner: string; path: string | null; reason: string }[] = [];
  for (const { target, paths } of referenceReplacementOwners(plan)) {
    const document = state.documents[authoringTargetKey(target)];
    if (document === undefined) continue;
    const documentReason = document.saving && target.documentPath !== saveOwner ? '正在保存' : document.loading ? '正在读取'
      : phase === 'commit' && document.externalChange ? '磁盘来源已变化' : null;
    if (documentReason !== null) {
      conflicts.push({ owner: target.documentPath, path: null, reason: documentReason });
      continue;
    }
    for (const path of paths) {
      if (Object.hasOwn(document.edited, path) || document.removed.includes(path) ||
        path === document.rootFile && document.macroInterfaceDraft !== null)
        conflicts.push({ owner: target.documentPath, path, reason: '有未保存修改' });
    }
  }
  return conflicts;
}

async function refreshReferenceReplacement(result: ReferenceReplacementCompleted, saveOwner?: string) {
  const owners = referenceReplacementOwners(result).filter(owner => useAuthoring.getState().documents[authoringTargetKey(owner.target)] !== undefined);
  const snapshots = await Promise.allSettled(owners.map(owner => workspaceDocumentsApi.open(owner.target.documentPath)));
  const failures: { text: string; entryId: number | null }[] = [];
  const conflicts = referenceReplacementConflicts(result, useAuthoring.getState(), 'refresh', saveOwner);
  const blocked = new Set(conflicts.map(item => item.owner));
  const documents = { ...useAuthoring.getState().documents };
  snapshots.forEach((snapshot, index) => {
    const { target, paths } = owners[index];
    const key = authoringTargetKey(target);
    const document = documents[key];
    if (document === undefined) return;
    if (snapshot.status === 'rejected') {
      documents[key] = { ...document, externalChange: 'modified' };
      failures.push({ text: `作者引用已替换，${target.documentPath} 文档重新读取失败`, entryId: consoleActions.error('Project', snapshot.reason) });
      return;
    }
    const savedFiles = snapshot.value.files;
    const changedBaselines = [...new Set([...Object.keys(document.edited), ...document.removed])]
      .filter(path => !paths.has(path) && savedFiles[path] !== document.sourceFiles[path]);
    for (const path of changedBaselines)
      conflicts.push({ owner: target.documentPath, path, reason: '该未保存文件的磁盘内容也已变化' });
    if (blocked.has(target.documentPath) || changedBaselines.length !== 0) {
      documents[key] = { ...document, externalChange: 'modified' };
      return;
    }
    if (isActiveTarget(target)) {
      loadController?.abort();
      loadController = new AbortController();
    }
    const history = (items: Snapshot[]) => items.map(item => item.owner.documentPath !== key ? item : ({ ...item,
      edited: Object.fromEntries(Object.entries(item.edited).filter(([path]) => !paths.has(path))),
      removed: item.removed.filter(path => !paths.has(path)),
    }));
    documents[key] = { ...document, kind: snapshot.value.kind, rootFile: snapshot.value.rootFile, identity: snapshot.value.identity, authoringType: snapshot.value.authoringType ?? null, revision: snapshot.value.revision,
      sourceIdentity: snapshot.value.sourceIdentity, contentDomain: snapshot.value.contentDomain, roles: snapshot.value.roles, name: snapshot.value.name,
      sourceFiles: snapshot.value.files,
      files: usesGraphModels(snapshot.value) ? document.files : savedFiles,
      sourceRevision: null, externalChange: null,
      undo: history(document.undo), redo: history(document.redo), version: document.version + 1,
    };
  });
  set({ documents });
  return { conflicts, failures };
}

// ── 撤销：每步前保存编辑副本、待删文件与新节点端口；编辑在文档上原地进行，快照取深拷贝 ──

interface Snapshot extends Pick<SelectionSlice, 'selection' | 'canvasSelections' | 'timelineSelections'> {
  owner: AuthoringTarget;
  edited: Record<string, JsonValue>;
  removed: string[];
  addedPorts: Record<string, AddedPort[]>;
  relatedDocuments: Record<string, AuthoringDocument | null>;
}

export const historyLimit = 100;

const snapshotDocuments = (paths: readonly string[]): Record<string, AuthoringDocument | null> =>
  Object.fromEntries(paths.map((path): [string, AuthoringDocument | null] => {
    const document = useAuthoring.getState().documents[path];
    return [path, document === undefined ? null : { ...document,
      edited: Object.fromEntries(Object.entries(document.edited).map(([file, value]) => [file, cloneJson(value)])),
      removed: [...document.removed] }];
  }));

export const snapshot = (owner = get().target!, relatedDocuments: readonly string[] = []): Snapshot => {
  const state = authoringDocument(useAuthoring.getState(), owner);
  const { selection, canvasSelections, timelineSelections } = useWorkbench.getState();
  return { owner, edited: Object.fromEntries(Object.entries(state.edited).map(([path, document]) => [path, cloneJson(document)])),
    removed: [...state.removed], addedPorts: state.addedPorts, relatedDocuments: snapshotDocuments(relatedDocuments),
    selection, canvasSelections, timelineSelections };
};

function workingFiles(files: Record<string, string>, document: Pick<Snapshot, 'edited' | 'removed'>, rootFile: string | null) {
  const result = { ...files };
  const format = shapeOf(rootFile === null ? '\n' : files[rootFile] ?? '\n');
  for (const [path, value] of Object.entries(document.edited))
    result[path] = writeSkillJson(value, files[path] !== undefined ? shapeOf(files[path]) : format);
  for (const path of document.removed) delete result[path];
  return result;
}

function savedTimelineFiles(projected: Record<string, string>, saved: Record<string, string>) {
  return Object.fromEntries([
    ...Object.entries(projected).filter(([path]) => !isTimelineFile(path)),
    ...Object.entries(saved).filter(([path]) => isTimelineFile(path)),
  ]);
}

// 根文件被删除即删除整个文档。
export const documentDeleted = (document: Pick<AuthoringDocument, 'rootFile' | 'removed'>) =>
  document.rootFile !== null && document.removed.includes(document.rootFile);

function pendingMacroInterface(state: AuthoringState): MacroInterfaceEdit | null {
  const interfaces = Object.entries(state.documents).flatMap(([documentPath, document]) =>
    document.macroInterfaceDraft === null || documentDeleted(document) ? [] : [{ documentPath, ...document.macroInterfaceDraft }]);
  return interfaces.find(edit => edit.documentPath === state.target?.documentPath) ?? interfaces[0] ?? null;
}

function pendingDrafts(documents: Readonly<Record<string, AuthoringDocument>>) {
  return Object.entries(documents).filter(([, document]) => document.revision === null || fileChangeCount(document) > 0)
    .map(([path, document]) => {
      const files = workingFiles(document.files, document, document.rootFile);
      return { files, write: documentWrite(path, document, files) };
    });
}

function editingViewFor(state: Pick<ReturnType<typeof get>, 'documents' | 'execution'>, drafts: ReturnType<typeof pendingDrafts>): AuthoringEditingView {
  const scene = selectedScene(useWorkbench.getState());
  return {
    writes: drafts.map(({ write }) => write),
    reads: Object.entries(state.documents).flatMap(([documentPath, document]) =>
      document.revision !== null ? [{ documentPath, revision: document.revision }] : []),
    execution: state.execution,
    ...(scene === undefined ? {} : { scene }),
  };
}

function documentWrite(documentPath: string, document: AuthoringDocument, projected?: Record<string, string>): WorkspaceDocumentWrite {
  if (documentDeleted(document))
    return { kind: document.kind, documentPath, expectedRevision: document.revision ?? '', files: {}, deleted: true };
  const files = { ...document.sourceFiles };
  for (const [path, content] of Object.entries(projected ?? workingFiles(document.files, document, document.rootFile)))
    if (content !== document.files[path]) files[path] = content;
  for (const path of document.removed) delete files[path];
  return { kind: document.kind, documentPath, expectedRevision: document.revision ?? '', files };
}

function rebaseSavedEdits(previousFiles: Record<string, string>, submittedFiles: Record<string, string>,
  savedFiles: Record<string, string>, document: Pick<Snapshot, 'edited' | 'removed' | 'addedPorts'>, rootFile: string | null) {
  const working = workingFiles(previousFiles, document, rootFile);
  const edited: Record<string, JsonValue> = {};
  const removed: string[] = [];
  for (const path of new Set([...Object.keys(submittedFiles), ...Object.keys(working)])) {
    if (working[path] === submittedFiles[path]) continue;
    if (working[path] === undefined) {
      if (savedFiles[path] !== undefined) removed.push(path);
    } else if (working[path] !== savedFiles[path]) edited[path] = parseSkillJson(working[path]);
  }
  return { edited, removed, addedPorts: Object.keys(edited).length === 0 ? {} : document.addedPorts };
}

const recordingDocuments = new Set<string>();

function commitEdit(
  state: ReturnType<typeof get>,
  changes: Pick<AuthoringDocument, 'edited'> & Partial<Pick<AuthoringDocument, 'removed'>>,
  documents: AuthoringState['documents'] = { ...state.documents },
  relatedDocuments: readonly string[] = [],
) {
  const target = state.target!;
  const key = authoringTargetKey(target);
  let { undo, redo } = state;
  if (recordingDocuments.has(key)) {
    if (relatedDocuments.length !== 0) {
      const previous = undo.at(-1)!;
      undo = [...undo.slice(0, -1), { ...previous,
        relatedDocuments: { ...snapshotDocuments(relatedDocuments), ...previous.relatedDocuments } }];
    }
  } else {
    undo = [...undo, snapshot(target, relatedDocuments)].slice(-historyLimit);
    redo = [];
    recordingDocuments.add(key);
    queueMicrotask(() => {
      recordingDocuments.delete(key);
      if (isActiveTarget(target)) reconcileSelection();
    });
  }
  documents[key] = { ...state.documents[key], ...changes, version: state.version + 1, undo, redo };
  set({ documents, resourceTarget: null });
}

function updateScope(query: ScopeQuery, document: ScopeDocument) {
  set({ scopes: { ...useAuthoring.getState().scopes, [scopeQueryKey(query)]: document } });
}

async function step(from: 'undo' | 'redo', to: 'undo' | 'redo') {
  const owner = get().resourceTarget;
  if (owner !== null) return;
  const state = get();
  const previous = state[from].at(-1);
  if (!previous || state.saving) return;
  const target = state.target!;
  const { owner: source, selection, canvasSelections, timelineSelections, relatedDocuments, ...content } = previous;
  const document = state.documents[source.documentPath];
  const related = Object.keys(relatedDocuments);
  if (document.variablesWriting || related.some(path => state.documents[path]?.variablesWriting)) return;
  const next = snapshot(source, related);
  const documents = { ...state.documents, [source.documentPath]: { ...document, ...content, variables: null, version: document.version + 1 } };
  for (const [path, restored] of Object.entries(relatedDocuments)) {
    if (restored === null) delete documents[path];
    else documents[path] = { ...restored, variables: null };
  }
  documents[target.documentPath] = { ...documents[target.documentPath], [from]: state[from].slice(0, -1), [to]: [...state[to], next] };
  set({ documents });
  if (isActiveTarget(target)) {
    useWorkbench.setState({ selection, canvasSelections, timelineSelections });
    reconcileSelection();
  }
}

// ── 专属内容：图与 Timeline 文件以文件名为身份，被删除的元素引用、且别处不再引用的文件随之删除 ──

const fileIdOf = (path: string) => /^(?:graphs|timelines)\/(.+)\.json$/.exec(path)?.[1] ?? null;
// 文件自身与所属关系的身份字段不算引用。
const selfKeys = new Set(['AuthoringId', 'OwnerGraphId', 'OwnerNodeId']);

function collectIds(value: JsonValue | undefined, ids: Pick<ReadonlySet<string>, 'has'>, out: Set<string>) {
  if (typeof value === 'string') { if (ids.has(value)) out.add(value); return; }
  if (value === null || typeof value !== 'object' || value instanceof JsonFloat) return;
  if (Array.isArray(value)) { for (const item of value) collectIds(item, ids, out); return; }
  for (const [key, item] of Object.entries(value)) if (!selfKeys.has(key)) collectIds(item, ids, out);
}

function privateFilesById(paths: readonly string[]) {
  return new Map(paths.flatMap(path => {
    const id = fileIdOf(path);
    return id === null ? [] : [[id, path] as const];
  }));
}

export function referencedFiles(value: JsonValue): string[] {
  const files = privateFilesById(livePaths());
  const references = new Set<string>();
  collectIds(value, files, references);
  return Array.from(references, id => files.get(id)!);
}

function livePaths(): string[] {
  const state = get();
  return [...new Set([...Object.keys(state.files), ...Object.keys(state.edited)])].filter(path => !state.removed.includes(path));
}

// 沿已移除元素的引用查找专属文件，保留仍被其它文件引用的部分。
function orphanFiles(seeds: readonly string[]): string[] {
  const paths = livePaths();
  const byId = privateFilesById(paths);
  const candidates = new Set<string>();
  const queue = seeds.flatMap(path => {
    const id = fileIdOf(path);
    return id !== null && byId.get(id) === path ? [id] : [];
  });
  while (queue.length) {
    const id = queue.pop()!;
    if (candidates.has(id)) continue;
    candidates.add(id);
    const found = new Set<string>();
    collectIds(currentDocument(byId.get(id)!) ?? null, byId, found);
    queue.push(...found);
  }
  const kept = new Set<string>();
  for (const path of paths) {
    const id = fileIdOf(path);
    if (path === layoutPath || (id && candidates.has(id))) continue;
    collectIds(currentDocument(path) ?? null, candidates, kept);
  }
  const keep = [...kept];
  while (keep.length) {
    const found = new Set<string>();
    collectIds(currentDocument(byId.get(keep.pop()!)!) ?? null, candidates, found);
    for (const id of found) if (!kept.has(id)) { kept.add(id); keep.push(id); }
  }
  return [...candidates].filter(id => !kept.has(id)).map(id => byId.get(id)!);
}

// 删除不再被引用的专属文件及其布局。
export function dropOrphans(seeds: readonly string[]) {
  if (seeds.length === 0) return;
  const orphans = orphanFiles(seeds);
  if (!orphans.length) return;
  const graphs = orphans.filter(path => path.startsWith('graphs/')).map(path => fileIdOf(path)!);
  if (graphs.length && currentDocument(layoutPath))
    authoringActions.edit(layoutPath, document => { for (const id of graphs) delete (document as JsonObject)[id]; });
  authoringActions.remove(orphans);
}

export type JsonKey = string | number;
export interface JsonMutation { keys: JsonKey[]; value: JsonValue }

// 解析值由已保存文件表持有，读取者共用同一对象，写入入口先克隆。
const parsedFiles = new WeakMap<AuthoringDocument['files'], Map<string, JsonValue>>();

export function savedAuthoringFile(files: AuthoringDocument['files'], path: string): JsonValue {
  let parsed = parsedFiles.get(files);
  if (parsed === undefined) {
    parsed = new Map();
    parsedFiles.set(files, parsed);
  }
  const existing = parsed.get(path);
  if (existing !== undefined) return existing;
  const value = parseSkillJson(files[path]);
  parsed.set(path, value);
  return value;
}

function readAuthoringFile(document: Pick<AuthoringDocument, 'files' | 'edited' | 'removed'>, path: string): JsonValue | null {
  if (document.removed.includes(path)) return null;
  return document.edited[path] ?? (document.files[path] === undefined ? null : savedAuthoringFile(document.files, path));
}

export function currentDocument(path: string): JsonValue | null {
  return readAuthoringFile(authoringDocument(useAuthoring.getState()), path);
}

export function useCurrentDocument(path: string | null): { document: JsonValue | null; version: number } {
  return useAuthoring(useShallow(state => {
    const document = authoringDocument(state);
    return { document: path ? readAuthoringFile(document, path) : null, version: document.version };
  }));
}

export const isDocumentGraph = (graphId: string) => {
  const { target, identity } = get();
  return target?.kind === 'graph' && identity === graphId;
};
export const graphPath = (graphId: string) => isDocumentGraph(graphId) ? authoringRootFiles.graph : `graphs/${graphId}.json`;
export const layoutPath = 'layout.json';
export const graphLayoutPath = (graphId: string) => isDocumentGraph(graphId) ? authoringRootFiles.graph : layoutPath;
export const graphLayoutKey = (graphId: string) => isDocumentGraph(graphId) ? 'layout' : graphId;



export const variableRequests = new Map<string, Promise<string>>();


export function skillElements(context?: InputPlanContext): Promise<AuthoringElements> {
  const target = get().target;
  if (!target) return Promise.reject(new Error('没有打开的作者目录'));
  const signal = loadController!.signal;
  return authoringApi.elements(target, authoringActions.editingView(), signal, context).then(elements => { signal.throwIfAborted(); return elements; });
}

const authoringOwnersKey = ({ documents }: AuthoringState) =>
  JSON.stringify(Object.entries(documents).map(([path, document]) => [path, document.revision, document.version]));

type ReferenceElementsResult = { kind: 'ready'; items: WorkspaceDocumentElement[] } | { kind: 'unavailable'; reason: string };
const referenceElementRequests = new Map<string, Promise<ReferenceElementsResult>>();

function sharedReferenceElements(contentDomain: string, key: string) {
  const pending = referenceElementRequests.get(key);
  if (pending !== undefined) return pending;
  const promise = workspaceDocumentsApi.referenceElements(contentDomain, authoringActions.editingView())
    .then<ReferenceElementsResult, ReferenceElementsResult>(items => ({ kind: 'ready', items }), (error: unknown) => {
      consoleActions.error('作者引用候选', error);
      return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) };
    }).finally(() => { referenceElementRequests.delete(key); });
  referenceElementRequests.set(key, promise);
  return promise;
}

export function useAuthoringReferenceElements(contentDomain: string | null): ReferenceElementsResult | { kind: 'loading' } {
  const owners = useAuthoring(authoringOwnersKey);
  const key = JSON.stringify([contentDomain, owners]);
  const [read, setRead] = useState<{ key: string; result: ReferenceElementsResult } | null>(null);
  useEffect(() => {
    if (contentDomain === null) return;
    let current = true;
    void sharedReferenceElements(contentDomain, key).then(result => { if (current) setRead({ key, result }); });
    return () => { current = false; };
  }, [contentDomain, key]);
  return read?.key === key ? read.result : { kind: 'loading' };
}

// 各面板共用同一作者视图的一次元素查询；结果对应的视图已过期时丢弃，等新视图重新查询。
let elementsRequest: { key: string; promise: Promise<AuthoringElements | null> } | null = null;

function sharedElements(key: string, target: AuthoringTarget) {
  if (elementsRequest?.key === key) return elementsRequest.promise;
  const { editingView, isCurrentRequest } = captureEditingView();
  const promise = authoringApi.elements(target, editingView, loadController?.signal).then(items => isCurrentRequest() ? items : null);
  const request = elementsRequest = { key, promise };
  promise.then(items => { if (items === null && elementsRequest === request) elementsRequest = null; }, (error: unknown) => {
    if (elementsRequest === request) elementsRequest = null;
    if (!isAbort(error)) consoleActions.error('作者', error);
  });
  return promise;
}

// 文档改动后重新查询期间，同一文档、载体与场景下继续给出上一份结果，连线标签与图槽位不随每次编辑清空；
// 新建等写入操作经 skillElements 读取当前视图。
export function useAuthoringElements(enabled: boolean): AuthoringElements | null {
  const { target, loading, owners, carrierRevision } = useAuthoring(useShallow(state => ({
    target: state.target, loading: authoringDocument(state).loading, carrierRevision: state.carrierRevision,
    owners: authoringOwnersKey(state),
  })));
  const scene = useWorkbench(state => selectedScene(state));
  const base = JSON.stringify([target === null ? null : authoringTargetKey(target), carrierRevision, scene]);
  const key = JSON.stringify([base, owners]);
  const [elements, setElements] = useState<{ base: string; items: AuthoringElements } | null>(null);
  useEffect(() => {
    if (!enabled || loading || target === null) return;
    let current = true;
    sharedElements(key, target).then(items => { if (current && items) setElements({ base, items }); }, () => {});
    return () => { current = false; };
  }, [enabled, key, loading]);
  return enabled && !loading && elements?.base === base ? elements.items : null;
}

// 新建图：按角色、初始内容与归属选宿主模板；名称省略时用模板（合同默认）名称。
export interface GraphCreation {
  role: string;
  seed?: GraphTemplate['seed'];
  ownership?: GraphTemplate['ownership'];
  name?: string | null;
  context?: { OwnerGraphId: string; OwnerNodeId: string };
}

export function createGraph(elements: AuthoringElements, { role, seed = 'Anchors', ownership = null, name = null, context }: GraphCreation): string {
  const template = elements.graphs.find(item => item.role === role && item.seed === seed && item.ownership === ownership);
  if (!template) throw new Error(`正式作者接口未提供 ${role} / ${seed} / ${ownership ?? '专属'} 图的创建合同`);
  const graph = cloneJson(template.value);
  const id = graph.AuthoringId as string;
  if (name !== null) graph.name = name;
  if (template.requiredContext.length !== 0 && context === undefined)
    throw new Error(`${role} 必须从实际拥有节点创建：${template.requiredContext.join('、')}`);
  for (const field of template.requiredContext) graph[field] = context![field];
  authoringActions.setFile(graphPath(id), graph, variablesDrafts(template.variables === null ? [] : [template.variables]));
  authoringActions.edit(layoutPath, document => { (document as JsonObject)[id] = cloneJson(template.layout); });
  return id;
}


export function applyGraphEdits(graph: AuthoringGraph, edited: Record<string, JsonValue>,
  addedPorts: Record<string, AddedPort[]>): AuthoringGraph {
  const path = graph.authoringPath;
  const document = edited[graphPath(graph.id)] as JsonObject | undefined;
  const layout = (edited[graphLayoutPath(graph.id)] as JsonObject | undefined)?.[graphLayoutKey(graph.id)] as JsonObject | undefined;
  if (!document && !layout) return graph;
  const positions = (layout ? layoutNodesOf(layout) ?? {} : {}) as Record<string, JsonObject>;
  const positionOf = (id: string, fallback: GraphNode['position']) => {
    const position = positions[id]?.position as JsonObject | undefined;
    return position ? { x: numberOf(position.x), y: numberOf(position.y) } : fallback;
  };
  const sourceNodes = document ? nodesOf(document) : null;
  const sources = new Map((sourceNodes ?? []).map(node => [nodeId(node), node]));
  const kept = sourceNodes ? new Set(sources.keys()) : null;
  const known = new Set(graph.nodes.map(node => node.id));
  const nodes: GraphNode[] = graph.nodes.filter(node => !kept || kept.has(node.id))
    .map(node => {
      const source = sources.get(node.id);
      return { ...node, position: positionOf(node.id, node.position), displayName: (source && storedNodeName(source)) || node.displayName };
    });
  const ports: GraphPort[] = graph.ports.filter(port => !kept || kept.has(port.nodeId));
  for (const node of sourceNodes ?? []) {
    const id = nodeId(node);
    if (known.has(id)) continue;
    const type = nodeType(node);
    nodes.push({ id, displayName: storedNodeName(node) ?? nodeTypeDisplayNames.get(type) ?? type,
      invocationPath: path, position: positionOf(id, { x: 0, y: 0 }) });
    for (const port of addedPorts[id] ?? [])
      ports.push({ ...port, nodeId: id, invocationPath: path });
  }
  let edges = graph.edges;
  if (sourceNodes) {
    const triggers = new Set(ports.filter(port => port.isTrigger).map(port => `${port.nodeId}/${port.direction}/${port.id}`));
    const connections = sourceNodes.flatMap(node => connectionsOf(node).map(connection => ({ node, connection })));
    const ids = new Set(connections.map(item => connectionId(item.connection)));
    const existing = new Set(graph.edges.map(edge => edge.id));
    edges = [
      ...graph.edges.filter(edge => ids.has(edge.id)),
      // 状态机转移没有端口，带转移载荷。
      ...connections.filter(item => !existing.has(connectionId(item.connection))).map(({ node, connection }) => ({
        id: connectionId(connection),
        kind: transitionPayload(connection) ? 'Transition' : triggers.has(`${nodeId(node)}/output/${connectionSourcePort(connection)}`) ? 'Child' : 'Value',
        invocationPath: path, available: true, reason: '',
        source: { graphId: graph.id, nodeId: nodeId(node), portId: connectionSourcePort(connection) ?? '' },
        target: { graphId: graph.id, nodeId: connectionTarget(connection), portId: connectionTargetPort(connection) ?? '' },
      })),
    ];
  }
  return { ...graph, nodes, ports, edges };
}

export function findEditedGraph(graphs: AuthoringGraph[] | null, selectId: string, edited: Record<string, JsonValue>,
  addedPorts: Record<string, AddedPort[]>): { graph: AuthoringGraph; path: string; id: string } | null {
  for (const graph of graphs ?? []) {
    const path = graph.authoringPath;
    const prefix = `${graph.actorId}/${path}/`;
    const id = selectId.slice(prefix.length);
    if (!selectId.startsWith(prefix) || id.includes('/')) continue;
    return { graph: applyGraphEdits(graph, edited, addedPorts), path, id };
  }
  return null;
}

export function findTimelineClip(timeline: JsonObject, clipId: string): JsonObject | null {
  for (const track of (timeline.m_Tracks as JsonObject[] | undefined) ?? [])
    for (const clip of (track.m_Clips as JsonObject[] | undefined) ?? [])
      if (clip.m_AuthoringId === clipId) return clip;
  return null;
}

// 作者 Timeline 叠加未保存修改：轨道、片段与标记取编辑后的文档，宿主给出的片段显示名按身份保留。
export function applyTimelineEdits(timelines: AuthorTimeline[], edited: Record<string, JsonValue>, removed: readonly string[]): AuthorTimeline[] {
  const source = timelines.filter(timeline => !removed.includes(timelinePath(timeline.documentId)));
  const result = source.map(timeline => {
    const document = edited[timelinePath(timeline.documentId)] as JsonObject | undefined;
    if (!document) return timeline;
    const names = new Map(timeline.tracks.flatMap(track => track.clips.map(clip => [clip.id, clip.displayName])));
    const draft = timelineOf(timeline.documentId, document);
    return {
      ...draft,
      tracks: draft.tracks.map(track => ({ ...track, clips: track.clips.map(clip => ({ ...clip, displayName: names.get(clip.id) ?? null })) })),
    };
  });
  for (const [path, document] of Object.entries(edited))
    if (isTimelineFile(path) && !removed.includes(path)) {
      const id = (document as JsonObject).m_AuthoringId as string;
      if (!source.some(timeline => timeline.documentId === id)) result.push(timelineOf(id, document as JsonObject));
    }
  return result;
}

export function useAuthorTimelines(): AuthorTimeline[] {
  const timelines = useWorkbench(state => state.timelines);
  const { edited, removed } = useAuthoring(useShallow(state => ({
    edited: authoringDocument(state).edited, removed: authoringDocument(state).removed,
  })));
  return useMemo(() => applyTimelineEdits(timelines, edited, removed), [timelines, edited, removed]);
}

// 已编辑过的片段（`documentId/clipId`），Timeline 上标出未保存。
export function editedClipKeys(timelines: AuthorTimeline[], edited: Record<string, JsonValue>, files: AuthoringDocument['files']): Set<string> {
  const result = new Set<string>();
  for (const timeline of timelines) {
    const path = timelinePath(timeline.documentId);
    const document = edited[path] as JsonObject | undefined;
    if (!document || files[path] === undefined) continue;
    const original = savedAuthoringFile(files, path) as JsonObject;
    for (const track of timeline.tracks)
      for (const clip of track.clips) {
        const now = findTimelineClip(document, clip.id), before = findTimelineClip(original, clip.id);
        if (now && before && (numberOf(now.m_StartTimeFPRawValue) !== numberOf(before.m_StartTimeFPRawValue) ||
          numberOf(now.m_EndTimeFPRawValue) !== numberOf(before.m_EndTimeFPRawValue)))
          result.add(`${timeline.documentId}/${clip.id}`);
      }
  }
  return result;
}
