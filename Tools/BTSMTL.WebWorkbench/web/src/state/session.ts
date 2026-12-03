import { ApiError } from '../api/http';
import { playerApi } from '../api/player';
import { previewApi } from '../api/preview';
import type { SourceFile } from '../api/types';
import {
  newPlayerJobId, readPlayerJobId, readPlayerJobRequest,
  type PlayerCreationRequest, type PlayerJobId, type PlayerJobReceipt, type PlayerJobStage, type PlayerPreviewMode,
  type PlayerPreviewTarget, type PlayerSceneContent,
} from '../api/playerRecords';
import { archive, type ArchiveStart } from './archive';
import { localPlayerInputs } from './inputPlans';
import {
  canUsePlayerView, connectionActions, consoleActions, contentActions, getState, isCurrent, runActions, selectedPreviewScene, selectedScene, useWorkbench,
  type RunSubmission, type WorkbenchState,
} from './store';
import { transport } from './transport';

const source = 'run';
const pendingRequestKey = 'btsmtl.preview.pending-player-job';
const heartbeatMilliseconds = 3000;
const pollMilliseconds = 500;
export const runSubmittingLabel = '正在提交录制';

export type ArchivePreviewTarget = Omit<PlayerPreviewTarget, 'channels' | 'content'> & {
  channels: NonNullable<PlayerPreviewTarget['channels']>;
  content: Omit<PlayerSceneContent, 'source'> & { source: Exclude<PlayerSceneContent['source'], { kind: 'device' }> };
};

type Viewport = { width: number; height: number };
type RunPreparation = { kind: 'selection'; mode?: PlayerPreviewMode } | {
  kind: 'adopted'; target: ArchivePreviewTarget; viewport: Viewport | null;
};

export const stageNames: Record<PlayerJobStage, string> = {
  queued: '排队中', running: '运行中', completed: '已封存', failed: '执行失败',
  cancelled: '已取消', rejected: '被拒绝', unavailable: '不可用', interrupted: '已中断', unconfirmed: '终态未确认',
};
export const runStageName = (job: PlayerJobReceipt) => {
  if (job.cachedFrom !== null) return '复用档案';
  return job.stage === 'failed' && job.load?.stage === 'rejected' ? 'Player 拒绝采用' : stageNames[job.stage];
};

export const runLabel = (job: PlayerJobReceipt) =>
  `${new Date(job.acceptedAt).toLocaleString()} · ${runStageName(job)}`;

export function runReceiptDetails(job: PlayerJobReceipt): string {
  const lines = [`作业 ${job.jobId}`, `Player 构建 ${job.playerBuildId}`, runStageName(job)];
  const load = job.load;
  if (job.cachedFrom !== null) lines.push(`原录制作业 ${job.cachedFrom}`);
  else if (load?.stage === 'applied') {
    lines.push(load.content === null ? 'Player 已确认采用，回执未记录内容版本' : `已采用内容 ${load.content.revision}`);
  } else lines.push('Player 尚未确认采用内容');
  if (job.adoptedMode !== null) lines.push(`实际采用档位 ${job.adoptedMode}`);
  if (job.archivePath !== null) lines.push(`录制档案 ${job.archivePath}`);
  if (job.error !== null) lines.push(job.error);
  return [...lines, '', JSON.stringify(job, null, 2)].join('\n');
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let controller: AbortController | null = null;

function selectedStart(modeId?: PlayerPreviewMode, state = getState()) {
  const { host } = state;
  if (!state.hostAvailable || host === null) return { kind: 'unavailable', reason: '宿主不可用' } as const;
  const mode = host.modes.find(item => item.id === (modeId ?? state.previewMode));
  if (!mode) return { kind: 'unavailable', reason: '先选择预览档位' } as const;
  if (!mode.available || !mode.createsRun) return { kind: 'unavailable', reason: mode.reason } as const;
  if (!host.player.available) return { kind: 'unavailable', reason: host.player.reason ?? '当前没有可录制的 Player 构建' } as const;
  if (state.contentSelection?.kind === 'timeline')
    return { kind: 'unavailable', reason: '独立 Timeline 请通过画面面板载入预览' } as const;
  const scene = selectedPreviewScene(state);
  if (!scene) return { kind: 'unavailable', reason: '先选择内容' } as const;
  const selectedInput = state.inputSource;
  if (selectedInput === null) return { kind: 'unavailable', reason: '先选择输入来源' } as const;
  const playerBuildId = state.lives.find(live => live.liveId === state.liveId)?.buildId;
  const recording = { kind: 'selected', mode: mode.id, playerBuildId, scene, viewport: state.playerViewport } as const;
  if (selectedInput.kind === 'recorded') {
    const replay = state.sources?.replays.find(item => item.id === selectedInput.id);
    if (!replay) return { kind: 'unavailable', reason: '输入来源已变化，请重新选择' } as const;
    return { ...recording, source: replay.source };
  }
  if (!state.inputCatalog) return { kind: 'unavailable', reason: '先读取当前场景的输入方案' } as const;
  const inputs = localPlayerInputs(state.inputCatalog, state.inputSelections);
  if (inputs.kind === 'unavailable') return inputs;
  const limit = host.inputLimit;
  if (state.localInputLimit === null) return { kind: 'unavailable', reason: `填写${limit.displayName}` } as const;
  return { ...recording,
    source: { kind: 'local', [limit.name]: state.localInputLimit, players: inputs.players } } as const;
}

async function readSceneInputs(scene: SourceFile, signal?: AbortSignal) {
  const catalog = await previewApi.inputs(scene.path, scene.revision, signal);
  signal?.throwIfAborted();
  contentActions.setInputCatalog(scene.path, catalog);
  return catalog;
}

function recordingRequest({ scene, source, viewport }: {
  scene: { path: string; revision: string }; source: PlayerSceneContent['source']; viewport: Viewport | null;
}): PlayerCreationRequest {
  return { requestId: newPlayerJobId(), projectParameters: { scene: scene.path, sceneRevision: scene.revision, source }, ...viewport };
}

async function refresh() {
  const [sources, jobs] = await Promise.all([previewApi.sources(),
    canUsePlayerView(getState()) ? playerApi.jobs() : Promise.resolve(null)]);
  contentActions.setSources(sources);
  runActions.setArchiveJobs(jobs?.items ?? []);
}

async function beat() {
  try {
    const host = await previewApi.host();
    const wasConnected = getState().connected;
    connectionActions.setHost(host.available, host.description);
    if (host.description?.player.available || (!wasConnected && host.description?.archiveAvailable))
      runActions.setArchiveJobs((await playerApi.jobs()).items);
    if (!wasConnected)
      consoleActions.log('info', 'connection', '宿主已重新连接');
  } catch (error) {
    if (getState().connected) {
      connectionActions.setConnected(false, error instanceof Error ? error.message : String(error));
      consoleActions.error('connection', error);
    }
  }
}

function clearPoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

async function updateRun(jobId: PlayerJobId, generation: number, signal: AbortSignal, start: ArchiveStart) {
  clearPoll();
  try {
    const { receipt, archive: manifest } = await playerApi.job(jobId, signal);
    if (!isCurrent(generation)) return;
    runActions.setReceipt(generation, receipt);
    if (receipt.stage === 'queued' || receipt.stage === 'running') {
      pollTimer = setTimeout(() => void updateRun(receipt.jobId, generation, signal, start), pollMilliseconds);
      return;
    }
    if (receipt.stage !== 'completed') {
      const reason = receipt.error ?? runStageName(receipt);
      const entryId = consoleActions.log(receipt.stage === 'failed' ? 'error' : 'warn', source, reason, runReceiptDetails(receipt));
      const hasFrames = manifest !== null && manifest.frameCount > 0;
      runActions.setData(generation, {
        failure: { reason, entryId },
        ...(hasFrames ? {} : { routeAvailability: [{
          channel: 'frame-source', available: false, complete: false, reason: '本次作业未封存可回看的帧',
        }] }),
      });
      if (!hasFrames) return;
    }
    if (!getState().sealed) await archive.open(receipt.jobId, generation, start);
  } catch (error) {
    if (!isCurrent(generation)) return;
    const entryId = consoleActions.error(source, error);
    if (entryId !== null) runActions.setData(generation, { failure: { reason: 'Player 作业读取失败', entryId } });
  }
}

useWorkbench.subscribe((state, previous) => {
  if (state.selectedCurves !== previous.selectedCurves) archive.loadCurves();
  if (state.frameIndex !== previous.frameIndex || state.runId !== previous.runId ||
    state.summary?.frameCount !== previous.summary?.frameCount) archive.loadFrame();
});

export const session = {
  async prepareRun(input: RunPreparation, signal?: AbortSignal) {
    const state = getState();
    const inputScene = input.kind === 'selection' && state.inputSource?.kind === 'local' ? selectedScene(state) : undefined;
    const selectionState = inputScene === undefined ? state : { ...state, inputCatalog: await readSceneInputs(inputScene, signal) };
    const selected = input.kind === 'selection' ? selectedStart(input.mode, selectionState) : {
      kind: 'adopted' as const, playerBuildId: input.target.playerBuildId, source: input.target.content.source, viewport: input.viewport,
      scene: { path: input.target.content.scene, revision: input.target.content.revision },
    };
    if (selected.kind === 'unavailable') throw new Error(selected.reason);
    const { frameRangeBasis, ...parameters } = await playerApi.creationOptions(recordingRequest(selected), selected.playerBuildId, signal);
    consoleActions.log('info', source, frameRangeBasis);
    return readPlayerJobRequest({ ...parameters,
      mode: selected.kind === 'selected' ? selected.mode : parameters.mode,
      channels: input.kind === 'adopted' ? input.target.channels : parameters.channels });
  },

  async connect() {
    try {
      const host = await previewApi.host();
      connectionActions.setHost(host.available, host.description);
      if (!host.available) {
        consoleActions.log('warn', 'connection', '当前工作台未接入运行宿主');
        return;
      }
      const description = host.description!;
      if (description.player.available)
        void playerApi.images().then(images => connectionActions.setImages(images.description),
          error => consoleActions.error('connection', error));
      else if (description.modes.some(mode => mode.id === 'real'))
        consoleActions.log('warn', 'connection', description.player.reason!);
      await refresh();
    } catch (error) {
      connectionActions.setConnected(false, error instanceof Error ? error.message : String(error));
      consoleActions.error('connection', error);
    }
    heartbeat ??= setInterval(() => void beat(), heartbeatMilliseconds);
    if (getState().host?.player.available && sessionStorage.getItem(pendingRequestKey)) await session.startRun();
  },

  refresh: () => refresh().catch(error => consoleActions.error(source, error)),

  selectPreviewMode(mode: PlayerPreviewMode) {
    contentActions.selectPreviewMode(mode);
    if (getState().runId !== null) session.selectRun(null);
  },

  selectRun(id: string | null, start: ArchiveStart = 0) {
    clearPoll();
    controller?.abort();
    archive.cancel();
    const jobId = id === null ? null : readPlayerJobId(id);
    const generation = runActions.selectRun(jobId);
    transport.reset();
    if (jobId) {
      controller = new AbortController();
      const initialFrame = start === 'first-image' ? start : Math.max(0, Math.trunc(start));
      void updateRun(jobId, generation, controller.signal, initialFrame);
    }
    return generation;
  },

  canStart(): string | null {
    const selected = selectedStart();
    return selected.kind === 'unavailable' ? selected.reason : null;
  },

  captureRecording() {
    const selected = selectedStart();
    return selected.kind === 'unavailable' ? selected : {
      kind: selected.kind, job: { playerBuildId: selected.playerBuildId, creation: recordingRequest(selected) },
    };
  },

  // “新建运行”按宿主声明的录制档位检查，收到作业后进入对应的回看。
  canStartNewRun(state = getState()): string | null {
    if (state.runSubmission === 'submitting') return runSubmittingLabel;
    if (state.runSubmission === 'unconfirmed') return '请先在「运行」确认原录制提交';
    const mode = state.host?.modes.find(item => item.createsRun);
    if (!mode) return '宿主没有可新建运行的档位';
    const selected = selectedStart(mode.id, state);
    return selected.kind === 'unavailable' ? selected.reason : null;
  },

  runSubmissionAction(state: WorkbenchState) {
    if (state.runSubmission === 'unconfirmed')
      return { label: '确认录制提交', blocked: null, hint: '用本次作业身份确认原请求的受理结果' };
    const blocked = session.canStartNewRun(state);
    return { label: '新建运行', blocked, hint: blocked ?? '按当前场景和输入方案运行一次并录制' };
  },

  async startNewRun() {
    const mode = getState().host?.modes.find(item => item.createsRun);
    await session.startRun(mode?.id);
  },

  async cancelRun(jobId: PlayerJobId) {
    try {
      const result = await playerApi.cancelJob(jobId);
      consoleActions.log(result.cancellationRequested ? 'info' : 'warn', source, result.reason, JSON.stringify(result));
    } catch (error) {
      consoleActions.error(source, error);
    }
  },

  async startRun(mode?: PlayerPreviewMode) {
    if (getState().runSubmission === 'submitting') return;
    runActions.setSubmission('submitting');
    let next: RunSubmission = 'idle';
    try {
      let receipt: PlayerJobReceipt;
      try {
        const pending = sessionStorage.getItem(pendingRequestKey);
        const request = pending === null
          ? await session.prepareRun({ kind: 'selection', mode })
          : readPlayerJobRequest(JSON.parse(pending), 'pending-player-job');
        if (pending === null) sessionStorage.setItem(pendingRequestKey, JSON.stringify(request));
        receipt = await playerApi.startJob(request);
      } catch (error) {
        const unconfirmed = error instanceof ApiError && error.status === 0 && sessionStorage.getItem(pendingRequestKey) !== null;
        if (unconfirmed) next = 'unconfirmed';
        else sessionStorage.removeItem(pendingRequestKey);
        const entryId = consoleActions.error(source, error);
        if (entryId !== null) {
          const generation = unconfirmed ? getState().generation : session.selectRun(null);
          const reason = error instanceof Error ? error.message : String(error);
          const result = unconfirmed ? 'Player 作业受理结果未确认' : 'Player 作业未启动';
          runActions.setData(generation, { failure: { reason: `${result} · ${reason}`, entryId } });
        }
        return;
      }
      runActions.setReceipt(session.selectRun(receipt.jobId, 'first-image'), receipt);
      if (receipt.request.mode !== null) contentActions.selectPreviewMode(receipt.request.mode);
      sessionStorage.removeItem(pendingRequestKey);
    } finally {
      runActions.setSubmission(next);
    }
  },

  async loadInputs(signal?: AbortSignal): Promise<number | null> {
    const scene = selectedScene(getState());
    if (!scene) return null;
    const current = () => {
      const selected = selectedScene(getState());
      return selected?.path === scene.path && selected.revision === scene.revision;
    };
    useWorkbench.setState({ inputCatalogReading: true, inputCatalogFailure: null });
    let failure: number | null = null;
    try {
      await readSceneInputs(scene, signal);
    } catch (error) {
      failure = consoleActions.error('content', error);
    }
    if (current() && !signal?.aborted) useWorkbench.setState({ inputCatalogReading: false, inputCatalogFailure: failure });
    return failure;
  },
};

// 选定场景或其修订变化后自动读取一次输入声明，换场景时放弃上一次读取；失败后由界面的重新读取按钮重试。
let inputsController: AbortController | null = null;
let inputsKey: string | null = null;
useWorkbench.subscribe((state, previous) => {
  if (state.contentSelection === previous.contentSelection && state.sources === previous.sources) return;
  const scene = selectedScene(state);
  const key = scene ? `${scene.path}\n${scene.revision}` : null;
  if (key === inputsKey) return;
  inputsKey = key;
  inputsController?.abort();
  inputsController = null;
  if (!scene) {
    useWorkbench.setState({ inputCatalogReading: false });
    return;
  }
  inputsController = new AbortController();
  void session.loadInputs(inputsController.signal);
});
