import { useEffect } from 'react';
import { create } from 'zustand';
import { authoringApi, type AdapterCatalogItem, type AdapterCatalogSnapshot } from '../api/authoring';
import { resourceReferenceChoice, type ReferenceCatalog, type ResourceReferenceChoice } from './referenceSelection';
import { consoleActions } from './store';

type CatalogResult = { kind: 'ready'; snapshot: AdapterCatalogSnapshot }
  | { kind: 'failed'; failure: { text: string; entryId: number | null } };
export type CatalogState = CatalogResult | { kind: 'unread' | 'loading' };

const unread = { kind: 'unread' } satisfies CatalogState;
const useCatalogs = create<ReadonlyMap<string | null, CatalogState>>(() => new Map());

const choicesByCatalog = new WeakMap<AdapterCatalogSnapshot, Map<string, ReferenceCatalog<ResourceReferenceChoice>>>();

export function resourceCatalogChoices(snapshot: AdapterCatalogSnapshot, domain: string, context: string,
  includeGlobal: boolean): ReferenceCatalog<ResourceReferenceChoice> {
  let choices = choicesByCatalog.get(snapshot);
  if (choices === undefined) {
    choices = new Map();
    choicesByCatalog.set(snapshot, choices);
  }
  const key = JSON.stringify([domain, context, includeGlobal]);
  const cached = choices.get(key);
  if (cached !== undefined) return cached;
  const values = new Map<string, AdapterCatalogItem[]>();
  for (const group of snapshot.domains.filter(group => group.domain === domain))
    for (const item of group.items.filter(item => item.context === context || (includeGlobal && item.context === '')))
      values.set(item.value, [...values.get(item.value) ?? [], { ...item, adapter: group.adapter, domain: group.domain }]);
  const items = [...values.values()].flatMap(entries => {
    const exact = entries.filter(item => item.context === context);
    const selected = exact.length !== 0 ? exact : entries;
    const conflict = selected.length > 1 ? `资源目录里有 ${selected.length} 条相同的「${selected[0].value}」，无法确定用哪一条。` : null;
    return selected.map(item => resourceReferenceChoice(item, conflict));
  });
  const result = { kind: 'ready', referenceKind: domain, items,
    invalidReason: '找不到这个资源，可能已改名、删除或不属于当前角色；原值没有改动。' } satisfies ReferenceCatalog<ResourceReferenceChoice>;
  choices.set(key, result);
  return result;
}

const pending = new Map<string | null, Promise<CatalogResult>>();

function refresh(domain: string | null): Promise<CatalogResult> {
  const update = (value: CatalogState) => useCatalogs.setState(state => new Map(state).set(domain, value), true);
  const run = async (): Promise<CatalogResult> => {
    const current = useCatalogs.getState().get(domain);
    const known = current?.kind === 'ready' ? current.snapshot : undefined;
    if (known === undefined) update({ kind: 'loading' });
    try {
      const snapshot = await authoringApi.catalog({ domain, known });
      if (current?.kind === 'ready' && snapshot === current.snapshot) return current;
      const result = { kind: 'ready', snapshot } satisfies CatalogResult;
      update(result);
      return result;
    } catch (error) {
      const result = { kind: 'failed', failure: { text: error instanceof Error ? error.message : String(error),
        entryId: consoleActions.error('资源目录', error) } } satisfies CatalogResult;
      update(result);
      return result;
    }
  };
  const active = pending.get(domain);
  const request = active === undefined ? run() : active.then(run);
  pending.set(domain, request);
  void request.then(() => { if (pending.get(domain) === request) pending.delete(domain); });
  return request;
}

export const adapterCatalogCache = {
  ensure(domain: string | null): Promise<CatalogResult> {
    const active = pending.get(domain);
    if (active !== undefined) return active;
    const current = useCatalogs.getState().get(domain);
    return current?.kind === 'ready' ? Promise.resolve(current) : refresh(domain);
  },
  refresh() {
    return Promise.all([...useCatalogs.getState().keys()].map(refresh));
  },
};

export function useAdapterCatalog(domain: string | null, enabled = true): CatalogState {
  const catalog = useCatalogs(state => enabled ? state.get(domain) ?? unread : unread);
  useEffect(() => { if (enabled) void adapterCatalogCache.ensure(domain); }, [domain, enabled]);
  return catalog;
}
