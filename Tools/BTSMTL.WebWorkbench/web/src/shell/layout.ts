import type {
  AddPanelPositionOptions, DockviewApi, DockviewGroupPanel, IDockviewPanel, PopoutWindowFailure, SerializedDockview,
} from 'dockview-react';
import { canUsePlayerView, consoleActions, getState, layoutActions } from '../state/store';
import { nullable, object, optional, text, tuple } from '../api/playerRecords';
import { graphKey } from '../state/graphModel';
import { instanceNumber, instanceTitle, panelInfo, panelTypeOf, type PanelType } from './panelTypes';
import { guardNativeBehavior } from './nativeBehavior';

// 布局：保存、恢复、默认布局、按类型打开与多开、拆出窗口（D3、D12）。

const storageKey = 'btsmtl.workbench.layout';
const source = 'layout';
const inspectorWidth = 372;
const projectWidth = 280;

let api: DockviewApi | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

interface Saved {
  layout: SerializedDockview;
  graphSelectionVersion?: 1;
  // 1：Project 已从画面组移到画面左侧的独立一栏。
  projectColumnVersion?: 1;
  // 1：导航来源带页签栈（trail）；之前保存的来源没有页签栈，读入时清掉。
  navigationVersion?: 1;
}

function clearNavigationOrigins(layout: SerializedDockview) {
  for (const panel of Object.values(layout.panels))
    if (panel.params && 'origin' in panel.params) panel.params = { ...panel.params, origin: null };
}

const readRevisionGraphKey = tuple(text, text, text, text);
const readGraphSelections = object({ graph: optional(nullable(text)), pin: optional(nullable(object({ graph: text }))),
  viewport: optional(nullable(object({ view: text }))) });

function migrateGraphSelections(layout: SerializedDockview) {
  const migrate = (value: string) => {
    const [actorId, programId, , id] = readRevisionGraphKey(JSON.parse(value), '保存的作者图身份');
    return graphKey({ actorId, programId, id });
  };
  for (const panel of Object.values(layout.panels)) {
    if (panel.contentComponent !== 'graph') continue;
    const { graph, pin, viewport } = readGraphSelections(panel.params ?? {}, '保存的节点图面板');
    const separator = viewport?.view.lastIndexOf('|');
    panel.params = { ...panel.params,
      ...(graph === undefined ? {} : { graph: graph === null ? null : migrate(graph) }),
      ...(pin === undefined ? {} : { pin: pin === null ? null : { ...panel.params?.pin, graph: migrate(pin.graph) } }),
      ...(viewport === undefined ? {} : { viewport: viewport === null ? null : { ...panel.params?.viewport,
        view: `${migrate(viewport.view.slice(0, separator))}${viewport.view.slice(separator)}` } }) };
  }
}

function dock(): DockviewApi {
  if (!api) throw new Error('停靠外壳尚未就绪');
  return api;
}

function instances(type: PanelType): IDockviewPanel[] {
  return dock().panels
    .filter(panel => panelTypeOf(panel.id) === type)
    .sort((left, right) => instanceNumber(left.id) - instanceNumber(right.id));
}

function addInstance(type: PanelType, number: number, position: AddPanelPositionOptions | undefined, inactive = false) {
  return dock().addPanel({
    id: `${type}-${number}`,
    component: type,
    title: instanceTitle(type, number),
    position,
    inactive,
  });
}

function defaultPosition(type: PanelType): AddPanelPositionOptions | undefined {
  // 同组页签：按类型找默认所在组。
  for (const companion of panelInfo[type].companions) {
    const anchor = instances(companion)[0];
    if (anchor) return { referenceGroup: anchor.group, direction: 'within' };
  }
  if (type === 'graph' || type === 'resources') {
    const player = panelInfo.player.companions.map(item => instances(item)[0]).find(Boolean);
    if (player) return { referenceGroup: player.group, direction: type === 'graph' ? 'right' : 'left' };
  }
  switch (type) {
    case 'player': {
      const timeline = instances('timeline')[0];
      return timeline ? { referenceGroup: timeline.group, direction: 'above' } : undefined;
    }
    case 'inspector': return { direction: 'right' };
    case 'timeline': case 'query': case 'console': return { direction: 'below' };
    default: return undefined;
  }
}

// ── 默认布局（spec：画面、节点图、Timeline 同时可见，检查器纵贯右侧） ──

function buildDefault() {
  const dockview = dock();
  dockview.clear();
  const hasPlayer = canUsePlayerView(getState());
  const player = addInstance(hasPlayer ? 'player' : 'graph', 1, undefined);
  const timeline = addInstance('timeline', 1, { referencePanel: player, direction: 'below' });
  // 照 Unity：Project 单独一栏，选场景、文档时画面仍可见。
  const project = addInstance('resources', 1, { referencePanel: player, direction: 'left' });
  for (const type of ['query', 'console'] as const)
    addInstance(type, 1, { referencePanel: timeline, direction: 'within' }, true);
  const graph = hasPlayer ? addInstance('graph', 1, { referencePanel: player, direction: 'right' }) : player;
  const inspector = addInstance('inspector', 1, { direction: 'right' });
  player.api.setActive();
  timeline.api.setActive();
  graph.api.setActive();
  inspector.api.setActive();

  const size = () => {
    const width = dockview.width, height = dockview.height;
    if (!width || !height) return false;
    inspector.group.api.setSize({ width: inspectorWidth });
    project.group.api.setSize({ width: projectWidth });
    player.group.api.setSize({ height: Math.round(height * 0.43) });
    // 没有画面时节点图独占中间一栏，不与画面对半分。
    if (hasPlayer) player.group.api.setSize({ width: Math.round((width - inspectorWidth - projectWidth) * 0.5) });
    return true;
  };
  if (!size()) requestAnimationFrame(() => size());
}

// ── 保存与恢复 ──

// 旧布局把 Project 放在画面组里，看 Project 时画面被遮住；恢复时移到画面左侧，只迁移一次。
function separateProject() {
  const project = instances('resources')[0];
  const player = instances('player')[0];
  if (!project || !player || project.group !== player.group) return;
  project.api.moveTo({ group: dock().addGroup({ referenceGroup: player.group, direction: 'left' }) });
  project.group.api.setSize({ width: projectWidth });
  player.api.setActive();
}

// 已退役的面板：对比面板，以及并入 Project 与检查器的内容面板。
const retiredPanels = new Set(['compare', 'content', 'viewport', 'frames']);

function removeRetiredPanels(layout: SerializedDockview) {
  const removed = new Set(Object.values(layout.panels)
    .filter(panel => retiredPanels.has(panel.contentComponent ?? '') && panel.id.slice(0, panel.id.lastIndexOf('-')) === panel.contentComponent)
    .map(panel => panel.id));
  if (!removed.size) return;
  for (const id of removed) delete layout.panels[id];
  type Grid = SerializedDockview['grid'] & { maximizedNode?: { location: number[] } };
  type Node = Grid['root'];
  type Group = Exclude<Node['data'], Node[]>;
  const removedGroups = new Set<string>();
  const group = (value: Group): Group | null => {
    const views = value.views.filter(id => !removed.has(id));
    if (!views.length) { removedGroups.add(value.id); return null; }
    const result = { ...value, views };
    if (result.activeView && removed.has(result.activeView)) delete result.activeView;
    if (result.tabGroups) result.tabGroups = result.tabGroups
      .map(item => ({ ...item, panelIds: item.panelIds.filter(id => !removed.has(id)) }))
      .filter(item => item.panelIds.length);
    return result;
  };
  const node = (value: Node): Node | null => {
    if (Array.isArray(value.data)) {
      const data = value.data.flatMap(item => { const retained = node(item); return retained ? [retained] : []; });
      return data.length ? { ...value, data } : null;
    }
    const data = group(value.data);
    return data ? { ...value, data } : null;
  };
  const grid = (value: Grid): Grid | null => {
    let maximized = value.maximizedNode ? value.root : null;
    for (const index of value.maximizedNode?.location ?? [])
      maximized = maximized && Array.isArray(maximized.data) ? maximized.data[index] : null;
    const maximizedGroup = maximized && !Array.isArray(maximized.data) ? maximized.data.id : null;
    const root = node(value.root);
    if (!root) return null;
    const result = { ...value, root };
    if (maximizedGroup) {
      const find = (entry: Node, location: number[]): number[] | null => {
        if (!Array.isArray(entry.data)) return entry.data.id === maximizedGroup ? location : null;
        for (let index = 0; index < entry.data.length; index++) {
          const found = find(entry.data[index], [...location, index]);
          if (found) return found;
        }
        return null;
      };
      const location = find(root, []);
      if (location) result.maximizedNode = { location };
      else delete result.maximizedNode;
    }
    return result;
  };
  const main = grid(layout.grid);
  layout.grid = main ?? { ...layout.grid, root: { ...layout.grid.root, type: 'branch', data: [] } };
  const windows = <Window extends { data?: Group; grid?: Grid }>(items: Window[]): Window[] =>
    items.flatMap(item => {
      if (item.grid) { const retained = grid(item.grid); return retained ? [{ ...item, grid: retained }] : []; }
      if (item.data) { const retained = group(item.data); return retained ? [{ ...item, data: retained }] : []; }
      return [item];
    });
  if (layout.floatingGroups) layout.floatingGroups = windows(layout.floatingGroups);
  if (layout.popoutGroups) layout.popoutGroups = windows(layout.popoutGroups).map(item => {
    if (item.gridReferenceGroup && removedGroups.has(item.gridReferenceGroup)) delete item.gridReferenceGroup;
    return item;
  });
  if (layout.activeGroup && removedGroups.has(layout.activeGroup)) delete layout.activeGroup;
}

function readSaved(): { layout: SerializedDockview; projectColumn: boolean } | { reason: string } | null {
  const text = localStorage.getItem(storageKey);
  if (!text) return null;
  let saved: Saved;
  try {
    saved = JSON.parse(text) as Saved;
  } catch {
    return { reason: '保存的布局无法解析' };
  }
  if (!saved.layout?.panels) return { reason: '保存的布局缺少面板数据' };
  if (saved.graphSelectionVersion !== 1) {
    try {
      migrateGraphSelections(saved.layout);
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) };
    }
  }
  if (saved.navigationVersion !== 1) clearNavigationOrigins(saved.layout);
  removeRetiredPanels(saved.layout);
  const counts = new Map<PanelType, number>();
  for (const panel of Object.values(saved.layout.panels)) {
    const type = panelTypeOf(panel.id);
    if (!type || panel.contentComponent !== type) return { reason: `保存的布局引用了未知面板 ${panel.contentComponent ?? panel.id}` };
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  for (const [type, count] of counts)
    if (count > 1 && !panelInfo[type].multi) return { reason: `保存的布局中${panelInfo[type].title}出现了 ${count} 个` };
  return { layout: saved.layout, projectColumn: saved.projectColumnVersion === 1 };
}

function save() {
  saveTimer = null;
  if (!api) return;
  localStorage.setItem(storageKey, JSON.stringify({ layout: api.toJSON(), graphSelectionVersion: 1, projectColumnVersion: 1, navigationVersion: 1 } satisfies Saved));
}

export function requestLayoutSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 250);
}

function syncSlice() {
  if (!api) return;
  layoutActions.setOpenPanels(api.panels.map(panel => panel.id));
  layoutActions.setActivePanel(api.activePanel?.id ?? null);
}

const failureNames: Record<PopoutWindowFailure['reason'], string> = {
  'url-refused': '承载页地址被拒绝',
  blocked: '浏览器拦截了新窗口',
  unscriptable: '无法访问新窗口的页面',
  closed: '新窗口在加载完成前被关闭',
};
let popoutFailureLogged = false;

export function attachLayout(dockview: DockviewApi) {
  api = dockview;
  const saved = readSaved();
  if (saved && 'layout' in saved) {
    try {
      dockview.fromJSON(saved.layout);
      if (!saved.projectColumn) separateProject();
    } catch (error) {
      consoleActions.log('warn', source, '保存的布局无法恢复，已使用默认布局', error instanceof Error ? error.message : String(error));
      buildDefault();
    }
  } else {
    if (saved) consoleActions.log('warn', source, `${saved.reason}，已使用默认布局`);
    buildDefault();
  }
  if (!dockview.panels.length) buildDefault();
  syncSlice();
  requestLayoutSave();
  dockview.onDidLayoutChange(() => {
    requestLayoutSave();
    syncSlice();
    for (const group of dockview.groups) {
      const owner = group.element.ownerDocument.defaultView;
      if (owner) guardNativeBehavior(owner);
    }
  });
  dockview.onDidActivePanelChange(() => syncSlice());
  dockview.onDidOpenPopoutWindowFail(failure => {
    popoutFailureLogged = true;
    consoleActions.log('error', source, `独立窗口未打开：${failureNames[failure.reason]}`, failure.error?.message);
  });
}

export function syncPlayerPanels(available: boolean) {
  if (!api) return;
  // 宿主状态确定后才同步；补回画面时不抢激活，避免覆盖地址或用户选中的同组页签。
  if (available) {
    if (instances('player').length > 0) return;
    addInstance('player', 1, defaultPosition('player'), true);
  } else for (const panel of instances('player')) api.removePanel(panel);
}

export function resetLayout() {
  buildDefault();
  save();
  syncSlice();
}

export function focusGraphEditing() {
  const timeline = instances('timeline')[0];
  if (timeline !== undefined && timeline.group !== instances('graph')[0]?.group)
    timeline.group.api.setSize({ height: Math.min(160, Math.round(dock().height * 0.25)) });
}

export function openPanel(type: PanelType, panelId?: string): IDockviewPanel {
  const current = instances(type);
  const existing = panelId === undefined ? current[0] : current.find(panel => panel.id === panelId);
  if (panelId !== undefined && existing === undefined) throw new Error(`指定的${panelInfo[type].title}面板已关闭：${panelId}`);
  if (existing) {
    existing.api.setActive();
    return existing;
  }
  return addInstance(type, 1, defaultPosition(type));
}

// 可多开的类型新开一个实例，放在同类实例所在组。
export function openNewInstance(type: PanelType): IDockviewPanel {
  if (!panelInfo[type].multi) return openPanel(type);
  const current = instances(type);
  const number = current.reduce((max, panel) => Math.max(max, instanceNumber(panel.id)), 0) + 1;
  const anchor = current.at(-1);
  return addInstance(type, number, anchor ? { referenceGroup: anchor.group, direction: 'within' } : defaultPosition(type));
}

// 只在用户操作时调用；失败时面板留在原位并写入控制台。
export async function popoutGroup(group: DockviewGroupPanel) {
  popoutFailureLogged = false;
  const opened = await dock().addPopoutGroup(group, { popoutUrl: '/popout.html' });
  if (!opened && !popoutFailureLogged) consoleActions.log('error', source, '独立窗口未打开');
}

export function firstInstance(type: PanelType): IDockviewPanel | undefined {
  return api ? instances(type)[0] : undefined;
}

export function visiblePanels(): string[] {
  return api ? api.panels.filter(panel => panel.api.isVisible).map(panel => panel.id) : [];
}

export function finishAuthoringInputs() {
  const windows = new Set([window, ...api?.groups.map(group => group.api.getWindow()) ?? []]);
  for (const view of windows)
    view.document.querySelector<HTMLElement>('input:focus, textarea:focus, [contenteditable="true"]:focus')?.blur();
}

export function activePanelType(): PanelType | null {
  return api?.activePanel ? panelTypeOf(api.activePanel.id) : null;
}
