import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isAbort } from '../../api/http';
import { readProjectLocation, type ProjectResourceLocation } from '../../api/project';
import { executionScopeDomain } from '../../api/resourceRegistration';
import { adapterCatalogCache, useAdapterCatalog } from '../../state/adapterCatalog';
import { authoringActions, useAuthoring, useAuthoringElements } from '../../state/authoring';
import { projectActions } from '../../state/project';
import { projectContents } from '../../state/projectContents';
import { authoringRoots, catalogEntryKey, catalogRoots, executionScopeNames, flatten, projectGraphKey, projectResourceKey, type ProjectNode } from '../../state/projectTree';
import { authoringFileReference, documentElementChoice, matchesReferenceChoice, referenceValueKey, useReferenceSelection, writeReferenceDrag, type ReferenceDragChoice } from '../../state/referenceSelection';
import { resourceCache, useAnimationLibrary } from '../../state/resources';
import { consoleActions, resourceActions, selectionActions } from '../../state/store';
import { usePanelApi } from '../../shell/panel';
import { panelInfo } from '../../shell/panelTypes';
import { openPanel } from '../../shell/layout';
import { Empty, PanelBar } from '../../ui/blocks';
import { Button, ContextMenu, MenuButton, TextInput, Tip } from '../../ui/controls';
import { ErrorLine } from '../../ui/ErrorLine';
import { VirtualList } from '../../ui/VirtualList';
import { AssetObjectPicker } from './AssetObjectPicker';
import { ProjectFiles } from './ProjectFiles';
import { DocumentCreation, type DocumentContentKind } from './DocumentCreation';
import styles from './project.module.css';

type Failure = { text: string; entryId: number | null };
type Row = { node: ProjectNode; depth: number; open: boolean };

// 照 Unity Project：左边文件夹树，右边当前文件夹的内容；面板窄时合成一列树。
// 单击在检查器查看，双击进入编辑器；从引用字段点“浏览”时按该字段筛选、定位当前值，双击填入。
export function ProjectPanel() {
  const panel = usePanelApi();
  useEffect(() => panel.setTitle(panelInfo.resources.title), [panel]);
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const element = root.current!;
    const owner = element.ownerDocument.defaultView as (Window & { ResizeObserver: typeof ResizeObserver }) | null;
    if (!owner) return;
    const observer = new owner.ResizeObserver(() => setWide(element.clientWidth >= 520));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { documents, directory, documentTypes, target, author } = useAuthoring(useShallow(state => ({
    documents: state.documents, directory: state.directory, documentTypes: state.documentTypes, target: state.target, author: state.author })));
  const features = useAuthoring(state => state.workspaceFeatures);
  const projectTools = features?.projectTools === true;
  const documentCreation = features?.documentCreation === true;
  useEffect(() => { if (directory === null) void authoringActions.listDocuments(); }, [directory]);
  const { field, browsing } = useReferenceSelection(useShallow(state => ({ field: state.field, browsing: state.browsing })));
  const picking = browsing && field?.catalog != null ? field : null;
  const pickingCatalog = picking?.catalog;
  const needsScopeNames = useMemo(() => pickingCatalog?.kind === 'ready'
    && pickingCatalog.items.some(item => item.targets[0].context !== ''), [pickingCatalog]);
  const scopeCatalog = useAdapterCatalog(executionScopeDomain, needsScopeNames);
  const scopeNames = useMemo(() => scopeCatalog.kind === 'ready' ? executionScopeNames(scopeCatalog.snapshot.domains) : new Map<string, string>(),
    [scopeCatalog]);
  const animation = useAnimationLibrary(picking === null);

  const { tree: contents } = projectContents(documents);
  const authoring = useMemo(() => authoringRoots(directory ?? [], contents, documentTypes,
    animation.kind === 'ready' ? animation.library.clips : []), [directory, contents, documentTypes, animation]);
  const referenceOf = (node: ProjectNode): { kind: string; choice: ReferenceDragChoice } | null => {
    const entry = node.entry;
    if (entry?.kind === 'catalog') {
      const { choice } = entry;
      return choice.conflict === null ? { kind: choice.targets[0].domain, choice } : null;
    }
    if (entry?.kind === 'document') {
      const document = entry.document;
      if (document.kind === 'timeline' || (document.kind === 'graph' && document.contentDomain === 'macro')) {
        return { kind: document.kind, choice: { value: document.identity, source: `${document.documentPath}/${document.rootFile}`, targets: [] } };
      }
      if (document.kind !== 'curve' && document.kind !== 'profile') return null;
      const projected = documents[document.documentPath]?.documentElements;
      const root = projected == null
        ? { ...document, relativePath: document.rootFile, jsonPath: '/' }
        : projected.find(element => element.jsonPath === '/' && element.kind === document.kind);
      if (root === undefined || root.relativePath === null || root.contentDomain === null || root.sourceIdentity === null) return null;
      return { kind: root.contentDomain,
        choice: documentElementChoice({ ...root, relativePath: root.relativePath, sourceIdentity: root.sourceIdentity }, null) };
    }
    const item = entry?.kind === 'content' && entry.node.target?.kind === 'item' ? entry.node.target.item : null;
    return item && (item.kind === 'graph' || item.kind === 'timeline')
      ? { kind: item.kind, choice: authoringFileReference(item) } : null;
  };
  const roots = useMemo(() => {
    if (pickingCatalog == null) return authoring;
    return pickingCatalog.kind === 'ready' ? catalogRoots(pickingCatalog, scopeNames) : [];
  }, [authoring, pickingCatalog, scopeNames]);
  const nodes = useMemo(() => flatten(roots), [roots]);
  const parents = useMemo(() => {
    const map = new Map<string, string>();
    const visit = (node: ProjectNode) => node.children.forEach(child => { map.set(child.key, node.key); visit(child); });
    roots.forEach(visit);
    return map;
  }, [roots]);

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([projectGraphKey, projectResourceKey]));
  const [selected, setSelected] = useState<string | null>(null);
  const [current, setCurrent] = useState(projectGraphKey);
  const [search, setSearch] = useState('');
  const [files, setFiles] = useState(false);
  const [resourceLocation, setResourceLocation] = useState<ProjectResourceLocation | null>(null);
  useEffect(() => {
    const locate = (value: unknown) => {
      const { resourceLocation: location } = readProjectLocation(value, 'Project.location');
      if (location === undefined) return;
      setResourceLocation(location);
      setFiles(true);
    };
    locate(panel.getParameters());
    const subscription = panel.onDidParametersChange(locate);
    return () => subscription.dispose();
  }, [panel]);
  const [creating, setCreating] = useState<DocumentContentKind | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const composition = target !== null && documents[target.documentPath].documentGraphs !== null &&
    (documents[target.documentPath].roles.entryGraph !== undefined || target.kind === 'graph' || target.kind === 'timeline');
  const elements = useAuthoringElements(projectTools && author && composition);
  const byKey = useMemo(() => new Map(nodes.map(node => [node.key, node])), [nodes]);

  const pickingId = picking?.id;
  useEffect(() => {
    if (pickingId !== undefined) setSearch('');
  }, [pickingId]);

  // 浏览引用字段时展开到当前值并选中它。
  const pickingValue = picking === null ? null : referenceValueKey(picking.value);
  useEffect(() => {
    if (picking === null) return;
    const hit = nodes.find(node => node.entry?.kind === 'catalog' && matchesReferenceChoice(node.entry.choice, picking));
    const ancestors: string[] = [];
    for (let key = hit ? parents.get(hit.key) : undefined; key !== undefined; key = parents.get(key)) ancestors.push(key);
    setExpanded(previous => new Set([...previous, ...ancestors]));
    setSelected(hit?.key ?? null);
    if (hit) setCurrent(ancestors[0] ?? hit.key);
    else if (roots.length) setCurrent(roots[0].key);
  }, [pickingId, pickingValue, picking?.configuration, nodes]);

  const perform = async (action: () => Promise<void>) => {
    setFailure(null);
    try { await action(); }
    catch (error) { if (!isAbort(error)) setFailure({ text: error instanceof Error ? error.message : String(error), entryId: consoleActions.error('Project', error) }); }
  };
  const toggle = (key: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const select = (node: ProjectNode) => {
    setSelected(node.key);
    setCreating(null);
    const entry = node.entry;
    if (entry === null) return;
    switch (entry.kind) {
      case 'document': void perform(() => projectActions.openDocument(entry.document.documentPath, 'inspect')); return;
      case 'content': if (entry.node.target !== null) void perform(() => projectActions.inspect(entry.node.target!)); return;
      case 'animation':
        resourceActions.inspect(entry.identity);
        openPanel('inspector');
        return;
      case 'catalog':
        selectionActions.select({ kind: 'catalog', id: catalogEntryKey(entry.choice.targets[0]) });
        openPanel('inspector');
        return;
    }
  };
  const open = (node: ProjectNode) => {
    const entry = node.entry;
    if (picking !== null && entry?.kind === 'catalog') {
      const { choice } = entry;
      if (choice.conflict !== null) setFailure({ text: choice.conflict, entryId: null });
      else {
        picking.choose(choice);
        setFailure(null);
        useReferenceSelection.setState({ browsing: false });
      }
      return;
    }
    if (entry?.kind === 'document') void perform(() => projectActions.openDocument(entry.document.documentPath));
    else if (entry?.kind === 'content' && entry.node.target !== null) void perform(() => projectActions.openContent(entry.node.target!));
    else if (node.children.length) { if (wide) setCurrent(node.key); else toggle(node.key); }
  };
  const create = (kind: DocumentContentKind) => { setFiles(false); setCreating(kind); };

  const query = search.trim().toLocaleLowerCase();
  const found = useMemo(() => query === '' ? [] : nodes.filter(node => node.entry !== null &&
    `${node.label} ${node.detail}`.toLocaleLowerCase().includes(query)), [nodes, query]);
  const treeRows = (folders: boolean): Row[] => {
    const rows: Row[] = [];
    const visit = (node: ProjectNode, depth: number) => {
      if (folders && node.entry !== null && node.children.length === 0) return;
      const open = expanded.has(node.key);
      rows.push({ node, depth, open });
      if (open) for (const child of node.children) visit(child, depth + 1);
    };
    roots.forEach(root => visit(root, 0));
    return rows;
  };
  const folderRows = wide && query === '' ? treeRows(true) : [];
  const folder = byKey.get(current) ?? roots[0];
  const listRows: Row[] = query !== '' ? found.map(node => ({ node, depth: 0, open: false }))
    : wide ? (folder?.children ?? []).map(node => ({ node, depth: 0, open: false })) : treeRows(false);
  const row = (item: Row, list: boolean) => {
    const { node, depth } = item;
    const expandable = node.children.length > 0 && !(list && (wide || query !== ''));
    const reference = referenceOf(node);
    const canManage = picking === null && (node.entry?.kind === 'document' || node.entry?.kind === 'content');
    const name = <button className={styles.treeName} draggable={reference !== null}
      onDragStart={event => { if (reference !== null) writeReferenceDrag(event.dataTransfer, reference.kind, reference.choice); }}
      onClick={() => {
        if (!list) { setCurrent(node.key); if (!expanded.has(node.key)) toggle(node.key); }
        else if (node.entry === null && !wide) toggle(node.key);
        else if (picking === null) select(node);
        else setSelected(node.key);
      }}
      onDoubleClick={() => list ? open(node) : undefined}>
      <i className={node.entry === null ? styles.folderIcon : styles.itemIcon} style={{ ['--kind' as string]: node.color }} />
      <span>{node.label}</span>
      {query !== '' ? <small>{node.location}</small> : node.detail && <small>{node.detail}</small>}
    </button>;
    return <div className={styles.treeRow} style={{ paddingLeft: 4 + depth * 12 }}
      aria-selected={list ? selected === node.key : current === node.key && wide}>
      <button className={styles.arrow} tabIndex={-1} aria-label={`${item.open ? '收起' : '展开'} ${node.label}`} disabled={!expandable}
        onClick={() => toggle(node.key)}>{expandable ? item.open ? '▾' : '▸' : ''}</button>
      {canManage ? <ContextMenu entries={[
        { label: '打开', onSelect: () => open(node) },
        { label: '在检查器中管理', onSelect: () => select(node) },
      ]}>{name}</ContextMenu> : name}
    </div>;
  };
  const selectedNode = selected === null ? undefined : byKey.get(selected);
  const status = selectedNode ? `${selectedNode.location ? `${selectedNode.location}/` : ''}${selectedNode.label}`
    : query !== '' ? `找到 ${found.length} 项` : folder ? folder.key.startsWith('files:') ? folder.key.slice(6) : folder.label : '';
  const pendingReason = pickingCatalog?.kind === 'unavailable' ? pickingCatalog.reason : directory === null ? '正在读取作者内容' : null;

  return <div ref={root} className={styles.root}>
    <PanelBar>
      <TextInput aria-label="搜索 Project" placeholder="搜索图和资源…" value={search} onChange={event => setSearch(event.currentTarget.value)} />
      {documentCreation && <MenuButton label="新建" caret entries={[
        { label: projectTools ? '图或资源' : '作者文档', onSelect: () => create('document') },
        ...(projectTools ? [
          { kind: 'separator' as const },
          { label: '在当前文档中新建 Timeline', disabled: !composition, onSelect: () => create('timeline') },
          { label: '在当前文档中新建共享子图', disabled: !composition, onSelect: () => create('macro') },
        ] : []),
      ]}>新建</MenuButton>}
      <MenuButton label="Project 更多操作" variant="ghost" iconOnly entries={[
        { label: '刷新资源目录', onSelect: () => {
          void adapterCatalogCache.refresh();
          resourceCache.refreshLibrary();
        } },
        ...(projectTools ? [{ label: files ? '返回 Project' : '查看工作区文件（排查）', onSelect: () => setFiles(!files) }] : []),
      ]}>⋮</MenuButton>
    </PanelBar>
    {picking !== null && <div className={styles.picking}>
      <span>正在为「{picking.name}」选择{pickingCatalog?.kind === 'ready' && ' · 双击填入，或拖到字段上'}</span>
      {selectedNode?.entry?.kind === 'catalog' && <Button variant="ghost" onClick={() => select(selectedNode)}>查看资源</Button>}
      <Button variant="ghost" onClick={() => useReferenceSelection.setState({ browsing: false })}>取消</Button>
    </div>}
    {browsing && field?.resourceObjects !== undefined && <AssetObjectPicker key={field.id} fieldName={field.name} selection={field.resourceObjects} />}
    {failure && <ErrorLine {...failure} />}
    {scopeCatalog.kind === 'failed' && <ErrorLine {...scopeCatalog.failure} />}
    {features?.animationLibrary && animation.kind === 'unavailable' &&
      <ErrorLine text={`动画素材库 · ${animation.reason}`} entryId={null} />}
    {Object.entries(documents).filter(([, document]) => document.documentError !== null).map(([key, document]) =>
      <ErrorLine key={key} text={`${key}：${document.documentError}`} entryId={null} />)}
    {creating !== null ? <div className={styles.contentDetails}>
      <DocumentCreation key={creating} kind={creating} skill={composition && target !== null ? target.documentPath : null}
        elements={elements} onDone={() => setCreating(null)} />
    </div> : files ? <div className={styles.body}><ProjectFiles key={resourceLocation?.requestId ?? 'browse'} location={resourceLocation} /></div>
      : <div className={styles.columns} data-wide={wide || undefined}>
        {wide && query === '' && <VirtualList className={styles.folders} count={folderRows.length} rowHeight={22} label="Project 文件夹"
          render={index => row(folderRows[index], false)} />}
        {listRows.length === 0 ? <Empty text={pendingReason ?? (query !== '' ? '没有匹配的内容' : picking !== null ? '当前字段没有可选资源' : '这个文件夹是空的')} />
          : <VirtualList className={styles.items} count={listRows.length} rowHeight={22} label="Project 内容"
            revealIndex={Math.max(0, listRows.findIndex(item => item.node.key === selected))} revealKey={`${picking?.id}/${selected}/${current}`}
            render={index => row(listRows[index], true)} />}
      </div>}
    <Tip name={status}><div className={styles.status} data-name>{status}</div></Tip>
  </div>;
}
