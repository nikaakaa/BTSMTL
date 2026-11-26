import { useEffect, useMemo, useState } from 'react';
import { executionScopeDomain, resourceRegistrationApi, scopeQueryKey, type AuthoringScope, type ScopeQuery } from '../api/resourceRegistration';
import { authoringApi } from '../api/authoring';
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
export const useSceneScope = () => useWorkbench(state => state.quickPreview.description.kind === 'ready'
  ? state.quickPreview.description.reply.data?.actorScope ?? null : null);

// 一套角色：Timeline 单独指定的优先，其次文档指定的角色，都没指定时用快速预览场景里的角色。
export function useEffectiveScope(timelineScope: string | null = null): EffectiveScope {
  const document = useAuthoring(state => documentScope(authoringDocument(state).execution));
  const scene = useSceneScope();
  if (timelineScope !== null) return { value: timelineScope, source: 'timeline' };
  if (document !== null) return { value: document, source: 'document' };
  return scene !== null ? { value: scene, source: 'scene' } : { value: null, source: null };
}

export type ResourceScopeState = { kind: 'ready'; scope: AuthoringScope } | { kind: 'loading' } | { kind: 'unavailable'; reason: string };
const noScope = { kind: 'unavailable', reason: '还没有可用的角色：开启快速预览后按预览场景里的角色列出资源。' } satisfies ResourceScopeState;
let scopeCache: { revision: string; requests: Map<string, Promise<ResourceScopeState>> } | null = null;

function readResourceScope(revision: string, query: ScopeQuery): Promise<ResourceScopeState> {
  if (scopeCache?.revision !== revision) scopeCache = { revision, requests: new Map() };
  const key = scopeQueryKey(query);
  let request = scopeCache.requests.get(key);
  if (request === undefined) {
    request = resourceRegistrationApi.readScope(query).then<ResourceScopeState, ResourceScopeState>(
      scope => ({ kind: 'ready', scope }),
      error => {
        consoleActions.error('资源执行范围', error);
        return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) };
      });
    scopeCache.requests.set(key, request);
  }
  return request;
}

export function useResourceScope(value: string | null): ResourceScopeState {
  const catalog = useAdapterCatalog();
  useEffect(() => { void adapterCatalogCache.ensure(authoringApi.catalog); }, []);
  const items = catalog.kind === 'ready' && value !== null ? catalog.snapshot.domains.filter(group => group.domain === executionScopeDomain)
    .flatMap(group => group.items.filter(item => item.value === value).map(item => ({ adapter: group.adapter, scope: item.value }))) : [];
  const query = items.length === 1 ? items[0] : null;
  const key = JSON.stringify([catalog.kind === 'ready' ? catalog.snapshot.revision : null, query === null ? null : scopeQueryKey(query)]);
  const [result, setResult] = useState<{ key: string; state: ResourceScopeState } | null>(null);
  useEffect(() => {
    if (query === null || catalog.kind !== 'ready') return;
    let active = true;
    void readResourceScope(catalog.snapshot.revision, query).then(state => {
      if (active) setResult({ key, state });
    });
    return () => { active = false; };
  }, [key]);
  if (catalog.kind === 'failed') return { kind: 'unavailable', reason: catalog.failure.text };
  if (catalog.kind !== 'ready') return { kind: 'loading' };
  if (value === null) return noScope;
  if (items.length === 0) return { kind: 'unavailable', reason: `执行 Scope 不在正式目录中，原字符串已保留：${value}` };
  if (items.length > 1) return { kind: 'unavailable', reason: `执行 Scope 命中多个适配者目录条目：${value}` };
  return result?.key === key ? result.state : { kind: 'loading' };
}

export function resourceChoicesForScope(catalog: CatalogState, scope: ResourceScopeState, domain: string,
  scopeRequired: boolean): ReferenceCatalog<ResourceReferenceChoice> {
  if (catalog.kind === 'failed') return { kind: 'unavailable', reason: catalog.failure.text };
  if (catalog.kind !== 'ready') return { kind: 'unavailable', reason: '正在读取正式适配者资源目录。' };
  if (scopeRequired && scope.kind !== 'ready')
    return { kind: 'unavailable', reason: scope.kind === 'loading' ? '正在读取实际执行 Scope。' : scope.reason };
  return resourceCatalogChoices(catalog.snapshot, domain, scope.kind === 'ready' ? scope.scope.context : '');
}

export function useTimelineResourceCatalog(documentId: string, domain: string): ReferenceCatalog<ResourceReferenceChoice> {
  const { document } = useCurrentDocument(timelinePath(documentId));
  const { value } = useEffectiveScope((document as JsonObject | null)?.m_AuthoringScope as string | null ?? null);
  const scope = useResourceScope(value);
  const catalog = useAdapterCatalog();
  const scopeRequired = value !== null;
  return useMemo(() => resourceChoicesForScope(catalog, scope, domain, scopeRequired), [catalog, scope, domain, scopeRequired]);
}
