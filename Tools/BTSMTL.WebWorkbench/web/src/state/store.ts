import { create } from 'zustand';
import { ApiError, isAbort } from '../api/http';
import type {
  ArchiveLogicRecord, ArchivePresentationRecord, AuthorTimeline, Availability, ExecutionCall, Frame, FrozenInputTimeline, HostDescription, ImageSourceAvailability,
  InputCatalog, InputTimeline, LiveCommandResult, LivePlayer, PlayerBuild, RouteFrame,
  SourceFile, Sources, ViewerLive,
} from '../api/types';
import type { AuthoringGraph } from '../api/authoring';
import type { RouteLanes } from '../api/previewQuickRecords';
import type { QuickPreviewState } from './quickPreview';
import type {
  PlayerArchive, PlayerFrameImage, PlayerCameraPage, PlayerInputPage, PlayerJobId,
  PlayerDataCurve, PlayerCurveSample,
  PlayerJobReceipt, PlayerPreviewMode, PlayerSummary, PlayerUnavailablePage, PreviewPosition, PreviewSampleSource,
} from '../api/playerRecords';

import { resolveInputScheme, type InputPlanSelection } from './inputPlans';

// ── connection ──
export interface ConnectionSlice {
  hostAvailable: boolean | null;
  host: HostDescription | null;
  images: ImageSourceAvailability['description'];
  connected: boolean;
  lastError: string | null;
}

// ── content ──
export type ContentSelection = { kind: 'scene'; path: string } | { kind: 'timeline'; package: string };

export interface ContentSlice {
  sources: Sources | null;
  previewMode: PlayerPreviewMode | null;
  contentSelection: ContentSelection | null;
  scenePreview: { baseScene: SourceFile; scene: SourceFile } | null;
  inputSource: { kind: 'recorded'; id: string } | { kind: 'local' } | null;
  // 本地输入方案的录制上限，字段名与含义由宿主 inputLimit 声明。
  localInputLimit: number | null;
  inputCatalog: InputCatalog | null;
  // 所选场景的输入声明由 session 自动读取；失败时为控制台条目。
  inputCatalogReading: boolean;
  inputCatalogFailure: number | null;
  inputSelections: InputPlanSelection[];
  quickPreview: QuickPreviewState;
}

export const contentSelectionKey = (selection: ContentSelection | null) => selection === null ? null
  : selection.kind === 'scene' ? `scene:${selection.path}` : `timeline:${selection.package}`;

export function previewContentChoices(sources: Sources) {
  const scenes = sources.quickScenes.map(scene => ({ value: `scene:${scene.publication.path}`,
    label: scene.scenePath.slice(scene.scenePath.lastIndexOf('/') + 1).replace(/\.unity$/, ''),
    sceneGuid: scene.sceneGuid, scenePath: scene.scenePath, revision: scene.publication.revision,
    selection: { kind: 'scene', path: scene.publication.path } as const }));
  return [
    ...scenes,
    ...sources.timelines.map(item => ({ value: `timeline:${item.content.package}`,
      label: `Timeline 预览包 · ${item.content.package.split('/').slice(-2, -1)[0] ?? item.content.package}`,
      sceneGuid: null, scenePath: null, revision: item.content.revision, selection: { kind: 'timeline', package: item.content.package } as const })),
  ];
}
export type PreviewContentChoice = ReturnType<typeof previewContentChoices>[number];

export function selectedScene(state: Pick<ContentSlice, 'sources' | 'contentSelection'>) {
  const selection = state.contentSelection;
  return selection?.kind === 'scene' ? state.sources?.scenes.find(scene => scene.path === selection.path) : undefined;
}

export function selectedPreviewScene(state: Pick<ContentSlice, 'sources' | 'contentSelection' | 'scenePreview'>) {
  return state.scenePreview?.scene ?? selectedScene(state);
}

// ── run ──
export interface RunData {
  // 帧序号对应的宿主帧、秒数与 Timeline 播放状态。
  routeFrames: RouteFrame[];
  routeProtocol: string | null;
  routeAvailability: Availability[];
  graphs: AuthoringGraph[] | null;
  graphAvailability: Availability[];
  inputTimeline: InputTimeline | null;
  // Timeline 输入组与工具栏共同显示的已采用输入方案（inputRootKey）。
  inputRoot: string | null;
  timelines: AuthorTimeline[];
  metadataAvailability: Availability[];
  // 游标所在帧的完整记录；读取中保留上一帧。
  frame: Frame | null;
  frameKey: string | null;
  // 运行失败或未启动时的原因与控制台记录。
  failure: { reason: string; entryId: number } | null;
  // 播放器档案：游标所在宿主帧的逻辑、骨骼记录；读取中保留上一帧。
  archiveFrame: ArchiveFrame | null;
  archiveMetadata: PlayerArchive | null;
  archiveImage: ArchiveImage | null;
  archiveCurves: PlayerDataCurve[] | null;
  // 整份档案按执行实例分道的路线；未读完或读取失败时为 null（失败原因进控制台）。
  archiveLanes: RouteLanes | null;
  archiveCurveVersion: number;
  curveAvailability: Availability[];
  selectedCurves: string[];
}

export interface ArchiveFrame {
  hostFrame: string;
  logic: ArchiveLogicRecord | null;
  presentations: ArchivePresentationRecord[];
  cameras: PlayerCameraPage['page']['items'];
  input: PlayerInputPage['page']['items'][number] | null;
  inputContext: Pick<PlayerInputPage, 'plans' | 'valueEncoding' | 'inputTimeOriginSeconds' | 'inputTimeStepSeconds' | 'inputTimeUnavailableReason'> | null;
  curves: Record<string, { kind: 'sampled'; samples: PlayerCurveSample[]; availability: Availability[] }
    | { kind: 'failed'; reason: string; entryId: number }>;
  unavailable: PlayerUnavailablePage['page']['items'];
  availability: Availability[];
}

interface ArchiveImageObservation {
  presentation: ArchivePresentationRecord | null;
  cameras: PlayerCameraPage['page']['items'];
  overlayReason: string | null;
}

export type ArchiveImage = { kind: 'frame'; metadata: PlayerFrameImage; image: Blob } & ArchiveImageObservation
  | { kind: 'unavailable'; hostFrame: string; reason: string };

export type RunSubmission = 'idle' | 'submitting' | 'unconfirmed';

export interface RunSlice extends RunData {
  archiveJobs: PlayerJobReceipt[];
  runSubmission: RunSubmission;
  runId: PlayerJobId | null;
  receipt: PlayerJobReceipt | null;
  summary: PlayerSummary | null;
  sealed: boolean;
  // 已封存运行在本页回看播放。
  reviewing: boolean;
  generation: number;
}

export const emptyRunData: RunData = {
  routeFrames: [], routeProtocol: null, routeAvailability: [], graphs: null, graphAvailability: [], inputTimeline: null, inputRoot: null,
  timelines: [], metadataAvailability: [], frame: null, frameKey: null, failure: null,
  archiveFrame: null, archiveMetadata: null, archiveImage: null,
  archiveCurves: null, archiveLanes: null, archiveCurveVersion: 0, curveAvailability: [], selectedCurves: [],
};

// ── cursor：只能由 transport 写入 ──
export interface CursorSlice {
  frameIndex: number;
  hostFrame: string | null;
  seconds: number | null;
}

// ── player ──
export type PlayerCommandRecord = LiveCommandResult & { type: string };
export interface PlayerSlice {
  playerBuilds: PlayerBuild[] | null;
  lives: LivePlayer[];
  liveId: string | null;
  live: ViewerLive | null;
  viewerOpen: boolean;
  playerViewport: { width: number; height: number } | null;
  targetPosition: PreviewPosition | null;
  pendingSeek: { commandId: string; source: PreviewSampleSource; position: PreviewPosition } | null;
  lastCommand: PlayerCommandRecord | null;
  // 画面面板正在接管键鼠时，运行快捷键不响应。
  capturing: boolean;
}

// ── resource：素材秒数，与运行游标无关 ──
export interface ResourceSlice {
  identity: string | null;
  time: number;
  playingPanelId: string | null;
}

// ── selection ──
// resource：动画资源，身份为 guid:localFileId。
// catalog：资源目录条目，身份为 [路径, 角色范围] 的 JSON。
export type SelectionKind = 'node' | 'edge' | 'clip' | 'track' | 'actor' | 'resource' | 'catalog' | 'content' | 'scene';
export interface Selection {
  kind: SelectionKind;
  // 稳定身份，地址 select 参数原样使用。
  id: string;
  call?: ExecutionCall | null;
  panelId?: string;
}
export interface CanvasSelection {
  view: string;
  nodes: readonly string[];
  edges: readonly string[];
}
// 页签栈的一级：从哪张图的哪个节点（或连线的源节点）进入下一级；照 NodeCanvas 记录的父图当前子图。
export interface GraphNavigationStep {
  owner: string;
  ownerName: string;
  graphId: string;
  nodeId: string | null;
  observation: NonNullable<SelectionSlice['timelineRequest']>['observation'];
}
// 进入当前图的来源；trail 是来源之前的各级，与来源一起组成页签栈。
export interface GraphNavigationOrigin extends GraphNavigationStep {
  trail: GraphNavigationStep[];
}
export interface SelectionSlice {
  selection: Selection | null;
  canvasSelections: Record<string, CanvasSelection>;
  timelineSelections: Record<string, readonly { box: string; id: string }[]>;
  // 其它面板请求节点图面板显示的图（graphKey）；sequence 让同一张图可重复请求。
  graphRequest: { key: string; panelId: string;
    observation: { runId: PlayerJobId; call: ExecutionCall } | null;
    caller: { runId: PlayerJobId; call: ExecutionCall } | null; origin: GraphNavigationOrigin | null } | null;
  // 其它面板请求 Timeline 面板进入的单个 Timeline（documentId）。
  timelineRequest: { documentId: string; observation: { runId: PlayerJobId; call: ExecutionCall } | null; origin: GraphNavigationOrigin | null } | null;
}

// ── console ──
export type ConsoleLevel = 'error' | 'warn' | 'info';
export interface ConsoleEntry {
  id: number;
  time: number;
  level: ConsoleLevel;
  source: string;
  reason: string;
  raw?: string;
}
export interface ConsoleSlice {
  entries: ConsoleEntry[];
  unread: number;
  nextEntryId: number;
  // 其它面板的一行错误提示点击后要定位的记录。
  focusedEntry: number | null;
}

// ── layout：布局本身由 dockview 持有 ──
export interface LayoutSlice {
  openPanels: string[];
  activePanel: string | null;
}

export type WorkbenchState = ConnectionSlice & ContentSlice & RunSlice & CursorSlice & PlayerSlice &
  ResourceSlice & SelectionSlice & ConsoleSlice & LayoutSlice;

export const consoleLimit = 500;

export const initialCursor: CursorSlice = { frameIndex: 0, hostFrame: null, seconds: null };

export const initialPlayerTarget = {
  targetPosition: null, pendingSeek: null, lastCommand: null,
} satisfies Partial<PlayerSlice>;

export const useWorkbench = create<WorkbenchState>()(() => ({
  hostAvailable: null, host: null, images: null, connected: false, lastError: null,

  sources: null, previewMode: null, contentSelection: null, scenePreview: null,
  inputSource: { kind: 'local' }, localInputLimit: null, inputCatalog: null,
  inputCatalogReading: false, inputCatalogFailure: null, inputSelections: [],
  quickPreview: { target: null, description: { kind: 'idle' }, scheme: null, job: { kind: 'idle' }, accepted: null, route: null, seconds: 0, playback: null,
    picture: { frame: null, request: { kind: 'idle' } }, retime: { kind: 'idle' }, outputDirectory: '', documents: [] },

  archiveJobs: [], runSubmission: 'idle', runId: null, receipt: null, summary: null, sealed: false, reviewing: false,
  generation: 0, ...emptyRunData,

  ...initialCursor,

  playerBuilds: null, lives: [], liveId: null, live: null, viewerOpen: false, playerViewport: null, ...initialPlayerTarget, capturing: false,

  identity: null, time: 0, playingPanelId: null,

  selection: null, canvasSelections: {}, timelineSelections: {}, graphRequest: null, timelineRequest: null,

  entries: [], unread: 0, nextEntryId: 1, focusedEntry: null,

  openPanels: [], activePanel: null,
}));

export const getState = useWorkbench.getState;
export const canUsePlayerView = (state: WorkbenchState) =>
  state.host?.player.available === true || state.host?.archiveAvailable === true;
export const isQuickPreviewActive = (state: WorkbenchState) => state.runId === null && state.previewMode === 'quick';
export const isRealArchive = (state: Pick<WorkbenchState, 'sealed' | 'summary'>) =>
  state.sealed && state.summary?.adoptedMode === 'real';
const set = useWorkbench.setState;

// ── 请求代次：切换运行或场景时递增，旧结果丢弃 ──

export function currentGeneration(): number {
  return getState().generation;
}

export function isCurrent(generation: number): boolean {
  return getState().generation === generation;
}

export function bumpGeneration(): number {
  const generation = getState().generation + 1;
  set({ generation });
  return generation;
}

// ── 各分片的写入入口（cursor 除外，见 transport） ──

export const connectionActions = {
  setHost(available: boolean, host: HostDescription | null) {
    // 本地输入上限默认取宿主声明的初始值，作者改过后保留。
    const limit = getState().localInputLimit ?? (host ? Number(host.inputLimit.initialValue) : null);
    // 打开即预览：未选过档位时默认快速预览，宿主未提供时取第一个可用档位。
    const modes = host?.modes.filter(mode => mode.available && (mode.id !== 'real' || host?.player.available)) ?? [];
    const selected = getState().previewMode;
    const previewMode = (modes.find(mode => mode.id === selected)
      ?? modes.find(mode => mode.id === 'quick') ?? modes[0])?.id ?? null;
    set({ hostAvailable: available, host, connected: true, lastError: null, localInputLimit: limit, previewMode });
  },
  setImages(images: ImageSourceAvailability['description']) {
    set({ images });
  },
  setConnected(connected: boolean, reason: string | null = null) {
    if (getState().connected === connected && getState().lastError === reason) return;
    set({ connected, lastError: reason });
  },
};

export const contentActions = {
  selectPreviewMode(previewMode: PlayerPreviewMode) {
    set({ previewMode });
  },
  // 宿主按生成时间倒序给出场景包；尚未选择内容时默认最新场景包。
  setSources(sources: Sources) {
    const state = getState();
    const contentSelection = state.contentSelection ?? (sources.scenes.length ? { kind: 'scene', path: sources.scenes[0].path } as const : null);
    const before = selectedScene(state)?.revision;
    const after = selectedScene({ sources, contentSelection })?.revision;
    set({ sources, contentSelection, ...(before === after ? {} : {
      scenePreview: null, inputCatalog: null, inputCatalogFailure: null, inputSelections: [],
    }) });
  },
  selectContent(contentSelection: ContentSelection | null) {
    if (contentSelectionKey(getState().contentSelection) === contentSelectionKey(contentSelection)) return;
    set({ contentSelection, scenePreview: null, inputCatalog: null, inputCatalogFailure: null, inputSelections: [] });
  },
  applyScenePreview(scenePreview: ContentSlice['scenePreview']) {
    const base = selectedScene(getState());
    if (scenePreview !== null && (base?.path !== scenePreview.baseScene.path || base.revision !== scenePreview.baseScene.revision))
      throw new Error('场景选择或发布修订已变化，请重新应用。');
    set({ scenePreview });
  },
  selectInputSource(inputSource: ContentSlice['inputSource']) {
    set({ inputSource });
  },
  setLocalInputLimit(localInputLimit: number | null) {
    set({ localInputLimit });
  },
  setInputCatalog(scenePath: string, inputCatalog: InputCatalog) {
    const state = getState();
    const scene = selectedScene(state);
    if (scene?.path !== scenePath || scene.revision !== inputCatalog.revision) return;
    // 保留仍有效的选择；没有选择的角色默认用第一个本地输入方案的第一套方案，打开即可新建运行。
    const inputSelections = inputCatalog.players.flatMap(player => {
      const selection = state.inputSelections.find(item => item.actorId === player.actorId);
      if (selection !== undefined && resolveInputScheme(player, selection) !== null) return [selection];
      const first = player.localPlans.find(item => item.schemes.length > 0);
      return first ? [{ actorId: player.actorId, inputPlanRoot: first.path, schemeId: first.schemes[0].id }] : [];
    });
    set({ inputCatalog, inputSelections });
  },
  selectInputPlan(selection: InputPlanSelection) {
    set({ inputSelections: [...getState().inputSelections.filter(item => item.actorId !== selection.actorId), selection] });
  },
};

export const runActions = {
  selectCurve(id: string, selected: boolean) {
    set({ selectedCurves: selected ? [...getState().selectedCurves, id] : getState().selectedCurves.filter(item => item !== id) });
  },
  setArchiveJobs(archiveJobs: PlayerJobReceipt[]) {
    set({ archiveJobs });
  },
  setSubmission(runSubmission: RunSubmission) {
    set({ runSubmission });
  },
  // 切换运行：递增代次，清空依赖旧运行的状态；cursor 由 transport.reset 归零。
  selectRun(runId: PlayerJobId | null): number {
    const generation = getState().generation + 1;
    set({
      generation, runId, receipt: null, summary: null, sealed: false, reviewing: false,
      selection: null, ...initialCursor, ...emptyRunData,
    });
    return generation;
  },
  setReceipt(generation: number, receipt: PlayerJobReceipt) {
    if (isCurrent(generation)) set({ receipt, runId: receipt.jobId });
  },
  openArchive(generation: number, summary: PlayerSummary, frameIndex: number) {
    if (isCurrent(generation)) set({ summary, sealed: true, frameIndex });
  },
  setData(generation: number, data: Partial<RunData>) {
    if (isCurrent(generation)) set(data);
  },
  selectInputRoot(inputRoot: string) {
    set({ inputRoot });
  },
};

export const inputRootKey = (root: FrozenInputTimeline) =>
  JSON.stringify([root.actorId, root.programId, root.programRevision, root.planId, root.planRevision, root.schemeIndex]);

export const resourceActions = {
  inspect(identity: string, time = 0) {
    set({ selection: { kind: 'resource', id: identity }, identity, time, playingPanelId: null });
  },
  seek(identity: string, time: number) {
    set({ identity, time, playingPanelId: null });
  },
  play(identity: string, time: number, panelId: string) {
    set({ identity, time, playingPanelId: panelId });
  },
  advance(panelId: string, seconds: number, duration: number) {
    const state = getState();
    if (state.playingPanelId !== panelId) return;
    const time = Math.min(duration, state.time + seconds);
    set({ time, playingPanelId: time === duration ? null : panelId });
  },
};

export const selectionActions = {
  select(selection: Selection | null) {
    set({ selection });
  },
  selectCanvas(panelId: string, selection: CanvasSelection) {
    set({ canvasSelections: { ...getState().canvasSelections, [panelId]: selection } });
  },
  selectTimelineClips(panelId: string, selection: SelectionSlice['timelineSelections'][string]) {
    set({ timelineSelections: { ...getState().timelineSelections, [panelId]: selection } });
  },
  showGraph(request: NonNullable<SelectionSlice['graphRequest']>) {
    set({ graphRequest: { ...request } });
  },
  showTimeline(documentId: string, observation: { runId: PlayerJobId; call: ExecutionCall } | null, origin: GraphNavigationOrigin | null) {
    set({ timelineRequest: { documentId, observation, origin } });
  },
};

export const consoleActions = {
  log(level: ConsoleLevel, source: string, reason: string, raw?: string): number {
    const state = getState();
    const entry: ConsoleEntry = { id: state.nextEntryId, time: Date.now(), level, source, reason, raw };
    const entries = state.entries.length >= consoleLimit
      ? [...state.entries.slice(state.entries.length - consoleLimit + 1), entry]
      : [...state.entries, entry];
    set({ entries, nextEntryId: entry.id + 1, unread: state.unread + (level === 'info' ? 0 : 1) });
    return entry.id;
  },
  // 请求失败统一入口：取消不记录；宿主错误带状态码与原始回执。
  error(source: string, error: unknown): number | null {
    if (isAbort(error)) return null;
    if (error instanceof ApiError)
      return consoleActions.log('error', source, error.status ? `${error.status} · ${error.reason}` : error.reason, error.raw);
    return consoleActions.log('error', source, error instanceof Error ? error.message : String(error));
  },
  markRead() {
    if (getState().unread) set({ unread: 0 });
  },
  focus(entryId: number | null) {
    set({ focusedEntry: entryId });
  },
  clear() {
    set({ entries: [], unread: 0, focusedEntry: null });
  },
};

export const layoutActions = {
  setOpenPanels(openPanels: string[]) {
    set({ openPanels });
  },
  setActivePanel(activePanel: string | null) {
    set({ activePanel });
  },
};
