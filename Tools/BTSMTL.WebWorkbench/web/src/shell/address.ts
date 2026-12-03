import { authoringActions, useAuthoring } from '../state/authoring';
import { authoringOwner } from '../api/authoring';
import { session } from '../state/session';
import { canUsePlayerView, consoleActions, contentActions, contentSelectionKey, getState, previewContentChoices, resourceActions, selectionActions,
  useWorkbench, type Selection, type SelectionKind } from '../state/store';
import { activePanelType, openPanel } from './layout';
import { isPanelType } from './panelTypes';
import { setAddressPanel } from './readiness';
import { shellBridge } from './shellBridge';

// 地址同步（D8）：/?run=&frame=&select=&panel=，作者文档为 /?document=&select=，资源为 /?resource=&time=。
// 加载时恢复，状态变化时用 replaceState 回写。

const selectionKinds: SelectionKind[] = ['node', 'edge', 'clip', 'track', 'actor', 'resource', 'catalog', 'content', 'scene'];
const writeDelay = 200;

function parseSelection(text: string | null): Selection | null {
  if (!text) return null;
  const split = text.indexOf(':');
  const kind = text.slice(0, split) as SelectionKind;
  return split > 0 && selectionKinds.includes(kind) ? { kind, id: text.slice(split + 1) } : null;
}

const recentAddressKey = 'btsmtl.workbench.recent-address';
const rememberAddress = shellBridge !== null && location.search === '';
const initial = new URLSearchParams(rememberAddress ? localStorage.getItem(recentAddressKey) ?? '' : location.search);

export function isRestoringRunAddress() {
  return !restored && Boolean(initial.get('run'));
}

// 外壳就绪后激活地址指定的面板；没有打开的实例时在默认位置打开。
export function applyPanelAddress() {
  if (initial.get('resource')) {
    openPanel('inspector');
    setAddressPanel('inspector');
    return;
  }
  const panel = initial.get('panel');
  if (!panel || !isPanelType(panel)) return;
  if (panel === 'player') {
    const state = getState();
    if (state.hostAvailable !== null && !canUsePlayerView(state)) return;
  }
  openPanel(panel);
  setAddressPanel(panel);
}

// 宿主连接后恢复运行、帧、选中对象与资源。
export function applyStateAddress() {
  const state = getState();
  const restoreRun = state.runId === null && state.runSubmission === 'idle';
  const mode = restoreRun ? state.host?.modes.find(item => item.available && item.id === initial.get('mode')) : undefined;
  if (mode) contentActions.selectPreviewMode(mode.id);
  if (state.sources && initial.has('content')) {
    const content = previewContentChoices(state.sources).find(item => item.value === initial.get('content'));
    if (content) contentActions.selectContent(content.selection);
  }
  const run = initial.get('run');
  const documentPath = initial.get('document');
  if (restoreRun && run && canUsePlayerView(state)) {
    const frame = Number(initial.get('frame') ?? '0');
    session.selectRun(run, Number.isSafeInteger(frame) && frame >= 0 ? frame : 0);
    selectionActions.select(parseSelection(initial.get('select')));
  }
  if (documentPath !== null) {
    try {
      void authoringActions.open(authoringOwner(documentPath));
      selectionActions.select(parseSelection(initial.get('select')));
    } catch (error) { consoleActions.error('作者文档', error); }
  }
  const resource = initial.get('resource');
  if (resource) {
    const time = Number(initial.get('time') ?? '0');
    resourceActions.inspect(resource, Number.isFinite(time) && time >= 0 ? time : 0);
  }
  restored = true;
  if (!restoreRun) write();
  else if (rememberAddress) timer ??= setTimeout(write, writeDelay);
}

let restored = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function write() {
  timer = null;
  const state = getState();
  const params = new URLSearchParams();
  const target = useAuthoring.getState().target;
  if (state.runId) {
    params.set('run', state.runId);
    params.set('frame', String(state.frameIndex));
  }
  if (target) params.set('document', target.documentPath);
  if (state.previewMode !== null) params.set('mode', state.previewMode);
  const content = contentSelectionKey(state.contentSelection);
  if (content !== null) params.set('content', content);
  if (state.selection) params.set('select', `${state.selection.kind}:${state.selection.id}`);
  const panel = activePanelType();
  if (panel) params.set('panel', panel);
  if (state.identity && state.selection?.kind === 'resource' && state.selection.id === state.identity) {
    params.set('resource', state.identity);
    params.set('time', String(Number(state.time.toFixed(4))));
  }
  const search = params.toString();
  if (`?${search}` !== location.search) history.replaceState(null, '', search ? `?${search}` : location.pathname);
  if (rememberAddress) localStorage.setItem(recentAddressKey, search);
}

useWorkbench.subscribe((state, previous) => {
  if (!restored) return;
  if (state.runId !== previous.runId) {
    if (timer !== null) clearTimeout(timer);
    write();
    return;
  }
  if (state.frameIndex === previous.frameIndex && state.selection === previous.selection &&
    state.activePanel === previous.activePanel && state.identity === previous.identity && state.time === previous.time &&
    state.previewMode === previous.previewMode && state.contentSelection === previous.contentSelection) return;
  timer ??= setTimeout(write, writeDelay);
});

useAuthoring.subscribe((state, previous) => {
  if (restored && state.target !== previous.target) timer ??= setTimeout(write, writeDelay);
});
