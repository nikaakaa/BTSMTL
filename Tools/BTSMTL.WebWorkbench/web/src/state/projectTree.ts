import type { AdapterCatalogDomain, AdapterCatalogItem } from '../api/authoring';
import type { AnimationClip } from '../api/types';
import { executionScopeDomain } from '../api/resourceRegistration';
import type { DocumentType, WorkspaceDocumentInfo } from '../api/workspaceDocuments';
import type { ContentNode } from './projectContents';
import type { ReferenceCatalog, ResourceReferenceChoice } from './referenceSelection';

export type ProjectEntry =
  | { kind: 'document'; document: WorkspaceDocumentInfo }
  | { kind: 'content'; node: ContentNode }
  | { kind: 'catalog'; choice: ResourceReferenceChoice }
  | { kind: 'animation'; identity: string }

export interface ProjectNode {
  key: string;
  label: string;
  detail: string;
  color: string;
  entry: ProjectEntry | null;
  children: ProjectNode[];
  // 所在位置，搜索结果与底部路径栏显示。
  location: string;
}

const colors = {
  folder: 'var(--text-disabled)', timeline: 'var(--track-anim)', graph: 'var(--node-flow)',
  curve: 'var(--track-motion)', profile: 'var(--node-cmp)', resource: 'var(--node-anim)', mapping: 'var(--node-cam)',
};

export const projectGraphKey = 'authoring:graphs';
export const projectResourceKey = 'authoring:resources';

export const catalogEntryKey = (item: Pick<AdapterCatalogItem, 'value' | 'context'>) => JSON.stringify([item.value, item.context]);
const isFilePath = (value: string) => /^(Assets|Packages)\//.test(value);
const folder = (key: string, label: string, location: string, children: ProjectNode[], detail = ''): ProjectNode =>
  ({ key, label, detail, color: colors.folder, entry: null, children, location });

function contentNode(node: ContentNode, location: string): ProjectNode {
  return { key: `content:${node.key}`, label: node.label, detail: node.description, color: colors.graph,
    entry: { kind: 'content', node }, children: node.children.map(child => contentNode(child, `${location}/${node.label}`)), location };
}

function documentNode(document: WorkspaceDocumentInfo, opened: ContentNode | undefined, location: string, color: string): ProjectNode {
  const label = opened?.label ?? document.name;
  return { key: `document:${document.documentPath}`, label, detail: '', color,
    entry: { kind: 'document', document }, location,
    children: opened?.children.map(child => contentNode(child, `${location}/${label}`)) ?? [] };
}

function byDomain(documents: WorkspaceDocumentInfo[], location: string, color: string, opened: Map<string, ContentNode>): ProjectNode[] {
  const groups = new Map<string, WorkspaceDocumentInfo[]>();
  for (const document of documents) groups.set(document.contentDomain ?? '', [...groups.get(document.contentDomain ?? '') ?? [], document]);
  if (groups.size === 1) return documents.map(document => documentNode(document, opened.get(document.documentPath), location, color));
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([domain, items]) =>
    folder(`${location}/${domain}`, domain || '未分类', location,
      items.map(document => documentNode(document, opened.get(document.documentPath), `${location}/${domain}`, color)), `${items.length}`));
}

export function authoringRoots(directory: readonly WorkspaceDocumentInfo[], contents: readonly ContentNode[],
  types: readonly DocumentType[], animations: readonly AnimationClip[]): ProjectNode[] {
  const opened = new Map(contents.flatMap(root => root.target?.kind === 'item' ? [[root.target.item.owner, root] as const] : []));
  const byKind = new Map<WorkspaceDocumentInfo['kind'], WorkspaceDocumentInfo[]>();
  for (const document of directory) {
    const group = byKind.get(document.kind);
    if (group === undefined) byKind.set(document.kind, [document]);
    else group.push(document);
  }
  const sorted = (kind: WorkspaceDocumentInfo['kind']) => (byKind.get(kind) ?? []).sort((a, b) => a.name.localeCompare(b.name));
  const graphs = sorted('graph').map(document => documentNode(document, opened.get(document.documentPath), '图', colors.graph));
  const resources: ProjectNode[] = [];
  for (const { id, displayName } of types) {
    if (id === 'graph' || id === 'variables' || id === 'scenario') continue;
    const documents = sorted(id);
    if (documents.length === 0) continue;
    const location = `资源/${displayName}`;
    const color = id === 'timeline' ? colors.timeline : id === 'curve' ? colors.curve : id === 'profile' ? colors.profile : colors.resource;
    const children = id === 'curve' || id === 'profile' ? byDomain(documents, location, color, opened)
      : documents.map(document => documentNode(document, opened.get(document.documentPath), location, color));
    resources.push(folder(`${projectResourceKey}/${id}`, displayName, '资源', children, `${documents.length}`));
  }
  if (animations.length > 0) {
    const location = '资源/动画';
    const children = animations.map((clip): ProjectNode => ({
      key: `animation:${clip.resource.identity}`, label: clip.name, detail: clip.category, location,
      color: colors.resource, entry: { kind: 'animation', identity: clip.resource.identity }, children: [],
    }));
    resources.push(folder(`${projectResourceKey}/animations`, '动画', '资源', children, String(children.length)));
  }
  return [
    folder(projectGraphKey, '图', '', graphs),
    folder(projectResourceKey, '资源', '', resources),
  ];
}

// 同名资源（如多个 ActorDefinition）补上能区分它们的最短上级目录。
function distinctNames(values: readonly { value: string; display: string }[]): Map<string, string> {
  const names = new Map<string, string>();
  const byDisplay = new Map<string, string[]>();
  for (const item of values) byDisplay.set(item.display, [...new Set([...byDisplay.get(item.display) ?? [], item.value])]);
  for (const [display, group] of byDisplay) {
    if (group.length === 1) { names.set(group[0], display); continue; }
    const parts = group.map(value => value.split('/').slice(0, -1));
    for (const [index, value] of group.entries()) {
      let depth = 1;
      while (depth < parts[index].length && parts.some((other, at) => at !== index &&
        other.slice(-depth).join('/') === parts[index].slice(-depth).join('/'))) depth++;
      names.set(value, `${display}（${parts[index].slice(-depth).join('/')}）`);
    }
  }
  return names;
}

// 角色（执行范围）的作者可读名字：值 → 名字。
export const executionScopeNames = (domains: readonly AdapterCatalogDomain[]) =>
  distinctNames(domains.filter(group => group.domain === executionScopeDomain).flatMap(group => group.items));

// Project 列出的目录项；resource-objects 只供“选文件内对象”使用，同一文件已以具体类型出现。
export const projectCatalogItems = (domains: readonly AdapterCatalogDomain[]): AdapterCatalogItem[] =>
  domains.filter(group => group.domain !== 'resource-objects')
    .flatMap(group => group.items.map(item => ({ ...item, adapter: group.adapter, domain: group.domain })));

// 引擎资源：文件路径按文件夹展开，文件内对象挂在文件下；按角色配置的映射名按“角色 → 类型”分组。
export function catalogRoots(catalog: Extract<ReferenceCatalog<ResourceReferenceChoice>, { kind: 'ready' }>, scopes: ReadonlyMap<string, string>): ProjectNode[] {
  const scopeName = (context: string) => context === '' ? '通用' : scopes.get(context) ?? context;
  const entries = new Map<string, ResourceReferenceChoice>();
  for (const choice of catalog.items) {
    const key = catalogEntryKey(choice.targets[0]);
    if (!entries.has(key)) entries.set(key, choice);
  }

  type File = { own: ResourceReferenceChoice[]; parts: ResourceReferenceChoice[] };
  type Folder = { folders: Map<string, Folder>; files: Map<string, File> };
  const tree: Folder = { folders: new Map(), files: new Map() };
  const mapping = new Map<string, ResourceReferenceChoice[]>();
  for (const choice of entries.values()) {
    const { value, context } = choice.targets[0];
    if (!isFilePath(value)) {
      const choices = mapping.get(context);
      if (choices === undefined) mapping.set(context, [choice]);
      else choices.push(choice);
      continue;
    }
    const hash = value.indexOf('#');
    const file = hash < 0 ? value : value.slice(0, hash);
    const segments = file.split('/');
    let at = tree;
    for (const segment of segments.slice(0, -1)) {
      let next = at.folders.get(segment);
      if (next === undefined) at.folders.set(segment, next = { folders: new Map(), files: new Map() });
      at = next;
    }
    const name = segments[segments.length - 1];
    const entry = at.files.get(name) ?? { own: [], parts: [] };
    at.files.set(name, entry);
    (hash < 0 ? entry.own : entry.parts).push(choice);
  }
  const catalogNode = (choice: ResourceReferenceChoice, label: string, location: string): ProjectNode => {
    const target = choice.targets[0];
    return {
      key: `catalog:${catalogEntryKey(target)}`, label: target.context === '' ? label : `${label}（${scopeName(target.context)}）`,
      detail: target.domain, color: colors.resource, entry: { kind: 'catalog', choice }, children: [], location,
    };
  };
  const build = (node: Folder, path: string): ProjectNode[] => [
    ...[...node.folders].sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => {
      let label = name, at = child;
      while (at.files.size === 0 && at.folders.size === 1) {
        const [next, inner] = [...at.folders][0];
        label = `${label}/${next}`;
        at = inner;
      }
      return folder(`files:${path}/${label}`, label, path, build(at, `${path}/${label}`));
    }),
    ...[...node.files].sort(([a], [b]) => a.localeCompare(b)).flatMap(([name, file]) => {
      const location = `${path}/${name}`;
      const parts = file.parts.map(choice => catalogNode(choice, choice.name, location))
        .sort((a, b) => a.label.localeCompare(b.label));
      if (file.own.length === 0) return [folder(`files:${location}`, name, path, parts)];
      return file.own.map((choice, index) => ({ ...catalogNode(choice, index === 0 ? name : choice.name, path),
        children: index === 0 ? parts : [] }));
    }),
  ];
  const files = folder('engine', '引擎资源', '', build(tree, '引擎资源'));
  const domain = catalog.referenceKind;
  const mappings = folder('mapping', '角色映射', '', [...mapping].sort(([a], [b]) => scopeName(a).localeCompare(scopeName(b)))
    .map(([context, choices]) => {
      const location = `角色映射/${scopeName(context)}`;
      const group = folder(`mapping:${context}:${domain}`, domain, location,
        choices.map(choice => ({ ...catalogNode(choice, choice.name, `${location}/${domain}`), label: choice.name, color: colors.mapping }))
          .sort((a, b) => a.label.localeCompare(b.label)), `${choices.length}`);
      return folder(`mapping:${context}`, scopeName(context), '角色映射', [group]);
    }));
  return [files, mappings].filter(root => root.children.length !== 0);
}

// 树中可被搜索与选中的全部节点，按深度优先顺序。
export function flatten(roots: readonly ProjectNode[]): ProjectNode[] {
  const result: ProjectNode[] = [];
  const visit = (node: ProjectNode) => { result.push(node); node.children.forEach(visit); };
  roots.forEach(visit);
  return result;
}
