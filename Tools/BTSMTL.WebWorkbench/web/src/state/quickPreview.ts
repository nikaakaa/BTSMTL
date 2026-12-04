import { previewApi } from '../api/preview';
import type {
  PreviewQuickDescription, PreviewQuickDescriptionReply, PreviewQuickRequest,
  PreviewQuickStatusReply, PreviewQuickTarget, PreviewQuickPlan, PreviewQuickJobId,
  PreviewQuickAuthoringTarget, PreviewQuickInputSource, PreviewQuickStatus, PreviewQuickSource,
  PreviewQuickFrame, PreviewQuickPlayer, PreviewQuickSeekRequest, PreviewQuickRetimeRequest,
} from '../api/previewQuickRecords';
import { playerApi } from '../api/player';
import { shareSurface, sharedSurfaceAvailable } from '../shell/sharedSurface';
import { authoringOwner, authoringRootFiles, authoringTargetKey, type AuthoringEditingView } from '../api/authoring';
import { authoringActions, currentDocument, useAuthoring, type ClipTimeRaw } from './authoring';
import { graphEntriesOf } from './graphDocument';
import { consoleActions, getState, isQuickPreviewActive, selectedScene, useWorkbench } from './store';

type Description = { kind: 'idle' } | { kind: 'loading' } | { kind: 'stale'; reason: string }
  | { kind: 'ready'; target: PreviewQuickTarget; reply: PreviewQuickDescriptionReply & { data: PreviewQuickDescription } }
  | { kind: 'failed'; reason: string; reply: PreviewQuickDescriptionReply | null };
type ActiveReply = PreviewQuickStatusReply & { data: PreviewQuickStatus };
type ReadyStatus = PreviewQuickStatus & { stage: 'ready'; source: PreviewQuickSource; plan: PreviewQuickPlan } &
  ({ player: null } | { player: PreviewQuickPlayer });
type PictureStatus = ReadyStatus & { player: PreviewQuickPlayer };
type ReadyReply = PreviewQuickStatusReply & { data: ReadyStatus };
type Job = { kind: 'idle' }
  | { kind: 'starting' | 'starting-cancelled'; request: PreviewQuickRequest }
  | { kind: 'running' | 'cancelling'; request: PreviewQuickRequest; reply: ActiveReply }
  | { kind: 'ready'; request: PreviewQuickRequest; reply: ReadyReply }
  | { kind: 'settled'; request: PreviewQuickRequest; reply: PreviewQuickStatusReply }
  | { kind: 'failed' | 'cancel-failed'; request: PreviewQuickRequest; reply: ActiveReply | null; reason: string };
type QuickPlayback = { origin: number; startedAt: number };
type RetimeStatus = { kind: 'idle' } | { kind: 'pending'; jobId: PreviewQuickJobId }
  | { kind: 'failed'; jobId: PreviewQuickJobId; reason: string };

export interface QuickPreviewState {
  target: PreviewQuickTarget | null;
  description: Description;
  scheme: PreviewQuickInputSource | null;
  job: Job;
  // Host 静态推导的路线：作业状态一带计划就采用，不等播放器画面；画面准备失败时仍显示输入推出的 Timeline。
  route: { request: PreviewQuickRequest; plan: PreviewQuickPlan } | null;
  seconds: number;
  playback: QuickPlayback | null;
  picture: { frame: { value: PreviewQuickFrame; playback: QuickPlayback | null } | null; request: { kind: 'idle' } | { kind: 'pending'; target: PreviewQuickSeekRequest }
    | { kind: 'failed'; reason: string } };
  retime: RetimeStatus;
  outputDirectory: string;
  // 最近一次读到的入口目录：来源读取失败时入口下拉仍可用，作者能改选别的入口。
  documents: PreviewQuickDescription['documents'];
}

export const quickJobCancellable = (job: Job) => {
  if (job.kind === 'starting' || job.kind === 'running') return true;
  if (job.kind !== 'ready' && job.kind !== 'settled' && job.kind !== 'failed' && job.kind !== 'cancel-failed') return false;
  const status = job.reply?.data;
  return status != null && (!status.completed || status.cleanupErrors.length > 0 ||
    (status.stage === 'ready' && (status.player !== null || (status.plan !== null && status.plan.sourceType !== 'graphExecution'))));
};

const quickStageText: Record<string, string> = { planning: '正在生成', loading: '正在加载画面', ready: '画面就绪' };

export function quickJobProgress(job: Job): string | null {
  switch (job.kind) {
    case 'starting': return '正在提交';
    case 'starting-cancelled': return '等待作业身份以取消';
    case 'running': return `${quickStageText[job.reply.data.stage] ?? job.reply.data.stage} · ${job.reply.data.samplesDone}/${job.reply.data.samplesTotal}`;
    case 'cancelling': return `取消与清理中 · ${job.reply.data.samplesDone}/${job.reply.data.samplesTotal}`;
    case 'idle':
    case 'ready':
    case 'settled':
    case 'failed':
    case 'cancel-failed': return null;
    default: { const unhandled: never = job; return unhandled; }
  }
}

// 作业失败的原因：本地失败或宿主已完成但回执失败（如播放器拒绝载入）。
export function quickJobFailure(job: Job): string | null {
  if (job.kind === 'failed' || job.kind === 'cancel-failed') return job.reason;
  if (job.kind !== 'settled' || job.reply.success) return null;
  return job.reply.message ?? job.reply.data?.error ?? job.reply.code ?? '快预览失败';
}

let descriptionController: AbortController | null = null;
let jobController: AbortController | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let playbackFrame: number | null = null;
interface PictureRequest {
  status: PictureStatus;
  target: PreviewQuickSeekRequest;
  playback: QuickPreviewState['playback'];
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | null;
  startedAt: number;
}
// 播放器已烘焙的时刻十几毫秒就回；超过这个时长仍未回的请求在等播放器烘焙到该时刻，让位给拖动的最新位置。
const PictureSupersedeMs = 100;
let pictureRequest: PictureRequest | null = null;
let supersedeTimer: ReturnType<typeof setTimeout> | null = null;

// 快预览画面只经桌面壳共享画面区传递：按快预览播放器的进程与画面尺寸建画面区并接给播放器，接好后才定位取帧；
// 播放器换进程（空闲释放后重开）时重新接入。
export const quickSurface = 'quick';
let surfaceTarget: { liveId: string; processId: number; ready: Promise<void> } | null = null;

function connectSurface(player: PreviewQuickPlayer): Promise<void> {
  if (!sharedSurfaceAvailable) return Promise.reject(new Error('快预览画面经桌面壳共享画面区显示，请在桌面壳中打开工作台'));
  const processId = player.processId;
  if (processId === null) return Promise.reject(new Error('快预览播放器进程尚未就绪，无法接入共享画面区'));
  if (surfaceTarget?.liveId === player.liveId && surfaceTarget.processId === processId) return surfaceTarget.ready;
  const { liveId, width, height } = player;
  const ready = (async () => {
    const { handle, bytes } = await shareSurface(quickSurface, width, height, processId);
    const result = await playerApi.command(liveId,
      { type: 'surface', commandId: crypto.randomUUID(), surfaceHandle: handle, surfaceBytes: bytes, width, height });
    if (result.stage !== 'applied') throw new Error(`快预览播放器未接入共享画面区：${result.ack?.error ?? result.stage}`);
  })();
  const target = surfaceTarget = { liveId, processId, ready };
  ready.catch(() => { if (surfaceTarget === target) surfaceTarget = null; });
  return ready;
}
const current = () => getState().quickPreview;
const set = (patch: Partial<QuickPreviewState>) => useWorkbench.setState(state => ({ quickPreview: { ...state.quickPreview, ...patch } }));
export function quickTargetKey(target: PreviewQuickTarget | null) {
  const root = target?.root;
  const publication = target?.scenePublication;
  return JSON.stringify([target?.scenePath, publication?.path, publication?.revision,
    root?.kind, root == null ? null : quickAuthoringKey(root.authoring)]);
}

export const quickAuthoringKey = (target: PreviewQuickAuthoringTarget) => JSON.stringify([target.documentPath, target.entry]);

// 快档跟随当前内容：来源过期即重读，来源与方案就绪后按同一来源与方案修订推导一次；失败不自动重试同一身份。
let followTimer: ReturnType<typeof setTimeout> | null = null;
let autoAttempt: string | null = null;
const requestKey = (request: Pick<PreviewQuickRequest, 'target' | 'sourceRevision' | 'input'>) =>
  JSON.stringify([quickTargetKey(request.target), request.sourceRevision, quickInputSourceKey(request.input.source), request.input.revision]);

// 已读来源后网页编辑内容变化：不再先读来源，直接按当前内容推导一次，来源描述随作业状态交回。
let contentFollow = false;
let followAttempt: unknown = null;

function followContent() {
  followTimer = null;
  if (sourceUnavailableReason() !== null) return;
  const description = current().description.kind;
  if (description === 'idle' || description === 'stale') { contentFollow = false; void quickPreview.readSource(); return; }
  // 来源描述还停在旧编辑内容（跟随作业被撤下、未交回修订）：仍按当前内容跟随，不能拿旧修订推导；同一内容只跟随一次。
  const state = current();
  const root = state.target?.root ?? null;
  const behind = state.description.kind === 'ready' && root !== null && state.description.target.root !== root;
  if (contentFollow || behind) {
    const job = state.job.kind;
    // 原作业正在提交或清理：作业状态变化会再排一次跟随。
    if (description !== 'ready' || job === 'starting' || job === 'starting-cancelled' || job === 'cancelling') return;
    if (!contentFollow && followAttempt === root) return;
    contentFollow = false;
    followAttempt = root;
    void quickPreview.start(true).catch(error => consoleActions.error('快预览', error));
    return;
  }
  const prepared = preparation();
  if (prepared.kind !== 'ready' || requestKey({ target: prepared.target, sourceRevision: prepared.source.revision,
    input: { source: prepared.scheme.source, revision: prepared.scheme.revision } }) === autoAttempt) return;
  void quickPreview.start().catch(error => consoleActions.error('快预览', error));
}

function scheduleFollow() {
  if (followTimer !== null) clearTimeout(followTimer);
  followTimer = setTimeout(followContent, contentFollow ? 0 : 200);
}

export function quickInputSourceKey(source: PreviewQuickInputSource | null): string {
  return source?.kind === 'documentInput'
    ? JSON.stringify([source.kind, source.documentPath, source.inputId, source.schemeId])
    : JSON.stringify(source?.kind ?? null);
}

function findInputScheme(root: PreviewQuickDescription['root'], selection: PreviewQuickInputSource | null) {
  const key = quickInputSourceKey(selection);
  return root?.inputSchemes.find(item => quickInputSourceKey(item.source) === key);
}

export function quickDocumentRevisions(source: PreviewQuickDescription['source'], root: PreviewQuickDescription['root'],
                                       selection: PreviewQuickInputSource | null) {
  const revisions = new Map(source?.documents.map(document => [document.documentPath, document.savedRevision] as const));
  const scheme = findInputScheme(root, selection)?.source;
  const input = scheme?.kind === 'rootDefaults' ? root?.defaultInput : scheme;
  if (input != null) revisions.set(input.documentPath, input.savedRevision);
  return revisions;
}

function currentGraphEntry(target: PreviewQuickAuthoringTarget): PreviewQuickAuthoringTarget {
  const { entry, documentPath } = target;
  if (entry.kind !== 'graphEntry' || useAuthoring.getState().target?.documentPath !== documentPath) return target;
  const graph = currentDocument(authoringRootFiles.graph);
  if (graph === null) return target;
  const entries = graphEntriesOf(graph);
  const first = entries[0];
  return first === undefined || entries.some(candidate => candidate.entryId === entry.entryId) ? target
    : { ...target, entry: { ...entry, entryId: first.entryId } };
}

function defaultRoot(catalog: PreviewQuickDescription): PreviewQuickAuthoringTarget | null {
  const source = selectedSource();
  if (source.kind === 'unavailable') return null;
  const view = useAuthoring.getState();
  const active = view.target;
  if (source.kind === 'authoring' && active !== null) {
    const draft = view.documents[active.documentPath];
    if (draft?.revision === null && draft.draftPreviewEntry !== undefined)
      return { documentPath: active.documentPath, savedRevision: '', entry: draft.draftPreviewEntry };
  }
  const choices = catalog.documents.flatMap(document => document.entries.map(choice => ({ document, choice })));
  const owned = source.kind === 'timeline'
    ? choices.filter(item => item.choice.entry.kind === 'timeline' && item.choice.entry.timelineId === source.timeline.content.timeline)
    : choices.filter(item => active !== null && item.document.documentPath === authoringTargetKey(active));
  const matches = source.kind === 'timeline' ? owned : owned.filter(item => item.choice.isDefault);
  return matches.length !== 1 ? null
    : { documentPath: matches[0].document.documentPath, savedRevision: matches[0].document.savedRevision, entry: matches[0].choice.entry };
}

function selectedSource(workbench = getState()) {
  if (workbench.host?.quickAuthoring === true) return { kind: 'authoring' } as const;
  const sources = workbench.sources;
  const selection = workbench.contentSelection;
  if (sources === null || selection === null) return { kind: 'unavailable', reason: '先在顶部选择正式场景或 Timeline' } as const;
  if (selection.kind === 'timeline') {
    const timeline = sources.timelines.find(item => item.content.package === selection.package);
    return timeline === undefined ? { kind: 'unavailable', reason: '所选 Timeline 发布记录已不在来源目录中' } as const
      : { kind: 'timeline', timeline } as const;
  }
  const publication = selectedScene(workbench);
  if (publication === undefined) return { kind: 'unavailable', reason: '所选场景发布记录已不在来源目录中' } as const;
  const scene = sources.quickScenes.find(item => item.publication.path === publication.path && item.publication.revision === publication.revision);
  if (scene === undefined) return { kind: 'unavailable', reason: '所选场景发布记录没有对应修订的 Unity 场景资产身份，请重新读取来源目录' } as const;
  return { kind: 'scene', scene } as const;
}

function selectionKey(workbench = getState()) {
  const source = selectedSource(workbench);
  return JSON.stringify(source.kind === 'timeline' ? [source.kind, source.timeline.content, source.timeline.scene]
    : source.kind === 'scene' ? [source.kind, source.scene] : source);
}
function matchesEditingView(request: AuthoringEditingView, current: AuthoringEditingView,
                            description: PreviewQuickDescription | null, selection: PreviewQuickInputSource | null) {
  const { reads: requested, ...requestInputs } = request;
  const { reads, ...currentInputs } = current;
  if (JSON.stringify(requestInputs) !== JSON.stringify(currentInputs)) return false;
  const observed = new Map(reads.map(read => [read.documentPath, read.revision]));
  if (requested.some(read => observed.get(read.documentPath) !== read.revision)) return false;
  if (requested.length === reads.length) return true;
  const captured = quickDocumentRevisions(description?.source ?? null, description?.root ?? null, selection);
  for (const read of requested) captured.delete(read.documentPath);
  return reads.every(read => {
    const revision = captured.get(read.documentPath);
    return revision === undefined || revision === read.revision;
  });
}

function sourceUnavailableReason(): string | null {
  const workbench = getState();
  if (!isQuickPreviewActive(workbench)) return '先选择快预览档位';
  const mode = workbench.host?.modes.find(item => item.id === 'quick');
  if (!mode?.available) return mode?.reason ?? '宿主尚未声明快预览能力';
  const source = selectedSource(workbench);
  return source.kind === 'unavailable' ? source.reason : null;
}

function selectedRequest(request: PreviewQuickRequest): boolean {
  const state = current();
  if (!isQuickPreviewActive(getState()) || state.description.kind !== 'ready') return false;
  if ((state.job.kind === 'starting-cancelled' || state.job.kind === 'cancelling' || state.job.kind === 'cancel-failed') && state.job.request === request) return false;
  const description = state.description.reply.data;
  const source = description.source;
  if (source === null) return false;
  const scheme = findInputScheme(description.root, state.scheme);
  // 跟随当前内容的请求在宿主交回修订前只核对目标、编辑内容与方案身份。
  const following = request.sourceRevision === null;
  return state.target?.root === request.target.root &&
    (following || source.revision === request.sourceRevision && JSON.stringify(source.authoring) === JSON.stringify(request.target.root.authoring)) &&
    scheme !== undefined && quickInputSourceKey(scheme.source) === quickInputSourceKey(request.input.source) &&
    (following || scheme.revision === request.input.revision) && description.scenePath === request.target.scenePath;
}

// 跟随作业带回计划后换成带实际修订的请求继续，网页来源描述同步为宿主同一次捕获的结果。
function resolveFollow(request: PreviewQuickRequest, reply: PreviewQuickStatusReply): PreviewQuickRequest {
  const status = reply.data;
  if (request.sourceRevision !== null || !status?.plan || status.source === null || status.description === null) return request;
  const resolved: PreviewQuickRequest = { ...request, sourceRevision: status.source.revision,
    input: { source: status.plan.input, revision: status.plan.inputSchemeRevision } };
  const selected = selectedRequest(request);
  const job = current().job;
  if (job.kind !== 'idle') set({ job: { ...job, request: resolved } as Job });
  if (selected) {
    autoAttempt = requestKey(resolved);
    const directory = new Map(current().documents.map(document => [document.documentPath, document]));
    for (const document of status.description.documents) directory.set(document.documentPath, document);
    const documents = [...directory.values()];
    const data = { ...status.description, documents };
    set({ description: { kind: 'ready', target: request.target,
      reply: { success: true, pending: false, code: null, message: null, data, rawJson: reply.rawJson } },
      documents, scheme: status.plan.input });
  }
  return resolved;
}

function ownsRequest(request: PreviewQuickRequest) {
  const job = current().job;
  return job.kind !== 'idle' && job.request === request;
}

function stopPoll() {
  if (pollTimer !== null) clearTimeout(pollTimer);
  pollTimer = null;
  jobController?.abort();
  jobController = null;
}

function schedulePoll(request: PreviewQuickRequest) {
  // 状态读取由宿主等到阶段变化再答复，答复后立即接着读。
  pollTimer = setTimeout(() => { pollTimer = null; void readJob(request, false); }, 0);
}

function receiveFrame(frame: PreviewQuickFrame | null, status: ReadyStatus, requestId: string, seconds: number) {
  if (frame === null) throw new Error('原快预览未返回本次时间请求的实际画面');
  if (frame.jobId !== status.jobId || frame.requestId !== requestId || frame.sourceRevision !== status.source.revision ||
    frame.inputRevision !== status.plan.inputRevision || frame.requestedSeconds !== seconds)
    throw new Error('快预览画面的作业、来源、输入或时间请求身份与当前请求不一致');
  return frame;
}

function abortPictureRequest() {
  const request = pictureRequest;
  pictureRequest = null;
  if (request !== null) {
    if (request.timer !== null) clearTimeout(request.timer);
    request.controller.abort();
  }
}

function clearPicture() {
  abortPictureRequest();
  const picture = current().picture;
  if (picture.frame !== null || picture.request.kind !== 'idle') set({ picture: { frame: null, request: { kind: 'idle' } } });
}

function pictureRequestCurrent(request: PictureRequest) {
  const state = current();
  return currentPictureStatus() === request.status &&
    (state.seconds === request.target.seconds || request.playback !== null && state.playback === request.playback);
}

function requestPicture(force = false) {
  const state = current();
  const status = currentPictureStatus();
  if (status === null) { clearPicture(); return; }
  if (pictureRequest !== null) {
    if (pictureRequestCurrent(pictureRequest)) return;
    const wait = pictureRequest.startedAt + PictureSupersedeMs - performance.now();
    if (wait > 0) {
      supersedeTimer ??= setTimeout(() => { supersedeTimer = null; requestPicture(); }, wait);
      return;
    }
    if (pictureRequest.timer !== null) clearTimeout(pictureRequest.timer);
    pictureRequest.controller.abort();
    pictureRequest = null;
    force = true;
  }
  if (!force && state.picture.frame?.value.requestedSeconds === state.seconds) return;
  const target: PreviewQuickSeekRequest = { requestId: crypto.randomUUID(), sourceRevision: status.source.revision,
    inputRevision: status.plan.inputRevision, seconds: state.seconds };
  const request: PictureRequest = { status, target, playback: state.playback, controller: new AbortController(), timer: null,
    startedAt: performance.now() };
  pictureRequest = request;
  set({ picture: { ...state.picture, request: { kind: 'pending', target } } });
  void readPicture(request, true);
}

async function readPicture(request: PictureRequest, submit: boolean) {
  if (pictureRequest !== request) return;
  if (!pictureRequestCurrent(request)) { pictureRequest = null; requestPicture(true); return; }
  try {
    if (submit) {
      await connectSurface(request.status.player);
      if (pictureRequest !== request || request.controller.signal.aborted) return;
    }
    const reply = await (submit ? previewApi.seekQuick(request.status.jobId, request.target, request.controller.signal)
      : previewApi.quickStatus(request.status.jobId, request.controller.signal));
    if (pictureRequest !== request || request.controller.signal.aborted) return;
    // 拖动中目标已经移走：画面仍属当前作业就先采用画出，再按最新位置继续取帧，画面边拖边跟。
    if (currentPictureStatus() !== request.status) { pictureRequest = null; requestPicture(true); return; }
    if (!reply.success && !pictureRequestCurrent(request)) { pictureRequest = null; requestPicture(true); return; }
    if (!reply.success) throw new Error(reply.message ?? reply.code ?? reply.data?.error ?? '快预览取帧失败');
    if (reply.pending) {
      request.timer = setTimeout(() => { request.timer = null; void readPicture(request, false); }, 500);
      return;
    }
    const frame = receiveFrame(reply.data === null ? null : reply.data.frame, request.status, request.target.requestId, request.target.seconds);
    set({ picture: { frame: { value: frame, playback: request.playback }, request: { kind: 'idle' } } });
    pictureRequest = null;
    requestPicture();
  } catch (error) {
    if (pictureRequest !== request || request.controller.signal.aborted) return;
    if (!pictureRequestCurrent(request)) { pictureRequest = null; requestPicture(true); return; }
    quickPreview.pause();
    const reason = error instanceof Error ? error.message : String(error);
    set({ picture: { frame: null, request: { kind: 'failed', reason } } });
    pictureRequest = null;
    consoleActions.error('快预览画面', error);
  }
}

// 候选串行提交，等待期间只留最新一次。只有播放器画面需要在候选结束后按同一时刻补烘。
type RetimeTarget = { jobId: PreviewQuickJobId; documentId: string; clips: ClipTimeRaw[]; key: string };
let retimeLatest: RetimeTarget | null = null;
let retimeSent: RetimeTarget | null = null;
let retimeBusy = false;

function showRetimeFailure(jobId: PreviewQuickJobId, reason: string) {
  set({ retime: { kind: 'failed', jobId, reason } });
}

async function sendRetime() {
  retimeBusy = true;
  let shown = false;
  try {
    while (retimeLatest !== null && retimeLatest !== retimeSent) {
      const target = retimeLatest;
      const job = currentReadyJob();
      if (job === null || job.reply.data.jobId !== target.jobId) break;
      const status = job.reply.data;
      if (status.player !== null) abortPictureRequest();
      retimeSent = target;
      const request: PreviewQuickRetimeRequest = { requestId: crypto.randomUUID(), sourceRevision: status.source.revision,
        inputRevision: status.plan.inputRevision, seconds: current().seconds, timelineId: target.documentId, clips: target.clips };
      const latest = () => retimeLatest === target && currentReadyJob() === job;
      try {
        const reply = await previewApi.retimeQuick(status.jobId, request);
        if (!latest()) continue;
        if (!reply.success) {
          const reason = reply.message ?? reply.data?.error ?? reply.code ?? '宿主未采用片段时间';
          showRetimeFailure(status.jobId, reason);
          consoleActions.log('warn', '快预览', reason, reply.rawJson);
          continue;
        }
        if (!isReadyReply(reply)) throw new Error('片段改时回执缺少已就绪的预览路线');
        const frame = status.player === null ? null : receiveFrame(reply.data.frame, status, request.requestId, request.seconds);
        set({ ...quickRouteUpdate(job.request, reply.data.plan), job: { ...job, reply }, retime: { kind: 'idle' },
          ...(frame === null ? {} : { picture: { frame: { value: frame, playback: null }, request: { kind: 'idle' } } }) });
        shown = frame !== null;
      } catch (error) {
        if (!latest()) continue;
        showRetimeFailure(status.jobId, error instanceof Error ? error.message : String(error));
        consoleActions.error('快预览片段时间', error);
      }
    }
    if (shown) requestPicture(true);
  } finally {
    retimeBusy = false;
  }
}

function isReadyReply(reply: PreviewQuickStatusReply): reply is ReadyReply {
  const status = reply.data;
  return reply.success && status?.stage === 'ready' && status.plan !== null && status.source !== null;
}

function accept(request: PreviewQuickRequest, reply: PreviewQuickStatusReply, cancelling: boolean) {
  if (!ownsRequest(request)) return;
  if (contentFollow && !cancelling && current().target?.root !== request.target.root) {
    set({ job: { kind: 'idle' } });
    return;
  }
  request = resolveFollow(request, reply);
  const status = reply.data;
  if (status?.plan && (status.source?.revision !== request.sourceRevision ||
    JSON.stringify(status.plan.input) !== JSON.stringify(request.input.source) || status.plan.inputSchemeRevision !== request.input.revision)) {
    const reason = '宿主计划的来源或输入方案修订与本次请求不一致，未采用该结果';
    set({ job: { kind: cancelling ? 'cancel-failed' : 'failed', request, reply: { ...reply, data: status }, reason } });
    consoleActions.log('error', '快预览', reason, reply.rawJson);
    return;
  }
  if (status?.plan && selectedRequest(request) && current().route?.request !== request)
    set(quickRouteUpdate(request, status.plan));
  if (status !== null && !status.completed && reply.pending) {
    set({ job: { kind: cancelling || status.cancellationRequested ? 'cancelling' : 'running', request, reply: { ...reply, data: status } } });
    if (!selectedRequest(request) && !cancelling && !status.cancellationRequested) void quickPreview.cancel();
    else schedulePoll(request);
  } else if (status !== null && !status.completed) {
    set({ job: { kind: cancelling ? 'cancel-failed' : 'failed', request, reply: { ...reply, data: status }, reason: reply.message ?? status.error ?? '作业未完成，状态读取未获推进回执' } });
  } else {
    const selected = selectedRequest(request) && !cancelling && !status?.cancellationRequested;
    if (cancelling && status !== null && status.cleanupErrors.length > 0) {
      set({ job: { kind: 'cancel-failed', request, reply: { ...reply, data: status }, reason: status.cleanupErrors.join('\n') } });
    } else if (selected && isReadyReply(reply)) {
      set({ job: { kind: 'ready', request, reply }, retime: { kind: 'idle' },
        picture: { frame: null, request: { kind: 'idle' } } });
    } else set({ job: selected ? { kind: 'settled', request, reply } : { kind: 'idle' } });
  }
  if (!reply.success && !(cancelling && status?.stage === 'cancelled' && status.cleanupErrors.length === 0))
    consoleActions.log('error', '快预览', `${reply.code ?? ''} ${reply.message ?? status?.error ?? '快预览失败'}`.trim(), reply.rawJson);
  // 跟随作业在交回计划前失败（读取、编译或输入方案不再成立）：重新读取来源，由来源描述给出当前可选内容。
  const after = current().job;
  if (request.sourceRevision === null && !cancelling && after.kind !== 'idle' && after.request === request &&
    (after.kind === 'failed' || after.kind === 'settled' && !reply.success))
    quickPreview.invalidate(quickJobFailure(after) ?? '按当前内容生成失败，重新读取来源');
}

async function readJob(request: PreviewQuickRequest, cancel: boolean) {
  const job = current().job;
  if (!ownsRequest(request) || !('reply' in job) || job.reply?.data == null) return;
  const receipt = { ...job.reply, data: job.reply.data };
  const status = receipt.data;
  stopPoll();
  const controller = jobController = new AbortController();
  const cancelling = cancel || job.kind === 'cancelling' || job.kind === 'cancel-failed';
  if (cancel) set({ job: { kind: 'cancelling', request, reply: receipt } });
  try {
    const reply = await (cancel ? previewApi.cancelQuick(status.jobId, controller.signal)
      : previewApi.quickStatus(status.jobId, controller.signal, status.stage));
    if (controller.signal.aborted) return;
    accept(request, reply, cancelling);
  } catch (error) {
    if (controller.signal.aborted || !ownsRequest(request)) return;
    consoleActions.error('快预览', error);
    set({ job: { kind: cancelling ? 'cancel-failed' : 'failed', request, reply: receipt, reason: error instanceof Error ? error.message : String(error) } });
  }
}

function invalidateJob() {
  const job = current().job;
  if (job.kind === 'idle') return;
  // 只有失败的身份不自动重试；因内容变化被撤下的作业不算尝试过，读完来源后照常自动重新生成。
  if (job.kind !== 'failed' && job.kind !== 'cancel-failed') autoAttempt = null;
  if (quickJobCancellable(job)) void quickPreview.cancel();
  else if (job.kind === 'ready' || job.kind === 'settled' || job.kind === 'failed' || job.kind === 'cancel-failed') set({ job: { kind: 'idle' } });
}

export function quickPlan() {
  return current().route?.plan ?? null;
}

export function quickRouteStale() {
  const state = current();
  return state.route !== null && (state.description.kind !== 'ready' || state.target?.root !== state.route.request.target.root);
}

export function quickPlanStale() {
  const state = current();
  return state.route !== null && (quickRouteStale() || !isQuickPreviewActive(getState()) ||
    state.job.kind === 'idle' || state.job.request !== state.route.request);
}

function currentReadyJob() {
  const { job, route } = current();
  return job.kind === 'ready' && route !== null && !quickPlanStale() ? job : null;
}

function currentPictureStatus(): PictureStatus | null {
  const status = currentReadyJob()?.reply.data;
  return status?.player != null ? status : null;
}

export const quickPictureJobId = () => currentPictureStatus()?.jobId ?? null;

export function quickBounds(plan: PreviewQuickPlan) {
  return plan.segments.reduce((range, segment) => ({ first: Math.min(range.first, segment.start), last: Math.max(range.last, segment.end) }),
    { first: plan.clock.origin, last: plan.clock.origin + plan.duration });
}

function positionInRoute(plan: PreviewQuickPlan, seconds: number) {
  const { first, last } = quickBounds(plan);
  return Math.max(first, Math.min(last, seconds));
}

function quickRouteUpdate(request: PreviewQuickRequest, plan: PreviewQuickPlan) {
  const state = current();
  const seconds = positionInRoute(plan, state.seconds);
  return { route: { request, plan }, seconds,
    playback: state.playback !== null && seconds !== state.seconds ? { origin: seconds, startedAt: performance.now() } : state.playback };
}

function playbackReason() {
  return quickPlan() === null ? '预览尚未生成' : quickPlanStale() ? '内容已变化，正在按当前内容与输入重新生成' : null;
}

function advancePlayback(now: number) {
  playbackFrame = null;
  const playback = current().playback;
  const plan = quickPlan();
  if (playback === null || plan === null) return;
  const end = quickBounds(plan).last;
  const seconds = Math.min(end, playback.origin + (now - playback.startedAt) / 1000);
  set({ seconds });
  if (seconds === end) quickPreview.pause();
  else playbackFrame = requestAnimationFrame(advancePlayback);
}

// supersede：发起新作业时由宿主取消并等完原作业，原作业不挡本次准备。
function preparation(supersede = false) {
  const workbench = getState();
  const mode = workbench.host?.modes.find(item => item.id === 'quick');
  if (!isQuickPreviewActive(workbench)) return { kind: 'unavailable', reason: '先选择快预览档位' } as const;
  if (!mode?.available) return { kind: 'unavailable', reason: mode?.reason ?? '宿主尚未声明快预览能力' } as const;
  const state = workbench.quickPreview;
  if (state.description.kind !== 'ready') return { kind: 'unavailable', reason: state.description.kind === 'failed' || state.description.kind === 'stale'
    ? state.description.reason : state.description.kind === 'loading' ? '正在读取来源与输入方案' : '先读取快预览来源' } as const;
  const target = state.target;
  if (target === null || target.root === null) return { kind: 'unavailable', reason: '选择作者文档和入口图或 Timeline' } as const;
  const data = state.description.reply.data;
  if (data.source === null || data.root === null) return { kind: 'unavailable', reason: '宿主没有返回当前根的来源与输入方案' } as const;
  const scheme = findInputScheme(data.root, state.scheme);
  if (scheme === undefined) return { kind: 'unavailable', reason: '选择宿主提供的输入方案' } as const;
  if (!supersede && (state.job.kind === 'starting' || state.job.kind === 'starting-cancelled' || state.job.kind === 'running' ||
    state.job.kind === 'cancelling' || ((state.job.kind === 'failed' || state.job.kind === 'cancel-failed') && quickJobCancellable(state.job))))
    return { kind: 'unavailable', reason: state.job.kind === 'cancelling' || state.job.kind === 'starting-cancelled'
      ? '正在取消原作业，等待清理结束' : '原作业尚未结束，请先完成或取消' } as const;
  const directory = state.outputDirectory || workbench.sources?.runDirectory || '';
  if (workbench.host?.player.available && !/^D:[\\/]/i.test(directory))
    return { kind: 'unavailable', reason: '快预览输出目录须明确位于 D 盘' } as const;
  return { kind: 'ready', target: { ...target, root: target.root }, source: data.source, scheme, directory } as const;
}

export const quickPreview = {
  sourceUnavailableReason,
  playbackReason,
  pause() {
    if (playbackFrame !== null) cancelAnimationFrame(playbackFrame);
    playbackFrame = null;
    set({ playback: null });
  },
  toggle() {
    if (current().playback !== null) { quickPreview.pause(); return; }
    const plan = quickPlan();
    if (plan === null || quickPlanStale()) return;
    const bounds = quickBounds(plan);
    const origin = current().seconds >= bounds.last ? bounds.first : current().seconds;
    set({ seconds: origin, playback: { origin, startedAt: performance.now() } });
    playbackFrame = requestAnimationFrame(advancePlayback);
  },
  step(direction: -1 | 1) {
    const plan = quickPlan();
    if (plan === null || quickPlanStale()) return;
    quickPreview.pause();
    const bounds = quickBounds(plan);
    const boundaries = [...new Set([bounds.first, bounds.last, ...plan.segments.flatMap(segment => [segment.start, segment.end])])].sort((a, b) => a - b);
    const seconds = current().seconds;
    const target = direction < 0 ? boundaries.filter(time => time < seconds).at(-1) : boundaries.find(time => time > seconds);
    if (target !== undefined) quickPreview.seek(target);
  },
  async readSource(authoring?: PreviewQuickAuthoringTarget) {
    const reason = sourceUnavailableReason();
    const source = selectedSource();
    if (reason !== null || source.kind === 'unavailable') return;
    descriptionController?.abort();
    const controller = descriptionController = new AbortController();
    const scope = selectionKey();
    const previousRoot = current().target?.root;
    let chosen = authoring ?? previousRoot?.authoring ?? null;
    let target: PreviewQuickTarget = source.kind === 'scene'
      ? { scenePath: source.scene.scenePath, scenePublication: source.scene.publication, root: null }
      : { scenePath: source.kind === 'timeline' ? source.timeline.scene.path : null, root: null };
    set({ description: { kind: 'loading' } });
    invalidateJob();
    try {
      if (chosen === null) {
        const catalog = await previewApi.describeQuick(target, controller.signal);
        if (controller.signal.aborted || scope !== selectionKey()) return;
        if (!catalog.success || catalog.data === null) {
          set({ description: { kind: 'failed', reply: catalog, reason: catalog.message ?? catalog.code ?? '读取场景作者文档目录失败' } });
          consoleActions.log('error', '快预览', catalog.message ?? catalog.code ?? '读取场景作者文档目录失败', catalog.rawJson);
          return;
        }
        set({ documents: catalog.data.documents });
        chosen = defaultRoot(catalog.data);
        if (chosen === null) {
          set({ target, description: { kind: 'ready', target, reply: { ...catalog, data: catalog.data } }, scheme: null });
          return;
        }
      }
      if (useAuthoring.getState().documents[chosen.documentPath] === undefined) {
        if (await authoringActions.open(authoringOwner(chosen.documentPath)) !== 'opened')
          throw new Error('未能打开所选预览入口的作者文档，具体原因见作者读取记录');
        if (controller.signal.aborted || scope !== selectionKey()) return;
      }
      chosen = currentGraphEntry(chosen);
      const document = useAuthoring.getState().documents[chosen.documentPath];
      target = { ...target, root: document === undefined
        ? { kind: 'authoringDocument', authoring: chosen }
        : { kind: 'webEditingView', authoring: { ...chosen, savedRevision: document.revision ?? '' }, editingView: authoringActions.editingView() } };
      if (quickTargetKey(target) !== quickTargetKey(current().target)) set({ route: null, seconds: 0 });
      set({ target });
      const reply = await previewApi.describeQuick(target, controller.signal);
      if (controller.signal.aborted) return;
      const data = reply.data;
      const selected = current().scheme ?? data?.root?.currentInputScheme ?? null;
      if (scope !== selectionKey() || (target.root?.kind === 'webEditingView' &&
        !matchesEditingView(target.root.editingView, authoringActions.editingView(), data, selected))) {
        quickPreview.invalidate('来源或网页编辑内容已变化，请重新读取');
        return;
      }
      if (!reply.success || data === null) {
        set({ description: { kind: 'failed', reply, reason: reply.message ?? reply.code ?? '读取快预览来源失败' } });
        consoleActions.log('error', '快预览', reply.message ?? reply.code ?? '读取快预览来源失败', reply.rawJson);
        invalidateJob();
        return;
      }
      const offered = findInputScheme(data.root, selected);
      set({ description: { kind: 'ready', target, reply: { ...reply, data } }, documents: data.documents, scheme: offered?.source ?? selected });
      const job = current().job;
      if (job.kind !== 'idle' && !selectedRequest(job.request)) invalidateJob();
    } catch (error) {
      if (controller.signal.aborted) return;
      consoleActions.error('快预览', error);
      set({ description: { kind: 'failed', reply: null, reason: error instanceof Error ? error.message : String(error) } });
      invalidateJob();
    }
  },
  selectScheme(scheme: PreviewQuickInputSource) {
    set({ scheme, route: null, seconds: 0 });
    invalidateJob();
  },
  // 手动重推：清掉失败记忆，来源可用时直接推导，否则先重读来源。
  rederive() {
    autoAttempt = null;
    if (current().description.kind === 'ready') scheduleFollow();
    else void quickPreview.readSource();
  },
  outputDirectory(outputDirectory: string) { set({ outputDirectory }); },
  unavailableReason(): string | null {
    const result = preparation();
    return result.kind === 'ready' ? null : result.reason;
  },
  // follow：按当前网页编辑内容直接推导，不先读来源；两个修订留空，由宿主同一次捕获交回。
  async start(follow = false) {
    const prepared = preparation(true);
    if (prepared.kind === 'unavailable') throw new Error(prepared.reason);
    // 宿主接受新作业时先取消并等完旧作业，网页不再另发取消、等它的回执。
    if (quickJobCancellable(current().job)) {
      quickPreview.pause();
      clearPicture();
    }
    const request: PreviewQuickRequest = {
      mode: 'quick', target: prepared.target, sourceRevision: follow ? null : prepared.source.revision,
      input: { source: prepared.scheme.source, revision: follow ? null : prepared.scheme.revision },
      initialSeconds: current().seconds,
      outputDirectory: `${prepared.directory.replace(/[\\/]$/, '')}/quick-preview/${crypto.randomUUID()}`,
    };
    autoAttempt = requestKey(request);
    stopPoll();
    set({ job: { kind: 'starting', request } });
    const page = new AbortController();
    const leavePage = () => page.abort();
    const releasePage = () => window.removeEventListener('pagehide', leavePage);
    window.addEventListener('pagehide', leavePage, { once: true });
    try {
      const { reply, finished } = await previewApi.planQuick(request, page.signal);
      void finished.then(releasePage, error => {
        releasePage();
        if (!page.signal.aborted) consoleActions.error('快预览连接', error);
      });
      if (!ownsRequest(request)) { page.abort(); return; }
      const cancelling = current().job.kind === 'starting-cancelled';
      if (cancelling && reply.success && reply.data !== null) {
        set({ job: { kind: 'cancelling', request, reply: { ...reply, data: reply.data } } });
        await readJob(request, true);
      } else accept(request, reply, cancelling);
    } catch (error) {
      const leftPage = page.signal.aborted;
      page.abort();
      releasePage();
      if (leftPage || !ownsRequest(request)) return;
      consoleActions.error('快预览', error);
      set({ job: { kind: current().job.kind === 'starting-cancelled' ? 'cancel-failed' : 'failed', request, reply: null, reason: error instanceof Error ? error.message : String(error) } });
    }
  },
  async cancel() {
    quickPreview.pause();
    clearPicture();
    const job = current().job;
    if (job.kind === 'starting') { set({ job: { kind: 'starting-cancelled', request: job.request } }); return; }
    if (job.kind !== 'cancelling' && 'reply' in job) await readJob(job.request, true);
  },
  async readStatus() {
    const job = current().job;
    if (job.kind === 'failed' && job.reply?.data) await readJob(job.request, false);
  },
  seek(seconds: number) {
    const plan = quickPlan();
    if (plan === null) return;
    const value = positionInRoute(plan, seconds);
    set({ seconds: value, playback: current().playback === null ? null : { origin: value, startedAt: performance.now() } });
    requestPicture();
  },
  retryPicture() { requestPicture(true); },
  retime(documentId: string, clips: ClipTimeRaw[]) {
    const job = currentReadyJob();
    if (job === null || job.reply.data.plan.sourceType === 'graphExecution') return false;
    const { retime } = current();
    const { jobId } = job.reply.data;
    const key = JSON.stringify([documentId, clips]);
    if (retimeLatest?.jobId === jobId && retimeLatest.key === key) return true;
    retimeLatest = { jobId, documentId, clips, key };
    if (retime.kind !== 'pending' || retime.jobId !== jobId) set({ retime: { kind: 'pending', jobId } });
    if (!retimeBusy) void sendRetime();
    return true;
  },
  invalidate(reason: string) {
    autoAttempt = null;
    contentFollow = false;
    descriptionController?.abort();
    set({ description: { kind: 'stale', reason } });
    invalidateJob();
  },
  clearTarget(reason: string) {
    set({ target: null, route: null, seconds: 0 });
    quickPreview.invalidate(reason);
  },
};

window.addEventListener('pageshow', event => {
  const state = getState();
  if (!event.persisted || !isQuickPreviewActive(state) || state.quickPreview.target === null) return;
  stopPoll();
  set({ job: { kind: 'idle' } });
  quickPreview.invalidate('返回工作台后重新生成快预览');
});

useWorkbench.subscribe((state, previous) => {
  if (state.quickPreview.playback !== null && quickPlanStale()) quickPreview.pause();
  const quick = state.quickPreview, before = previous.quickPreview;
  if (quickPlanStale()) clearPicture();
  else if ((quick.job !== before.job && quick.job.kind === 'ready' && quick.job.reply.data.player !== null) ||
    quick.seconds !== before.seconds || quick.playback !== before.playback) requestPicture();
  const contentChanged = selectionKey(state) !== selectionKey(previous);
  const active = isQuickPreviewActive(state);
  const activeChanged = active !== isQuickPreviewActive(previous);
  if (activeChanged || contentChanged) {
    if (state.quickPreview.target !== null) {
      if (contentChanged) quickPreview.clearTarget('场景来源已变化，请重新读取');
      else if (active) quickPreview.invalidate('预览档位已变化，请重新读取');
      else invalidateJob();
    }
  }
  if (active && (activeChanged || contentChanged || state.host !== previous.host ||
    quick.description !== before.description || quick.job !== before.job || quick.scheme !== before.scheme || quick.target !== before.target))
    scheduleFollow();
});

// 作者切换文档后，快预览跟随：打开的文档在快预览目录里、当前入口属于别的文档时改用它的默认入口。
// 切换时来源还在读取则等描述就绪再判断一次；新建草稿可使用宿主在创建时给出的入口。
let followPending = false;
function followActiveDocument(): boolean {
  const state = current();
  const active = useAuthoring.getState().target;
  if (state.description.kind !== 'ready') return false;
  followPending = false;
  if (active === null || state.target === null) return false;
  const key = authoringTargetKey(active);
  if (state.target.root?.authoring.documentPath === key) return false;
  const selected = defaultRoot(state.description.reply.data);
  if (selected?.documentPath !== key) return false;
  set({ target: { ...state.target, root: null }, route: null, seconds: 0 });
  void quickPreview.readSource(selected);
  return true;
}

useWorkbench.subscribe((state, previous) => {
  if (followPending && state.quickPreview.description !== previous.quickPreview.description) followActiveDocument();
});

useAuthoring.subscribe((authoring, previous) => {
  // 入口文档被删除：丢掉旧入口，避免重新读取时把已删除的文档再打开；随后跟随新的当前文档。
  const removedRoot = current().target?.root?.authoring.documentPath;
  if (removedRoot !== undefined && authoring.directory !== previous.directory && authoring.directory !== null
      && previous.directory?.some(document => document.documentPath === removedRoot)
      && !authoring.directory.some(document => document.documentPath === removedRoot)) {
    set({ target: { ...current().target!, root: null }, route: null, seconds: 0 });
    followPending = true;
    void quickPreview.readSource();
    return;
  }
  if (authoring.target !== previous.target) followPending = true;
  if (followPending && followActiveDocument()) return;
  const state = current();
  const chosen = state.target?.root?.authoring;
  if (isQuickPreviewActive(getState()) && chosen?.entry.kind === 'graphEntry' &&
    authoring.documents[chosen.documentPath]?.version !== previous.documents[chosen.documentPath]?.version) {
    const next = currentGraphEntry(chosen);
    if (next !== chosen) {
      void quickPreview.readSource(next);
      return;
    }
  }
  if (state.description.kind === 'loading') return;
  if (state.target !== null && state.target.root === null && state.description.kind === 'ready' && authoring.documents !== previous.documents) {
    const chosen = defaultRoot(state.description.reply.data);
    if (chosen !== null) void quickPreview.readSource(chosen);
    return;
  }
  const target = state.target;
  const root = target?.root;
  if (target === null || root?.kind !== 'webEditingView' || authoring.documents === previous.documents) return;
  const owners = Object.entries(authoring.documents);
  const changed = owners.length !== Object.keys(previous.documents).length || owners.some(([key, owner]) => {
    const before = previous.documents[key];
    return before === undefined || before.revision !== owner.revision || before.version !== owner.version;
  });
  if (!changed) return;
  const document = authoring.documents[root.authoring.documentPath];
  if (document !== undefined && state.description.kind === 'ready') {
    const editingView = authoringActions.editingView();
    const savedRevision = document.revision ?? '';
    if (root.authoring.savedRevision === savedRevision &&
      matchesEditingView(root.editingView, editingView, state.description.reply.data, state.scheme)) return;
    if (state.scheme !== null) {
      contentFollow = true;
      set({ target: { ...target, root: { ...root, authoring: { ...root.authoring, savedRevision }, editingView } } });
      return;
    }
  }
  quickPreview.invalidate('网页编辑内容或作者来源已变化，请重新读取');
});
