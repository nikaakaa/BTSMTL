import '@xyflow/react/dist/base.css';
import type { Viewport } from '@xyflow/react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { PlayerJobId } from '../../api/playerRecords';
import type { ExecutionCall } from '../../api/types';
import { usePanelId, usePanelParams } from '../../shell/panel';
import { useFrameReport } from '../../shell/readiness';
import { focusGraphEditing } from '../../shell/layout';
import { authoringDocument, useAuthoring } from '../../state/authoring';
import { callKey, graphKey, graphName } from '../../state/graphModel';
import { projectActions } from '../../state/project';
import { consoleActions, useWorkbench, type GraphNavigationOrigin } from '../../state/store';
import { Empty, PanelBar } from '../../ui/blocks';
import { Button, Select } from '../../ui/controls';
import { DocumentCreationForm } from '../project/DocumentCreationForm';
import styles from './graph.module.css';

const GraphView = lazy(() => import('./GraphView').then(({ GraphView }) => ({ default: GraphView })));

export interface GraphPanelParams {
  graph: string | null;
  call: string | null;
  pin: { runId: PlayerJobId; graph: string; call: ExecutionCall } | null;
  caller: { runId: PlayerJobId; call: ExecutionCall } | null;
  origin: GraphNavigationOrigin | null;
  // 视图位置按所看的图与图实例保存。
  viewport: (Viewport & { view: string }) | null;
  values: boolean;
  observations: boolean;
  dim: boolean;
  relations: boolean;
  minimap: boolean;
  labels: 'brief' | 'all' | 'none';
}
const defaults: GraphPanelParams = {
  graph: null, call: null, pin: null, caller: null, origin: null, viewport: null, values: true, observations: true, dim: false, relations: false, minimap: false, labels: 'brief',
};

export function GraphPanel() {
  const canCreateGraph = useAuthoring(state => state.workspaceFeatures?.dataWorkspace != null &&
    state.workspaceFeatures.documentCreation && state.documentTypes.some(type => type.id === 'graph'));
  const opened = useAuthoring(useShallow(state => ({ target: state.target,
    loading: authoringDocument(state).loading, error: authoringDocument(state).documentError,
    graphs: authoringDocument(state).documentGraphs, programId: authoringDocument(state).programId })));
  const [params, setParams] = usePanelParams<GraphPanelParams>(defaults);
  const panelId = usePanelId();
  const request = useWorkbench(state => state.graphRequest);
  const handled = useRef<typeof request>(null);
  useEffect(() => {
    if (!request || request.panelId !== panelId || request === handled.current) return;
    handled.current = request;
    setParams({ graph: request.key, call: request.observation === null ? null : callKey(request.observation.call),
      pin: null,
      caller: request.caller, origin: request.origin, viewport: null });
  }, [request, panelId, setParams]);
  if (!opened.target) return canCreateGraph ? <CreateFirstGraph /> : <ReportEmpty text="选择要编辑的内容" />;
  if (opened.loading && opened.graphs === null) return <Empty text="读取中" />;
  if (opened.graphs === null) return <ReportEmpty text={opened.error ?? '正在读取作者图'} />;
  if (!opened.graphs.length) return <ReportEmpty text={opened.error ?? '此文档没有节点图'} />;
  const graphs = opened.graphs;
  const selected = params.graph === null ? graphs.find(graph => graph.id === opened.programId)
    : graphs.find(graph => graphKey(graph) === params.graph);
  if (selected === undefined) return <div className={styles.root}>
    <PanelBar><Select label="作者图" value={null} placeholder="选择作者图"
      options={graphs.map(graph => ({ value: graphKey(graph), label: `${graph.ownerName} · ${graphName(graph)}` }))}
      onChange={key => {
        const graph = graphs.find(item => graphKey(item) === key)!;
        void projectActions.openGraph(graph, undefined, { origin: null, observation: null, caller: null, panelId })
          .catch(reason => consoleActions.error('作者', reason));
      }} /></PanelBar>
    <ReportEmpty text={params.graph === null ? '当前文档没有声明根执行图，请选择要查看的作者图。'
      : '原先选择的图已不在当前作者文档中；原选择已保留，请明确选择要查看的作者图。'} />
  </div>;
  return <Suspense fallback={<Empty text="正在加载节点图" />}>
    <GraphView graphs={graphs} defaultGraph={selected} params={params} setParams={setParams} />
  </Suspense>;
}

function CreateFirstGraph() {
  const [creating, setCreating] = useState(false);
  useFrameReport('选择或新建图');
  return <div className={styles.newGraph}>
    {creating ? <DocumentCreationForm documentType="graph" onCancel={() => setCreating(false)} onCreated={focusGraphEditing} />
      : <Button onClick={() => setCreating(true)}>新建图</Button>}
  </div>;
}

function ReportEmpty({ text }: { text: string }) {
  useFrameReport(text);
  return <Empty text={text} />;
}
