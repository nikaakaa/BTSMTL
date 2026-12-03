import { ApiError } from '../api/http';
import { playerApi } from '../api/player';
import { previewApi } from '../api/preview';
import {
  newPlayerJobId, readPlayerJobId, readPlayerJobRequest,
  type PlayerCreationRequest, type PlayerJobId, type PlayerJobReceipt, type PlayerJobStage, type PlayerPreviewTarget, type PlayerSceneContent,
} from '../api/playerRecords';
import { archive } from './archive';
import {
  connectionActions, consoleActions, contentActions, getState, isCurrent, runActions, selectedPreviewScene, selectedScene, useWorkbench,
} from './store';
import { transport } from './transport';

const source = 'run';
const pendingRequestKey = 'btsmtl.preview.pending-player-job';
const heartbeatMilliseconds = 3000;
const pollMilliseconds = 500;

export type ArchivePreviewTarget = Omit<PlayerPreviewTarget, 'channels' | 'content'> & {
  channels: NonNullable<PlayerPreviewTarget['channels']>;
  content: Omit<PlayerSceneContent, 'source'> & { source: Exclude<PlayerSceneContent['source'], { kind: 'device' }> };
};

type RunPreparation = { kind: 'selection' } | {
  kind: 'adopted'; target: ArchivePreviewTarget; viewport: { width: number; height: number };
};

export const stageNames: Record<PlayerJobStage, string> = {
  queued: '排队中', running: '运行中', completed: '已封存', failed: '执行失败',
  cancelled: '已取消', rejected: '被拒绝', unavailable: '不可用',
};
export const runLabel = (job: PlayerJobReceipt) =>
  `${new Date(job.acceptedAt).toLocaleString()} · ${stageNames[job.stage]}`;

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let requestedFrame = 0;
let controller: AbortController | null = null;

function selectedStart(modeId = getState().previewMode) {
  const state = getState();
  if (!state.hostAvailable) return { kind: 'unavailable', reason: '宿主不可用' } as const;
  const mode = state.host?.modes.find(item => item.id === modeId);
  if (!mode) return { kind: 'unavailable', reason: '先选择预览档位' } as const;
  if (!mode.available || !mode.createsRun) return { kind: 'unavailable', reason: mode.reason } as const;
  const liveId = state.liveId;
  if (liveId === null) return { kind: 'unavailable', reason: '先选择一个 Player' } as const;
  if (!state.playerViewport) return { kind: 'unavailable', reason: '打开画面面板以确定本次画面尺寸' } as const;
  if (state.contentSelection?.kind === 'timeline')
    return { kind: 'unavailable', reason: '独立 Timeline 请通过画面面板载入预览' } as const;
  const scene = selectedPreviewScene(state);
  if (!scene) return { kind: 'unavailable', reason: '先选择内容' } as const;
  const selectedInput = state.inputSource;
  if (selectedInput === null) return { kind: 'unavailable', reason: '先选择输入来源' } as const;
  if (selectedInput.kind === 'recorded') {
    const replay = state.sources?.replays.find(item => item.id === selectedInput.id);
    if (!replay) return { kind: 'unavailable', reason: '输入来源已变化，请重新选择' } as const;
    return { kind: 'selected', mode: mode.id, liveId, scene, source: replay.source, viewport: state.playerViewport } as const;
  }
  if (!state.inputCatalog) return { kind: 'unavailable', reason: '先读取当前场景的输入方案' } as const;
  for (const player of state.inputCatalog.players) {
    if (!player.localPlans.length) return { kind: 'unavailable', reason: `${player.actorId} 没有可用的本地输入方案` } as const;
    if (!state.inputChoices.some(choice => choice.actorId === player.actorId))
      return { kind: 'unavailable', reason: `先为 ${player.actorId} 选择输入方案` } as const;
  }
  const limit = state.host!.inputLimit;
  if (state.localInputLimit === null) return { kind: 'unavailable', reason: `填写${limit.displayName}` } as const;
  return { kind: 'selected', mode: mode.id, liveId, scene, viewport: state.playerViewport,
    source: { kind: 'local', [limit.name]: state.localInputLimit, players: state.inputChoices } } as const;
}

function recordingRequest({ scene, source, viewport }: {
  scene: { path: string; revision: string }; source: PlayerSceneContent['source']; viewport: { width: number; height: number };
}): PlayerCreationRequest {
  return { requestId: newPlayerJobId(), projectParameters: { scene: scene.path, sceneRevision: scene.revision, source }, ...viewport };
}

async function refresh() {
  const [sources, jobs] = await Promise.all([previewApi.sources(),
    getState().host?.player.available ? playerApi.jobs() : Promise.resolve(null)]);
  contentActions.setSources(sources);
  runActions.setArchiveJobs(jobs?.items ?? []);
}

async function beat() {
  try {
    const host = await previewApi.host();
    connectionActions.setHost(host.available, host.description);
    if (host.description?.player.available) runActions.setArchiveJobs((await playerApi.jobs()).items);
    if (!getState().connected) {
      connectionActions.setConnected(true);
      consoleActions.log('info', 'connection', '宿主已重新连接');
    }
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

async function updateRun(jobId: PlayerJobId, generation: number, signal: AbortSignal) {
  clearPoll();
  try {
    const { receipt, archive: manifest } = await playerApi.job(jobId, signal);
    if (!isCurrent(generation)) return;
    runActions.setReceipt(generation, receipt);
    if (receipt.stage === 'queued' || receipt.stage === 'running') {
      pollTimer = setTimeout(() => void updateRun(receipt.jobId, generation, signal), pollMilliseconds);
      return;
    }
    if (receipt.stage !== 'completed') {
      const reason = receipt.error ?? stageNames[receipt.stage];
      const entryId = consoleActions.log(receipt.stage === 'failed' ? 'error' : 'warn', source, reason);
      const hasFrames = manifest !== null && manifest.frameCount > 0;
      runActions.setData(generation, {
        failure: { reason, entryId },
        ...(hasFrames ? {} : { routeAvailability: [{
          channel: 'frame-source', available: false, complete: false, reason: '本次作业未封存可回看的帧',
        }] }),
      });
      if (!hasFrames) return;
    }
    if (!getState().sealed) await archive.open(receipt.jobId, generation, requestedFrame);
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
    const selected = input.kind === 'selection' ? selectedStart() : {
      kind: 'adopted' as const, liveId: input.target.liveId, source: input.target.content.source, viewport: input.viewport,
      scene: { path: input.target.content.scene, revision: input.target.content.revision },
    };
    if (selected.kind === 'unavailable') throw new Error(selected.reason);
    const [options, playerBuildId] = await Promise.all([
      playerApi.creationOptions(recordingRequest(selected), signal),
      input.kind === 'adopted' ? Promise.resolve(input.target.playerBuildId)
        : playerApi.live(selected.liveId, signal).then(live => live.buildId),
    ]);
    const { frameRangeBasis, ...parameters } = options;
    consoleActions.log('info', source, frameRangeBasis);
    return readPlayerJobRequest({ ...parameters, playerBuildId,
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

  selectRun(id: string | null, frameIndex = 0) {
    clearPoll();
    controller?.abort();
    archive.cancel();
    requestedFrame = Math.max(0, Math.trunc(frameIndex));
    const jobId = id === null ? null : readPlayerJobId(id);
    const generation = runActions.selectRun(jobId);
    transport.reset();
    if (jobId) {
      controller = new AbortController();
      void updateRun(jobId, generation, controller.signal);
    }
    return generation;
  },

  canStart(): string | null {
    const selected = selectedStart();
    return selected.kind === 'unavailable' ? selected.reason : null;
  },

  captureRecording() {
    const selected = selectedStart();
    return selected.kind === 'unavailable' ? selected : { kind: selected.kind, creation: recordingRequest(selected) };
  },

  // “新建运行”按钮：按宿主声明的建运行档位检查，点下时把请求档位切过去，不要求先在顶栏选档。
  canStartNewRun(): string | null {
    const mode = getState().host?.modes.find(item => item.createsRun);
    if (!mode) return '宿主没有可新建运行的档位';
    const selected = selectedStart(mode.id);
    return selected.kind === 'unavailable' ? selected.reason : null;
  },

  async startNewRun() {
    const mode = getState().host?.modes.find(item => item.createsRun);
    if (mode && getState().previewMode !== mode.id) contentActions.selectPreviewMode(mode.id);
    await session.startRun();
  },

  async cancelRun(jobId: PlayerJobId) {
    try {
      const result = await playerApi.cancelJob(jobId);
      consoleActions.log(result.cancellationRequested ? 'info' : 'warn', source, result.reason, JSON.stringify(result));
    } catch (error) {
      consoleActions.error(source, error);
    }
  },

  async startRun() {
    const pending = sessionStorage.getItem(pendingRequestKey);
    let receipt: PlayerJobReceipt;
    try {
      const request = pending === null
        ? await session.prepareRun({ kind: 'selection' })
        : readPlayerJobRequest(JSON.parse(pending), 'pending-player-job');
      if (pending === null) sessionStorage.setItem(pendingRequestKey, JSON.stringify(request));
      receipt = await playerApi.startJob(request);
    } catch (error) {
      const entryId = consoleActions.error(source, error);
      if (entryId !== null) {
        if (!(error instanceof ApiError && error.status === 0)) sessionStorage.removeItem(pendingRequestKey);
        session.selectRun(null);
        runActions.setData(getState().generation, { failure: { reason: 'Player 作业未启动', entryId } });
      }
      return;
    }
    sessionStorage.removeItem(pendingRequestKey);
    runActions.setReceipt(session.selectRun(receipt.jobId), receipt);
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
      contentActions.setInputCatalog(scene.path, await previewApi.inputs(scene.path, scene.revision, signal));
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
