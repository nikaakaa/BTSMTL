import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { authoringApi, type ReferenceChoice } from '../../api/authoring';
import { adapterCatalogCache, useAdapterCatalog } from '../../state/adapterCatalog';
import { catalogEntryKey, projectCatalogItems } from '../../state/projectTree';
import { CatalogDetails } from '../project/CatalogDetails';
import { AnimationPreview } from '../project/AnimationPreview';
import type { AuthorTimeline, Availability, ExecutionCall, Field, Frame, GraphDefinition, HostRecord, RouteFrame } from '../../api/types';
import { usePanelParams } from '../../shell/panel';
import {
  findGraphNode, graphKey, graphLeafName, graphName, graphRecords, isNodeOccurrence, navigationTrail,
  isPortSample, nodeReferences, nodeName, compareSequence, callKey, callOwnerLabel, routeObservation, singleCall, matchesDocumentCall, documentObservationNotice, type DocumentObservationBinding,
  type NodeNavigationTarget,
} from '../../state/graphModel';
import {
  applyTimelineEdits, authoringActions, authoringDocument, findEditedGraph, graphPath, ownsAuthoringGraph, useAuthoring, useAuthorTimelines, useCurrentDocument, useInputSchemes, useAuthoringElements, useDocumentGraphHierarchy, useDocumentObservationBinding, useTimelineObservationBinding,
} from '../../state/authoring';
import { edgeGraphSlots, edgeStep, slotLabel } from '../../state/graphAuthoring';
import { documentElementKey, projectActions } from '../../state/project';
import { graphItemDescription, projectContents } from '../../state/projectContents';
import { authoringFileReference, type ReferenceCatalog } from '../../state/referenceSelection';
import { useAnimationLibrary } from '../../state/resources';
import type { JsonObject } from '../../state/skillJson';
import { consoleActions, contentSelectionKey, previewContentChoices, selectionActions, useWorkbench, type Selection, type SelectionSlice } from '../../state/store';
import { SceneDetails } from './SceneInspector';
import { clipGraph, clipKind, clipRangeLabel, findTimelineClip, findTimelineMarker, findTimelineTrack, markerTimeLabel, timelineObservationNotice, trackKind } from '../../state/timelineModel';
import { transport } from '../../state/transport';
import { useInputObservation } from '../../state/inputModel';
import { Empty, Fold, IdentityFold } from '../../ui/blocks';
import { Button, FieldLabel, NumberInput, ObjectField, Tip } from '../../ui/controls';
import { ErrorLine } from '../../ui/ErrorLine';
import { TrackIcon } from '../timeline/icons';
import { BlackboardFields, ClipFields, DocumentFields, InputClipFields, InputPlanFields, NodeFields, OwnedGraphRow, SlottedGraphs, StepFields, TrackFields, TransitionFields } from './FieldEditors';
import { NodeObservation } from './NodeObservation';
import { ReferencePicker } from './ReferencePicker';
import { DocumentDetails } from '../project/DocumentDetails';
import { workbenchExtensions } from '../../extensions';
import styles from './inspector.module.css';

// 检查器（D7，照 Unity Inspector）：对象头写所选对象的名字与所在位置，右上角是锁；
// 每个对象一栏自身的序列化字段，引用（节点图、条件图等）作为同栏的对象字段；运行记录只在有运行时附在后面。
// 不选中时显示文档本身。锁定的实例固定显示锁定对象；身份、修订与哈希只放底部调试信息折叠。

interface Params {
  locked: Selection | null;
}

// 对象头右上角的锁：toggle 为 null 时没有可锁定的对象。
const LockContext = createContext<{ locked: boolean; toggle: (() => void) | null }>({ locked: false, toggle: null });

export function InspectorPanel() {
  const [params, setParams] = usePanelParams<Params>({ locked: null });
  const selection = useWorkbench(state => state.selection);
  const target = useAuthoring(state => state.target);
  const shown = params.locked ?? selection;
  const unlock = () => setParams({ locked: null });
  const lock = {
    locked: !!params.locked,
    toggle: params.locked ? unlock : selection ? () => setParams({ locked: selection }) : null,
  };
  // 动画资源不属于文档，没有打开文档时同样可检查。
  const content = shown?.kind === 'resource' ? <ResourceInspector key={shown.id} identity={shown.id} />
    : shown?.kind === 'catalog' ? <CatalogInspector key={shown.id} id={shown.id} />
    : shown?.kind === 'scene' ? <SceneInspector />
    : !target ? <Empty text="选择要编辑的内容" />
      : shown ? <Content key={`${target.documentPath}:${shown.kind}:${shown.id}`} shown={shown} locked={!!params.locked} unlock={unlock} />
        : <DocumentSummary />;
  return (
    <div className={styles.root}>
      <LockContext.Provider value={lock}>
        <div className={styles.scroll}>
          {content}
        </div>
      </LockContext.Provider>
    </div>
  );
}

function Content({ shown, locked, unlock }: { shown: Selection; locked: boolean; unlock(): void }) {
  const missing = (
    <div className={styles.missing}>
      {shown.kind === 'actor' ? '档案中没有所选角色' : locked ? '锁定对象不属于当前文档' : '所选对象不属于当前文档'}
      {locked && <Button variant="ghost" onClick={unlock}>解除锁定</Button>}
    </div>
  );
  switch (shown.kind) {
    case 'node': return <NodeInspector id={shown.id} call={shown.call} missing={missing} />;
    case 'clip': return shown.id.startsWith('input/') ? <InputItemInspector id={shown.id} missing={missing} />
      : <ClipInspector id={shown.id} call={shown.call} missing={missing} />;
    case 'track': return shown.id.startsWith('curve/') ? <CurveInspector id={shown.id} missing={missing} />
      : shown.id.startsWith('input/') ? <InputTrackInspector id={shown.id} missing={missing} />
      : <TrackInspector id={shown.id} call={shown.call} missing={missing} />;
    case 'actor': return <ActorInspector id={shown.id} missing={missing} />;
    case 'edge': return <EdgeInspector id={shown.id} missing={missing} />;
    case 'resource': case 'catalog': return null;
    case 'content': return <ContentInspector id={shown.id} missing={missing} />;
  }
}

function DocumentSummary() {
  const { target, documents } = useAuthoring(useShallow(state => ({ target: state.target, documents: state.documents })));
  if (target === null) return <Empty text="选择要编辑的文档" />;
  const document = documents[target.documentPath];
  if (document.roles.entryGraph !== undefined) return <EntryDocumentSummary />;
  if (document.loading) return <Empty text="正在读取文档" />;
  if (target.kind === 'scenario') return <SceneInspector />;
  const root = projectContents(documents).items.find(item => item.owner === target.documentPath && item.file === document.rootFile);
  return root === undefined ? <Empty text={document.documentError ?? '文档根文件尚未读取'} />
    : <ContentInspector id={JSON.stringify([root.owner, root.file])} missing={<Empty text="文档根文件尚未读取" />} />;
}

function ContentInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const documents = useAuthoring(state => state.documents);
  const target = useAuthoring(state => state.target);
  const editable = useAuthoring(state => state.author);
  const element = target === null ? undefined : documents[target.documentPath].documentElements?.find(element => documentElementKey(element) === id);
  const documentName = useAuthoring(state => state.directory?.find(item => item.documentPath === element?.documentPath)?.name);
  const { items } = projectContents(documents);
  const item = items.find(item => JSON.stringify([item.owner, item.file]) === id);
  const stamp = useMemo(() => JSON.stringify(Object.entries(documents).map(([key, document]) => [key, document.revision, document.version])), [documents]);
  if (element !== undefined && target !== null && element.documentPath === target.documentPath) return <>
    <Head name={element.name} sub={`作者元素 · ${documentName ?? element.documentPath}`} />
    {target.kind === 'variables' && element.jsonPath === '/' ? <Fold title="变量" defaultOpen><BlackboardFields ownerId={element.identity} editable={editable} /></Fold>
      : <DocumentFields editable={editable} location={{ kind: 'element', element }} />}
    <IdentityFold fields={[{ displayName: '作者文件', value: element.relativePath }, { displayName: 'JSON 路径', value: element.jsonPath },
      ...(element.sourceIdentity === null ? [] : [{ displayName: '资源引用身份', value: element.sourceIdentity }]),
      { displayName: '所属文档修订', value: element.revision }]} />
  </>;
  if (item === undefined || target === null || item.owner !== target.documentPath) return missing;
  if (item.kind === 'document') return <EntryDocumentSummary />;
  return <>
    <Head name={item.name} sub={`${item.kind === 'graph' ? graphItemDescription(item) : item.kind === 'timeline' ? 'Timeline' : item.kind === 'curve' ? '曲线文档' : item.kind === 'profile' ? 'Profile 文档' : item.kind === 'variables' ? '变量文档' : '输入方案'} · ${item.ownerName} · ${item.ownership === 'Shared' ? '共享' : '私有'}`} />
    {item.kind === 'variables' && <Fold title="变量" defaultOpen><BlackboardFields ownerId={item.identity} editable={editable} /></Fold>}
    {(item.kind === 'curve' || item.kind === 'profile') && <DocumentFields editable={editable} location={{ kind: 'root' }} />}
    {item.kind === 'graph' && workbenchExtensions.map(({ id: extensionId, graphInspector: GraphInspector }) =>
      GraphInspector && <GraphInspector key={extensionId} item={item} />)}
    <DocumentDetails item={item} items={items} stamp={stamp} onChanged={() => {}} />
    <IdentityFold fields={[{ displayName: '作者文件', value: item.file }, { displayName: '作者身份', value: item.identity }]} />
  </>;
}

// ── 通用部件 ──

// 对象头：有真实矢量图标的对象（轨道、片段、动画资源）在左侧显示类型图标。
// 场景：名字与 Unity 场景在头部，运行设置与输入声明在正文，发布路径和修订只放调试信息折叠。
function SceneInspector() {
  const { sources, selection } = useWorkbench(useShallow(state => ({ sources: state.sources, selection: state.contentSelection })));
  const key = contentSelectionKey(selection);
  const choice = sources ? previewContentChoices(sources).find(option => option.value === key) : undefined;
  if (!choice) return <Empty text={sources ? '从顶栏选择场景' : '正在读取场景'} />;
  return <>
    <Head name={choice.label} sub={choice.selection.kind === 'timeline' ? 'Timeline 预览包' : '场景'} />
    <SceneDetails />
    <IdentityFold fields={[
      ...(choice.scenePath === null ? [] : [{ displayName: 'Unity 场景', value: choice.scenePath }]),
      { displayName: '发布', value: choice.selection.kind === 'scene' ? choice.selection.path : choice.selection.package },
      { displayName: '修订', value: choice.revision },
    ]} />
  </>;
}

function Head({ icon, name, sub }: { icon?: ReactNode; name: ReactNode; sub?: ReactNode }) {
  const lock = useContext(LockContext);
  return (
    <div className={styles.head}>
      {icon && <span className={styles.icon}>{icon}</span>}
      <span className={`${styles.box} ${styles.name}`}>{name}</span>
      <span className={styles.subline}>{sub}</span>
      <Button variant="ghost" className={styles.lock} pressed={lock.locked} disabled={!lock.toggle} aria-label="锁定检查器"
        tip={lock.locked ? '解除锁定，跟随选中对象' : lock.toggle ? '锁定：固定显示这个对象' : '没有选中对象'}
        onClick={lock.toggle ?? undefined}>
        <i className={styles.padlock} data-locked={lock.locked || undefined} />
      </Button>
    </div>
  );
}

function Value({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className={styles.field}>
      <FieldLabel label={label} />
      <Tip name={typeof value === 'string' ? value : undefined}>
        <span className={`${styles.box} ${mono ? styles.mono : ''}`} data-name>{value}</span>
      </Tip>
    </div>
  );
}

// 引用字段：照 Unity 对象引用框，点击在节点图或 Timeline 面板打开所引用的对象。
function Link({ label, text, kind, tip, onOpen }: { label: string; text: ReactNode; kind: string; tip: string; onOpen(): void }) {
  return <div className={styles.field}><FieldLabel label={label} /><ObjectField kind={kind} text={text} tip={tip} onOpen={onOpen} /></div>;
}

function openGraph(id: string, caller: NonNullable<SelectionSlice['graphRequest']>['caller'] = null) {
  const state = useAuthoring.getState();
  const graph = authoringDocument(state).documentGraphs?.find(item => item.id === id);
  const owner = graph?.owner ?? state.target!.documentPath;
  void projectActions.openGraph({ id, owner, ownerName: graph?.ownerName ?? owner }, undefined,
    { origin: null, observation: null, caller, panelId: null })
    .catch(reason => consoleActions.error('作者', reason));
}

function Values({ fields }: { fields: Field[] }) {
  return <>{fields.map((field, index) => <Value key={index} label={field.displayName} value={field.value} />)}</>;
}

function Raw({ value }: { value: unknown }) {
  return <pre className={styles.raw}>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>;
}

function HostRecords({ records }: { records: HostRecord[] }) {
  if (!records.length) return null;
  return (
    <Fold title="宿主记录" defaultOpen>
      {records.map((record, index) => (
        <Fold key={index} title={record.displayName}>
          <Values fields={record.fields} />
          <Fold title="原始记录"><Raw value={record.rawJson} /></Fold>
        </Fold>
      ))}
    </Fold>
  );
}

function locatedRecords(frame: Frame | null, binding: DocumentObservationBinding, call: ExecutionCall | null,
  match: (documentId: string, elementId: string) => boolean): HostRecord[] {
  if (!frame || call === null) return [];
  return frame.sections.flatMap(section => section.records)
    .filter(record => record.locations.some(location => location.call !== null && matchesDocumentCall(location.call, binding) &&
      callKey(location.call) === callKey(call) && match(location.documentId, location.elementId)));
}

const gap = (item: Availability) => !item.available || !item.complete;

// 调试信息折叠：运行身份、内容修订、宿主帧、能力缺项、协议版本，以及所示对象自身的身份。
function Identity({ extra = [] }: { extra?: Field[] }) {
  const state = useWorkbench(useShallow(current => ({
    summary: current.summary, hostFrame: current.hostFrame, frame: current.frame, routeProtocol: current.routeProtocol,
    inputProtocol: current.inputTimeline?.protocol ?? null, routeAvailability: current.routeAvailability,
    graphAvailability: current.graphAvailability, metadataAvailability: current.metadataAvailability,
  })));
  const fields: Field[] = [...extra];
  if (state.summary) {
    fields.push({ displayName: '运行', value: state.summary.runId }, { displayName: '内容修订', value: state.summary.contentRevision });
    fields.push({ displayName: '实际采用档位', value: state.summary.adoptedMode ?? 'Unavailable：该档案未记录实际采用档位' });
    const execution = state.summary.execution;
    fields.push({ displayName: '执行类型', value: execution.kind ?? '不可用' }, { displayName: '执行身份', value: execution.identity ?? '不可用' });
    if (execution.playerBuildId !== null) fields.push({ displayName: 'Player 构建', value: execution.playerBuildId });
    if (execution.editorAssemblyMvid !== null) fields.push({ displayName: 'Editor 程序集', value: execution.editorAssemblyMvid });
    if (state.hostFrame !== null) fields.push({ displayName: state.summary.frameDisplayName, value: state.hostFrame });
  }
  if (state.frame?.consistency) fields.push({ displayName: state.frame.consistency.displayName, value: state.frame.consistency.value });
  if (state.routeProtocol) fields.push({ displayName: '路线协议', value: state.routeProtocol });
  if (state.inputProtocol) fields.push({ displayName: '输入协议', value: state.inputProtocol });
  for (const item of [...(state.summary?.availability ?? []), ...(state.frame?.availability ?? []),
    ...state.routeAvailability, ...state.graphAvailability, ...state.metadataAvailability, ...(state.frame?.route?.availability ?? [])]) {
    if (!gap(item)) continue;
    const displayName = `缺项 ${item.channel}`, value = item.reason || (item.available ? '不完整' : '不可用');
    if (!fields.some(field => field.displayName === displayName && field.value === value)) fields.push({ displayName, value });
  }
  return <IdentityFold fields={fields} />;
}

// ── 文档 ──

// 打开文档、没有选中对象时（照 Unity 选中资产本身）：文档名与所含 Timeline 数，下面是预览输入方案（作者模式可编辑）。
function EntryDocumentSummary() {
  const { skill, typeName, plans, editable, noProgram, documentError } = useAuthoring(useShallow(state => {
    const document = authoringDocument(state);
    const path = state.target?.documentPath ?? null;
    return { skill: state.directory?.find(item => item.documentPath === path)?.name ?? path,
      typeName: state.documentTypes.find(type => type.id === state.target?.kind)?.displayName,
      editable: state.author, documentError: document.documentError,
      noProgram: document.roles.entryGraph !== undefined && document.documentGraphs !== null && document.programId === null && document.documentError === null,
      plans: [...new Set([...Object.keys(document.files), ...Object.keys(document.edited)])]
        .filter(path => path.startsWith('inputs/') && !document.removed.includes(path)).sort().join('\n') };
  }));
  const timelines = useAuthorTimelines().length;
  const paths = plans ? plans.split('\n') : [];
  // 整份文档的打开、重命名、删除与引用者，与文档内其它内容同一套操作。
  const documents = useAuthoring(state => state.documents);
  const target = useAuthoring(state => state.target);
  const { items } = projectContents(documents);
  const item = items.find(value => value.owner === target?.documentPath && value.kind === 'document');
  const stamp = useMemo(() => JSON.stringify(Object.entries(documents).map(([key, document]) => [key, document.revision, document.version])), [documents]);
  return (
    <>
      <Head name={skill ?? '文档'} sub={`${typeName} · ${timelines} 个 Timeline`} />
      {item !== undefined && <DocumentDetails item={item} items={items} stamp={stamp} onChanged={() => {}} />}
      {documentError !== null && <ErrorLine text={documentError} entryId={null} />}
      {noProgram && <div className={styles.note}>当前文档没有默认入口图</div>}
      {paths.map((path, index) => (
        <Fold key={path} title={paths.length > 1 ? `预览输入 ${index + 1}` : '预览输入'} defaultOpen>
          <InputPlanFields path={path} editable={editable} />
        </Fold>
      ))}
      <Identity extra={paths.map(path => ({ displayName: '预览输入文件', value: path }))} />
    </>
  );
}

// ── 节点 ──

// 作者模式下按叠加了未保存修改的图查找，新建的状态与转移也能检查。
function useAuthorGraphs() {
  return useAuthoring(useShallow(state => ({
    on: state.author && state.target !== null,
    edited: authoringDocument(state).edited, ports: authoringDocument(state).addedPorts,
  })));
}

function NodeInspector({ id, call, missing }: { id: string; call: Selection['call']; missing: ReactNode }) {
  const binding = useDocumentObservationBinding();
  const { graphs, frame, runId } = useWorkbench(useShallow(state => ({ graphs: state.graphs, frame: state.frame, runId: state.runId })));
  const observation = useWorkbench(useShallow(routeObservation));
  const route = observation.kind === 'ready' ? observation.route : null;
  const author = useAuthorGraphs();
  const found = useMemo(() => {
    if (!author.on) return findGraphNode(graphs, id);
    const located = findEditedGraph(graphs, id, author.edited, author.ports);
    const node = located?.graph.nodes.find(item => item.id === located.id && item.invocationPath === located.path);
    return located && node ? { graph: located.graph, node } : null;
  }, [graphs, id, author]);
  const editable = useAuthoring(state => found !== null && state.author && ownsAuthoringGraph(state, found.graph.id));
  if (!found) return missing;
  const { graph, node } = found;
  const candidates = graphRecords(route, graph, binding);
  const observedCall = call === undefined ? singleCall(candidates) : call;
  const notice = runId === null ? null : documentObservationNotice(route, binding, observedCall)
    ?? (observation.kind === 'unavailable' ? observation.reason : null);
  const records = candidates.filter(item => observedCall !== null && callKey(item.call) === callKey(observedCall) &&
    'nodeId' in item && item.nodeId === node.id);
  const events = records.filter(isNodeOccurrence).sort(compareSequence);
  const samples = records.filter(isPortSample).sort(compareSequence);
  const availabilityNotice = route?.availability.filter(item => !item.available || !item.complete).map(item => item.reason).join('\n');
  const ports = graph.ports.filter(port => port.nodeId === node.id && port.invocationPath === node.invocationPath);
  const references = <NodeLinks graph={graph} nodeId={node.id} invocationPath={node.invocationPath} call={observedCall} />;
  return (
    <>
      <Head name={nodeName(node)} sub={graphName(graph)} />
      {editable ? <NodeFields graphId={graph.id} nodeId={node.id}>{references}</NodeFields>
        : <Fold title="节点" defaultOpen>{references}</Fold>}
      {runId && <NodeObservation key={`${runId}:${frame?.hostFrame}:${observedCall === null ? '' : callKey(observedCall)}`}
        frame={frame?.hostFrame ?? null} call={observedCall} events={events} samples={samples} ports={ports}
        availability={route?.availability ?? []}
        notice={notice ?? (availabilityNotice || null)} />}
      <HostRecords records={locatedRecords(route === null ? null : frame, binding, observedCall, (documentId, elementId) => documentId === graph.id && elementId === node.id)} />
      {records.length > 0 && <Fold title="原始记录"><Raw value={records} /></Fold>}
      <Identity extra={[
        { displayName: '节点', value: node.id }, { displayName: '图', value: graph.id },
        { displayName: '调用路径', value: node.invocationPath }, { displayName: '程序', value: graph.programId },
        { displayName: '程序修订', value: graph.programRevision },
      ]} />
    </>
  );
}

function NodeLinks({ graph, nodeId, invocationPath, call }: { graph: GraphDefinition; nodeId: string; invocationPath: string; call: ExecutionCall | null }) {
  const hierarchy = useDocumentGraphHierarchy();
  const { document } = useCurrentDocument(graphPath(graph.id));
  const elements = useAuthoringElements(document !== null);
  const runId = useWorkbench(state => state.runId);
  const slotted = useContext(SlottedGraphs);
  const children = nodeReferences(hierarchy, graph, nodeId).filter(child => child.kind === 'timeline' || !slotted.has(child.id));
  const source = hierarchy.graphs.get(graphKey(graph))!;
  const names = new Map(graph.nodes.map(node => [node.id, nodeName(node)]));
  const transitions = graph.edges.filter(edge => edge.kind === 'Transition' && edge.source?.nodeId === nodeId &&
    edge.invocationPath === invocationPath);
  const openReference = (target: NodeNavigationTarget) => {
    void projectActions.openReference(target, { owner: source.owner, ownerName: source.ownerName, graphId: source.id, nodeId,
      observation: call === null || runId === null ? null : { runId, call }, trail: navigationTrail(hierarchy, graph, null) })
      .catch(reason => consoleActions.error('作者', reason));
  };
  return (
    <>
      {children.map(child => (
        <Link key={`${child.kind}:${child.owner}:${child.id}`} label={childLabel(child)} text={graphName(child)} kind="var(--node-flow)"
          tip={child.kind === 'timeline' ? '在 Timeline 面板打开' : '在节点图面板打开'}
          onOpen={() => openReference(child)} />
      ))}
      {transitions.map(edge => {
        const target = edge.target ? names.get(edge.target.nodeId) ?? '—' : '收招';
        const label = `→ ${target}`;
        const slots = elements ? edgeGraphSlots(document, elements, graph.id, edge.id) : null;
        if (slots === null || slots.length === 0) return <Value key={edge.id} label={label} mono={false} value="转移配置尚未读取" />;
        const owned = [...hierarchy.graphs.values()].filter(item => item.owner === source.owner && slots.some(slot => slot.value === item.id));
        const unsaved = slots.find(slot => slot.value !== null)?.value ?? null;
        if (owned.length === 0) return unsaved === null ? <Value key={edge.id} label={label} mono={false} value="未设置条件图" />
          : <Link key={edge.id} label={label} text="新建的条件图（未保存）" kind="var(--node-flow)" tip="在节点图面板打开"
            onOpen={() => openReference({ kind: 'graph', id: unsaved, displayName: null, role: null, owner: source.owner,
              ownerName: source.ownerName, file: graphPath(unsaved) })} />;
        return owned.map(item => <Link key={`${edge.id}/${item.id}`} label={label} text={graphLeafName(item)} kind="var(--node-flow)"
          tip={`条件图 ${graphName(item)}\n在节点图面板打开`} onOpen={() => openReference({ ...item, kind: 'graph' })} />);
      })}
    </>
  );
}

// ── 连线：状态机转移与组合步骤的连线按形状中的图引用成员带专属图（条件）；步骤的条件与调度存在步骤上，从这里编辑 ──

function EdgeInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const graphs = useWorkbench(state => state.graphs);
  const author = useAuthorGraphs();
  const found = useMemo(() => {
    const located = findEditedGraph(graphs, id, author.on ? author.edited : {}, author.ports);
    const edge = located?.graph.edges.find(item => item.id === located.id && item.invocationPath === located.path);
    return located && edge ? { graph: located.graph, edge } : null;
  }, [graphs, id, author]);
  const editable = useAuthoring(state => found !== null && state.author && ownsAuthoringGraph(state, found.graph.id));
  const elements = useAuthoringElements(editable);
  const { document } = useCurrentDocument(editable ? graphPath(found!.graph.id) : null);
  if (!found) return missing;
  const { graph, edge } = found;
  const transition = edge.kind === 'Transition';
  const names = new Map(graph.nodes.map(node => [node.id, nodeName(node)]));
  const port = edge.source && !transition ? graph.ports.find(item => item.nodeId === edge.source!.nodeId && item.id === edge.source!.portId &&
    item.direction === 'output' && item.invocationPath === edge.invocationPath)?.displayName : undefined;
  const name = `${edge.source ? names.get(edge.source.nodeId) ?? '—' : '—'}${port ? ` · ${port}` : ''} → ${edge.target ? names.get(edge.target.nodeId) ?? '—' : '收招'}`;
  const step = editable && elements && !transition ? edgeStep(document, elements, edge.id) : null;
  const slots = editable && elements ? edgeGraphSlots(document, elements, graph.id, edge.id) : [];
  const conditionRows = slots.length !== 0
    ? slots.map(slot => <OwnedGraphRow key={slot.keys.join('/')} label={slotLabel(slot, elements!)} slot={slot} />)
    : transition ? <Value label="条件图" mono={false} value="条件图声明尚未提供" /> : null;
  return (
    <>
      <Head name={name} sub={graphName(graph)} />
      {transition && editable && elements?.transition?.shape ? <TransitionFields graphId={graph.id} connectionId={edge.id} shape={elements.transition.shape}>{conditionRows}</TransitionFields>
        : step ? <StepFields graphId={graph.id} step={step}>{conditionRows}</StepFields>
          : <Fold title={transition ? '转移' : '连线'} defaultOpen>
            {conditionRows ?? <div className={styles.note}>{edge.kind === 'Value' ? '数据连线：把左边端口的值传给右边端口，没有可编辑的设置' : '执行连线：左边节点走到这里后执行右边节点，没有可编辑的设置'}</div>}
          </Fold>}
      <Identity extra={[
        { displayName: transition ? '转移' : '连线', value: edge.id }, { displayName: '图', value: graph.id }, { displayName: '调用路径', value: edge.invocationPath },
        { displayName: '程序', value: graph.programId },
      ]} />
    </>
  );
}

const childLabel = (target: NodeNavigationTarget) => target.kind === 'timeline' ? 'Timeline' : target.role === 'StateMachine' ? '状态机' : '图引用';

// ── Timeline 片段与轨道 ──

function ClipInspector({ id, call, missing }: { id: string; call: Selection['call']; missing: ReactNode }) {
  const binding = useDocumentObservationBinding();
  const timelineBinding = useTimelineObservationBinding(binding.dirty);
  const observation = useWorkbench(useShallow(routeObservation));
  const route = observation.kind === 'ready' ? observation.route : null;
  const schemes = useInputSchemes();
  const { timelines: shownTimelines, routeFrames, frame, graphs, runId } = useWorkbench(useShallow(state => ({
    timelines: state.timelines, routeFrames: state.routeFrames, frame: state.frame, graphs: state.graphs,
    runId: state.runId,
  })));
  // 作者模式下未保存的片段时间同样显示在检查器里。
  const { edited, removed, editable } = useAuthoring(useShallow(state => ({
    edited: authoringDocument(state).edited, removed: authoringDocument(state).removed, editable: state.author && state.target !== null,
  })));
  const timelines = useMemo(() => applyTimelineEdits(shownTimelines, edited, removed), [shownTimelines, edited, removed]);
  const found = useMemo(() => findTimelineClip(timelines, id), [timelines, id]);
  const { document: inputGraph } = useCurrentDocument(found?.clip.graphId ? graphPath(found.clip.graphId) : null);
  const frameSource = route === null ? null : frame?.source ?? null;
  const instances = useMemo(() => {
    const result = new Map<string, { call: ExecutionCall; first: RouteFrame; last: RouteFrame; count: number }>();
    if (!found) return [];
    for (const recorded of routeFrames) {
      const calls = new Map<string, ExecutionCall>();
      for (const location of recorded.active)
        if (location.call !== null && matchesDocumentCall(location.call, binding) &&
          location.documentId === found.timeline.documentId && location.elementId === found.clip.id &&
          timelineObservationNotice(timelineBinding, frameSource, found.timeline.documentId, location.call) === null &&
          (call === undefined || call !== null && callKey(location.call) === callKey(call)))
          calls.set(callKey(location.call), location.call);
      for (const [key, actualCall] of calls) {
        const previous = result.get(key);
        if (previous) { previous.last = recorded; previous.count++; }
        else result.set(key, { call: actualCall, first: recorded, last: recorded, count: 1 });
      }
    }
    return [...result.values()];
  }, [found, routeFrames, binding, timelineBinding, frameSource, call]);
  const marker = useMemo(() => found ? null : findTimelineMarker(timelines, id), [found, timelines, id]);
  if (!found) return marker ? <MarkerInspector found={marker} timelines={timelines} editable={editable} /> : missing;
  const { timeline, track, clip } = found;
  const input = schemes.some(scheme => scheme.documentId === timeline.documentId);
  const graph = clipGraph(graphs, clip.graphId);
  const observedCall = call === undefined ? (instances.length === 1 ? instances[0].call : null) : call;
  const notice = runId === null ? null : documentObservationNotice(route, binding, observedCall)
    ?? timelineObservationNotice(timelineBinding, frameSource, timeline.documentId, observedCall)
    ?? (observation.kind === 'unavailable' ? observation.reason : null);
  const graphRow = input || !clip.graphId && clip.contract !== 'tree.clip' ? null : <TimelineGraphReference label="节点图"
    fieldId={`timeline/${timeline.documentId}/clip/${clip.id}/graph`}
    id={clip.graphId} graph={graph} role="TimelineBody" timelines={timelines} onChoose={editable ? choice =>
      authoringActions.setClipValues(timeline.documentId, clip.id, [{ keys: ['m_AssetTree'], value: choice.value }]) : undefined}
    caller={route === null || observedCall === null || runId === null ? null : { runId, call: observedCall }} />;
  return (
    <>
      <Head icon={<TrackIcon kind={input ? 'in' : clipKind(clip)} />} sub={`${timeline.displayName} · ${track.displayName}`}
        name={input ? (inputGraph as JsonObject | null)?.name as string ?? track.displayName
          : clip.displayName ?? (graph ? graphName(graph) : track.displayName)} />
      {editable ? <ClipFields documentId={timeline.documentId} clipId={clip.id} timeOnly={input}>{graphRow}</ClipFields> : (
        <Fold title="片段" defaultOpen>
          {graphRow}
          <Value label="起点（秒）" value={clip.startSeconds.toFixed(3)} />
          <Value label="终点（秒）" value={clip.endSeconds.toFixed(3)} />
        </Fold>
      )}
      {editable && input && clip.graphId && <InputClipFields documentId={timeline.documentId} graphId={clip.graphId} />}
      {input && <NativeInputInspector documentId={timeline.documentId} />}
      {runId && !input && <Fold title="已读取的活动记录" defaultOpen>
        {instances.length ? (
          <div className={styles.list}>
            {instances.map(item => {
              const active = route?.active.some(location => location.call !== null &&
                callKey(location.call) === callKey(item.call) && location.documentId === timeline.documentId && location.elementId === clip.id);
              return (
                <Tip key={callKey(item.call)} content="跳到已读取的首条活动记录">
                <div className={`${styles.listRow} ${styles.listLink}`} role="button" tabIndex={0}
                  onClick={() => void transport.seekTime(item.first.seconds)}
                  onKeyDown={event => { if (event.key === 'Enter') void transport.seekTime(item.first.seconds); }}>
                  <span className={styles.listText}>{callOwnerLabel(item.call)} · {item.count} 帧记录{active ? ' · 当前帧活动' : ''}</span>
                  <span className={styles.listValue} data-sampled={active || undefined}>{item.first.seconds.toFixed(3)} — {item.last.seconds.toFixed(3)} s</span>
                </div>
                </Tip>
              );
            })}
          </div>
        ) : <div role="status" className={styles.note}>{notice ?? (frame === null ? '正在读取当前帧'
          : frame.route === null ? '档案播放记录尚未提供'
            : '已读取记录中没有匹配来源修订与调用的活动记录')}</div>}
      </Fold>}
      {!input && <HostRecords records={locatedRecords(route === null || notice !== null ? null : frame, binding, observedCall, (documentId, elementId) => documentId === timeline.documentId && elementId === clip.id)} />}
      <Identity extra={[
        { displayName: '片段', value: clip.id }, { displayName: '合同', value: clip.contract }, { displayName: 'Timeline', value: timeline.documentId },
        ...(clip.graphId ? [{ displayName: '节点图', value: clip.graphId }] : []),
      ]} />
    </>
  );
}

const timelineGraphConfiguration: JsonObject = {};

function TimelineGraphReference({ fieldId, label, id, graph, role, timelines, onChoose, caller = null }: {
  fieldId: string; label: string; id: string | null; graph: GraphDefinition | null; role: 'TimelineBody' | 'TimelineTrigger';
  timelines: readonly AuthorTimeline[]; onChoose?: (choice: ReferenceChoice) => void; caller?: NonNullable<SelectionSlice['graphRequest']>['caller'];
}) {
  const { document } = useCurrentDocument(id === null ? null : graphPath(id));
  const options = useAuthoring(useShallow(state => {
    const current = authoringDocument(state);
    return (current.documentGraphs ?? []).filter(item => item.owner === state.target?.documentPath && item.role === role);
  }));
  const catalog = useMemo<ReferenceCatalog>(() => {
    const locations = new Map<string, string[]>();
    const addLocation = (graphId: string, label: string) => {
      const entries = locations.get(graphId);
      if (entries) entries.push(label);
      else locations.set(graphId, [label]);
    };
    for (const timeline of timelines) {
      for (const track of timeline.tracks) {
        const location = timelines.length > 1 ? `${timeline.displayName} · ${track.displayName}` : track.displayName;
        if (role === 'TimelineTrigger') {
          for (const marker of track.markers)
            addLocation(marker.graphId, `${location} · ${markerTimeLabel(marker.seconds)}`);
        } else {
          for (const clip of track.clips) {
            if (clip.graphId !== null)
              addLocation(clip.graphId, `${location} · 片段 ${clipRangeLabel(clip)}`);
          }
        }
      }
    }
    return {
      kind: 'ready',
      referenceKind: 'graph',
      invalidReason: role === 'TimelineTrigger' ? '请选择当前文档的标记触发图，原值已保留。' : '请选择当前文档的片段内容图，原值已保留。',
      items: options.map(item => ({
        ...authoringFileReference({ identity: item.id, owner: item.owner, file: item.file }),
        name: graphName(item), detail: `${item.file} · ${locations.get(item.id)?.join(' / ') ?? '未被 Timeline 引用'}`,
        conflict: null, associated: [],
      })),
    };
  }, [options, role, timelines]);
  return <>
    {id !== null && (graph !== null || document !== null)
      ? <Link label={label} text={graph === null ? (document as JsonObject).name as string : graphName(graph)}
        kind="var(--node-flow)" tip="在节点图面板打开" onOpen={() => openGraph(id, caller)} />
      : <Value label={label} mono={false} value={id === null ? '未设置' : '当前文档没有这张图'} />}
    {onChoose && options.length > 0 && <div className={styles.field}>
      <label>更换{label}</label>
      <ReferencePicker id={fieldId} label={`更换${label}`} value={id} configuration={timelineGraphConfiguration}
        catalog={catalog} onChoose={onChoose} />
    </div>}
  </>;
}

function MarkerInspector({ found, timelines, editable }: {
  found: NonNullable<ReturnType<typeof findTimelineMarker>>; timelines: readonly AuthorTimeline[]; editable: boolean;
}) {
  const { timeline, track, marker } = found;
  const graph = useWorkbench(state => clipGraph(state.graphs, marker.graphId));
  const input = useInputSchemes().some(scheme => scheme.documentId === timeline.documentId);
  const tickRate = useAuthoring(state => authoringDocument(state).tickRate);
  const step = tickRate ? 1 / tickRate : 1 / 60;
  return (
    <>
      <Head icon={<TrackIcon kind={input ? 'in' : trackKind(track)} />} name={`${track.displayName} 标记`} sub={timeline.displayName} />
      <Fold title="标记" defaultOpen>
        {!input && <TimelineGraphReference label="触发图" fieldId={`timeline/${timeline.documentId}/marker/${marker.id}/graph`}
          id={marker.graphId || null} graph={graph} role="TimelineTrigger" timelines={timelines}
          onChoose={editable ? choice => authoringActions.setMarkerValue(timeline.documentId, marker.id, 'm_Graph', choice.value) : undefined} />}
        {editable ? (
          <div className={styles.field}>
            <label>时刻（秒）</label>
            <NumberInput wide label="时刻" value={marker.seconds} min={0} step={step}
              onChange={next => { if (next !== null) authoringActions.setMarkerTime(timeline.documentId, marker.id, Math.round(next / step) * step); }} />
          </div>
        ) : <Value label="时刻（秒）" value={marker.seconds.toFixed(3)} />}
      </Fold>
      {editable && input && marker.graphId && <InputClipFields documentId={timeline.documentId} graphId={marker.graphId} />}
      <Identity extra={[{ displayName: '标记', value: marker.id }, { displayName: 'Timeline', value: timeline.documentId }]} />
    </>
  );
}

function TrackInspector({ id, call, missing }: { id: string; call: Selection['call']; missing: ReactNode }) {
  const binding = useDocumentObservationBinding();
  const timelineBinding = useTimelineObservationBinding(binding.dirty);
  const observation = useWorkbench(useShallow(routeObservation));
  const schemes = useInputSchemes();
  const { timelines: shownTimelines, frame, runId } = useWorkbench(useShallow(state => ({ timelines: state.timelines, frame: state.frame, runId: state.runId })));
  const { edited, removed, editable } = useAuthoring(useShallow(state => ({
    edited: authoringDocument(state).edited, removed: authoringDocument(state).removed, editable: state.author && state.target !== null,
  })));
  const timelines = useMemo(() => applyTimelineEdits(shownTimelines, edited, removed), [shownTimelines, edited, removed]);
  const found = useMemo(() => findTimelineTrack(timelines, id), [timelines, id]);
  if (!found) return missing;
  const { timeline, track } = found;
  const input = schemes.some(scheme => scheme.documentId === timeline.documentId);
  const route = observation.kind === 'ready' ? observation.route : null;
  const notice = runId === null ? null : documentObservationNotice(route, binding, call ?? null)
    ?? timelineObservationNotice(timelineBinding, route === null ? null : frame?.source ?? null, timeline.documentId, call ?? null)
    ?? (observation.kind === 'unavailable' ? observation.reason : null);
  return (
    <>
      <Head icon={<TrackIcon kind={input ? 'in' : trackKind(track)} />} name={track.displayName} sub={timeline.displayName} />
      {editable ? <TrackFields documentId={timeline.documentId} trackId={track.id} /> : (
        <Fold title="轨道" defaultOpen><Value label="静音" mono={false} value={track.muted ? '是' : '否'} /></Fold>
      )}
      {input && <NativeInputInspector documentId={timeline.documentId} />}
      {!input && notice !== null && <div role="status" className={styles.note}>{notice}</div>}
      {!input && <HostRecords records={locatedRecords(route === null || notice !== null ? null : frame, binding, call ?? null, (documentId, elementId) => documentId === timeline.documentId && elementId === track.id)} />}
      <Identity extra={[{ displayName: '轨道', value: track.id }, { displayName: 'Timeline', value: timeline.documentId }]} />
    </>
  );
}

// ── 动画资源 ──

// 照 Unity 选中动画资产：资源清单记录的素材信息只读显示，资源与产物哈希放调试信息折叠。
function CatalogInspector({ id }: { id: string }) {
  const catalog = useAdapterCatalog();
  useEffect(() => { void adapterCatalogCache.ensure(authoringApi.catalog); }, []);
  if (catalog.kind === 'failed') return <div className={styles.missing}>{catalog.failure.text}</div>;
  if (catalog.kind !== 'ready') return <Empty text="正在读取资源目录" />;
  const items = projectCatalogItems(catalog.snapshot.domains).filter(item => catalogEntryKey(item) === id);
  if (items.length === 0) return <div className={styles.missing}>资源目录里已经没有这一项，可能被改名或删除</div>;
  const file = items[0].value.slice(items[0].value.lastIndexOf('/') + 1);
  return <>
    <Head name={items[0].display} sub={file === items[0].display ? items[0].domain : file} />
    <CatalogDetails items={items} />
  </>;
}

function ResourceInspector({ identity }: { identity: string }) {
  const libraryState = useAnimationLibrary(true);
  if (libraryState.kind === 'loading') return <Empty text="读取中" />;
  if (libraryState.kind === 'unavailable') return <div className={styles.missing}>{libraryState.reason}</div>;
  const library = libraryState.library;
  const clip = library.clips.find(item => item.resource.identity === identity);
  if (!clip) return <div className={styles.missing}>动画库不包含所选资源，请重新导出动画库；原身份已保留</div>;
  return (
    <>
      <Head icon={<TrackIcon kind="anim" />} name={clip.name} sub={`动画 · ${clip.category}`} />
      <Fold title="动画" defaultOpen>
        <AnimationPreview library={library} clip={clip} />
        {clip.unityAsset && <Value label="Unity 来源" value={clip.unityAsset} />}
        <Value label="素材时长（秒）" value={clip.duration.toFixed(3)} />
        <Value label="glb 时长（秒）" value={clip.exportedDuration.toFixed(3)} />
        <Value label="源帧率" value={String(clip.frameRate)} />
        <Value label="来源说明" mono={false} value={clip.provenance.description} />
      </Fold>
      <IdentityFold fields={[
        { displayName: '资源身份', value: clip.resource.identity },
        ...(clip.resource.guid ? [{ displayName: 'GUID', value: clip.resource.guid }] : []),
        ...(clip.resource.localFileId ? [{ displayName: 'Local file ID', value: clip.resource.localFileId }] : []),
        { displayName: '来源资产 SHA-256', value: clip.resource.contentRevision },
        { displayName: '来源文件 SHA-256', value: library.sourceSha256 }, { displayName: 'glb SHA-256', value: library.sha256 },
      ]} />
    </>
  );
}

// ── 预览输入 ──

function CurveInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const [, sourceRun, ...path] = id.split('/');
  const curveId = path.join('/');
  const { runId, curves, frame, hostFrame } = useWorkbench(useShallow(state => ({
    runId: state.runId, curves: state.archiveCurves, frame: state.archiveFrame, hostFrame: state.hostFrame,
  })));
  if (runId !== sourceRun) return <Empty text="此曲线属于另一档案" />;
  const curve = curves?.find(item => item.id === curveId);
  if (!curve) return missing;
  const record = frame?.hostFrame === hostFrame ? frame.curves[curveId] : undefined;
  const unavailable = record?.kind === 'sampled' ? record.availability.find(item =>
    (item.channel === curve.channel || item.channel === 'data-curves') && !item.available)?.reason : null;
  return <>
    <Head name={curve.displayName} />
    <Fold title="曲线" defaultOpen>
      <Value label="通道 / 时钟" value={`${curve.channel} / ${curve.clock}`} />
      <Value label="坐标 / 单位" value={`${curve.coordinates} / ${curve.unit}`} />
      <Value label="分量" value={curve.component} />
      <Value label="编码" value={curve.encoding} />
    </Fold>
    <Fold title="当前帧样本" defaultOpen>
      {record === undefined ? <div className={styles.note}>正在读取曲线</div>
        : record.kind === 'failed' ? <ErrorLine text={record.reason} entryId={record.entryId} />
          : unavailable ? <div className={styles.note}>{unavailable}</div>
            : record.samples.length === 0 ? <div className={styles.note}>此帧没有样本</div>
              : record.samples.map((sample, index) => <Fold key={index} title={`${sample.source.clock.positionDisplayName} ${sample.source.clock.position.hostFrame}`} defaultOpen>
                <Value label="显示值" value={String(sample.value)} />
                <Value label="原始值" value={sample.rawValue} />
                {sample.presentationSequence !== null && <Value label="表现序号" value={sample.presentationSequence} />}
                {sample.presentationTick !== null && <Value label="表现 Tick" value={String(sample.presentationTick)} />}
                <Identity extra={[
                  ...sample.source.clock.fields,
                  ...(sample.source.sceneRevision === null ? [] : [{ displayName: '场景修订', value: sample.source.sceneRevision }]),
                  { displayName: '输入修订', value: sample.source.inputRevision ?? '无固定修订' },
                ]} />
              </Fold>)}
    </Fold>
    <Identity extra={[
      { displayName: '档案', value: sourceRun }, { displayName: '曲线', value: curve.id },
      { displayName: '角色', value: curve.actorId }, { displayName: '目标', value: curve.targetId },
      { displayName: '档案坐标约定', value: curve.frameCoordinates },
    ]} />
  </>;
}

function NativeInputInspector({ documentId }: { documentId: string }) {
  const observation = useInputObservation(documentId);
  const { runId, frameName } = useWorkbench(useShallow(state => ({ runId: state.runId, frameName: state.summary?.frameDisplayName })));
  if (!runId) return null;
  if (observation.kind !== 'ready') return <Fold title="实际采用输入" defaultOpen>
    <div className={styles.note}>{observation.reason}</div>
  </Fold>;
  const { input } = observation;
  return <Fold title="实际采用输入" defaultOpen>
    <Value label={frameName ?? '宿主帧'} value={observation.frame.hostFrame} />
    <Value label="已收到" value={input.received ? '是' : '否'} />
    {input.received && <>
      {input.values.map(value => <Value key={value.inputId} label={value.inputId}
        value={JSON.stringify(value.runtimeValue === null ? value.value : value.runtimeValue)} />)}
      {input.requests.map(request => <Value key={`${request.requestId}/${request.sequence}`} label={request.requestId}
        value={`序号 ${request.sequence} · Tick ${request.sourceTick}—${request.expireTick} · 优先级 ${request.priority}`} />)}
      <Identity extra={[
        { displayName: '输入序号', value: input.inputSequence }, { displayName: '来源 Tick', value: input.sourceTick },
        { displayName: '输入修订', value: observation.plan.planRevision },
        { displayName: '数值编码', value: observation.valueEncoding ?? '未声明' },
      ]} />
    </>}
  </Fold>;
}

function useInputTrack(trackId: string) {
  const roots = useWorkbench(state => state.inputTimeline?.roots);
  return useMemo(() => {
    for (const root of roots ?? []) {
      const track = root.tracks.find(item => item.id === trackId);
      if (track) return { root, track };
    }
    return null;
  }, [roots, trackId]);
}

function InputItemInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const [, trackId, itemId] = id.split('/');
  const found = useInputTrack(trackId);
  const graphs = useWorkbench(state => state.graphs);
  const clip = found?.track.clips.find(item => item.id === itemId);
  const marker = found?.track.markers.find(item => item.id === itemId);
  if (!found || (!clip && !marker)) return missing;
  const writes = (clip ?? marker)!.writes;
  const graph = clipGraph(graphs, (clip ?? marker)!.graphId);
  return (
    <>
      <Head icon={<TrackIcon kind="in" />} name={[...new Set(writes.map(write => write.keyId))].join(' / ') || '输入'}
        sub={`${found.root.displayName} · ${found.track.displayName}`} />
      <Fold title={clip ? '按住段' : '输入标记'} defaultOpen>
        {graph
          ? <Link label="节点图" text={graphName(graph)} kind="var(--node-flow)" tip="在节点图面板打开" onOpen={() => openGraph(graph.id)} />
          : <Value label="节点图" mono={false} value="当前文档没有这张图" />}
        {clip ? (
          <>
            <Value label="起点（秒）" value={clip.startSeconds.toFixed(3)} />
            <Value label="终点（秒）" value={clip.endSeconds.toFixed(3)} />
          </>
        ) : <Value label="时刻（秒）" value={marker!.seconds.toFixed(3)} />}
      </Fold>
      <Fold title="写入" defaultOpen>
        <div className={styles.list}>
          {writes.map((write, index) => {
            const text = `${write.keyId} · ${write.fields.map(field => `${field.displayName}=${field.value}`).join(' · ')}`;
            return (
              <Tip key={index} name={text}>
                <div className={styles.listRow}>
                  <span className={styles.listText} data-name>{text}</span>
                  <span className={styles.listValue}>{write.seconds.toFixed(3)} s</span>
                </div>
              </Tip>
            );
          })}
        </div>
      </Fold>
      <Identity extra={[
        { displayName: '输入项', value: itemId }, { displayName: '图', value: (clip ?? marker)!.graphId },
        { displayName: '输入程序', value: `${found.root.programId} · ${found.root.programRevision}` },
        { displayName: '输入方案', value: `${found.root.planId} · ${found.root.planRevision}` },
      ]} />
    </>
  );
}

function InputTrackInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const found = useInputTrack(id.split('/')[1]);
  if (!found) return missing;
  return (
    <>
      <Head icon={<TrackIcon kind="in" />} name={found.track.displayName} sub={found.root.displayName} />
      <Fold title="输入轨" defaultOpen>
        <Value label="角色" value={found.root.actorId} />
        <Value label="方案零点（秒）" value={found.root.timeOriginSeconds.toFixed(3)} />
      </Fold>
      <Identity extra={[{ displayName: '输入轨', value: found.track.id }]} />
    </>
  );
}

// ── 角色 ──

function ActorInspector({ id, missing }: { id: string; missing: ReactNode }) {
  const actor = useWorkbench(state => state.frame?.actors.find(item => item.id === id));
  if (!actor) return missing;
  return (
    <>
      <Head name={actor.displayName} />
      <Fold title="变换" defaultOpen>
        <Value label="位置" value={actor.root.position.map(value => value.toFixed(3)).join(', ')} />
        <Value label="旋转" value={actor.root.rotation.map(value => value.toFixed(3)).join(', ')} />
      </Fold>
      <Fold title="本帧" defaultOpen><Values fields={actor.fields} /></Fold>
      <Fold title="原始记录"><Raw value={actor.rawJson} /></Fold>
      <Identity extra={[{ displayName: '角色', value: actor.id }]} />
    </>
  );
}
