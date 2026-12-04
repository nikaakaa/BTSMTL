import { useEffect, useMemo, useState } from 'react';
import { executionScopeDomain, resourceRegistrationApi, scopeQueryKey, type AuthoringScope, type ResourceReferenceMetadata, type ScopeQuery } from '../api/resourceRegistration';
import { adapterCatalogCache, resourceCatalogChoices, useAdapterCatalog, type CatalogState } from './adapterCatalog';
import { authoringDocument, timelinePath, useAuthoring, useCurrentDocument } from './authoring';
import type { JsonObject } from './skillJson';
import type { ReferenceCatalog, ResourceReferenceChoice } from './referenceSelection';
import { consoleActions, useWorkbench } from './store';

export type EffectiveScope = { value: string | null; source: 'timeline' | 'document' | 'scene' | null };

// 文档指定的角色；未指定时为 null（技能编译覆盖全部授予它的角色）。
export const documentScope = (execution: { previewScope: string | null; runtimeScope: string | null }) =>
  execution.runtimeScope ?? execution.previewScope;

// 快速预览场景里实际使用的角色。
export const useSceneScope = () => useWorkbench(({ quickPreview: { description } }) =>
  description.kind === 'ready' || description.kind === 'failed' ? description.reply?.data?.actorScope ?? null : null);

// 一套角色：Timeline 单独指定的优先，其次文档指定的角色，都没指定时用快速预览场景里的角色。
export function useEffectiveScope(timelineScope: string | null = null): EffectiveScope {
  const document = useAuthoring(state => documentScope(authoringDocument(state).execution));
  const scene = useSceneScope();
  if (timelineScope !== null) return { value: timelineScope, source: 'timeline' };
  if (document !== null) return { value: document, source: 'document' };
  return scene !== null ? { value: scene, source: 'scene' } : { value: null, source: null };
}

type UnavailableScope = { kind: 'unavailable'; reason: string };
type ResourceScopeResult = { kind: 'ready'; scope: AuthoringScope } | UnavailableScope;
type ResourceScopeState = ResourceScopeResult | { kind: 'loading' };
type ResourceScopeRequest = { kind: 'request'; revision: string; query: ScopeQuery };
type Selection = ResourceReferenceMetadata['selection'];
const noScope = { kind: 'unavailable', reason: '还没有可用的角色：开启快速预览后按预览场景里的角色列出资源。' } satisfies UnavailableScope;
const unreadCatalog = { kind: 'unread' } satisfies CatalogState;
let scopeCache: { revision: string; requests: Map<string, Promise<ResourceScopeResult>> } | null = null;

function resourceScopeRequest(catalog: CatalogState, value: string | null): ResourceScopeRequest | UnavailableScope | { kind: 'loading' } {
  if (value === null) return noScope;
  if (catalog.kind === 'failed') return { kind: 'unavailable', reason: catalog.failure.text };
  if (catalog.kind !== 'ready') return { kind: 'loading' };
  const items = catalog.snapshot.domains.filter(group => group.domain === executionScopeDomain)
    .flatMap(group => group.items.filter(item => item.value === value).map(item => ({ adapter: group.adapter, scope: item.value })));
  if (items.length === 0) return { kind: 'unavailable', reason: `执行 Scope 不在正式目录中，原字符串已保留：${value}` };
  if (items.length > 1) return { kind: 'unavailable', reason: `执行 Scope 命中多个适配者目录条目：${value}` };
  return { kind: 'request', revision: catalog.snapshot.revision, query: items[0] };
}

function readResourceScope({ revision, query }: ResourceScopeRequest): Promise<ResourceScopeResult> {
  if (scopeCache?.revision !== revision) scopeCache = { revision, requests: new Map() };
  const key = scopeQueryKey(query);
  let request = scopeCache.requests.get(key);
  if (request === undefined) {
    request = resourceRegistrationApi.readScope(query).then<ResourceScopeResult, ResourceScopeResult>(
      scope => ({ kind: 'ready', scope }),
      error => {
        consoleActions.error('资源执行范围', error);
        return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) };
      });
    scopeCache.requests.set(key, request);
  }
  return request;
}

function useResourceScope(value: string | null): ResourceScopeState {
  const catalog = useAdapterCatalog(executionScopeDomain, value !== null);
  const request = useMemo(() => resourceScopeRequest(catalog, value), [catalog, value]);
  const [result, setResult] = useState<{ request: ResourceScopeRequest; state: ResourceScopeResult } | null>(null);
  useEffect(() => {
    if (request.kind !== 'request') return;
    let active = true;
    void readResourceScope(request).then(state => {
      if (active) setResult({ request, state });
    });
    return () => { active = false; };
  }, [request]);
  return request.kind !== 'request' ? request
    : result?.request === request ? result.state : { kind: 'loading' };
}

function resourceChoicesForScope(catalog: CatalogState, scope: ResourceScopeState, domain: string,
  selection: Selection, scopeRequired: boolean): ReferenceCatalog<ResourceReferenceChoice> {
  if (catalog.kind === 'failed') return { kind: 'unavailable', reason: catalog.failure.text };
  if (catalog.kind !== 'ready') return { kind: 'unavailable', reason: '正在读取正式适配者资源目录。' };
  if ((scopeRequired || selection === 'mapped') && scope.kind !== 'ready')
    return { kind: 'unavailable', reason: scope.kind === 'loading' ? '正在读取实际执行 Scope。' : scope.reason };
  return resourceCatalogChoices(catalog.snapshot, domain, scope.kind === 'ready' ? scope.scope.context : '', selection !== 'mapped');
}

export async function readResourceChoicesForScope(value: string | null, domain: string, selection: Selection, scopeRequired: boolean) {
  const [catalog, scopes] = await Promise.all([
    adapterCatalogCache.ensure(domain),
    value === null ? unreadCatalog : adapterCatalogCache.ensure(executionScopeDomain),
  ]);
  const request = resourceScopeRequest(scopes, value);
  const scope = request.kind === 'request' ? await readResourceScope(request) : request;
  return resourceChoicesForScope(catalog, scope, domain, selection, scopeRequired);
}

export function useResourceChoicesForScope(value: string | null, domain: string, selection: Selection, enabled = true) {
  const catalog = useAdapterCatalog(domain, enabled);
  const scope = useResourceScope(enabled ? value : null);
  const choices = useMemo(() => resourceChoicesForScope(catalog, scope, domain, selection, value !== null), [catalog, scope, domain, selection, value]);
  return { choices, scope };
}

export function useTimelineResourceCatalog(documentId: string, domain: string, enabled: boolean): ReferenceCatalog<ResourceReferenceChoice> {
  const { document } = useCurrentDocument(enabled ? timelinePath(documentId) : null);
  const { value } = useEffectiveScope((document as JsonObject | null)?.m_AuthoringScope as string | null ?? null);
  return useResourceChoicesForScope(value, domain, 'asset', enabled).choices;
}
