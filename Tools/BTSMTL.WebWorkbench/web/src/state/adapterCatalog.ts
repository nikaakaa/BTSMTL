import { create } from 'zustand';
import type { AdapterCatalogDomain, AdapterCatalogItem, readAdapterCatalog } from '../api/authoring';
import { resourceReferenceChoice, type ReferenceCatalog, type ResourceReferenceChoice } from './referenceSelection';
import { consoleActions } from './store';

export type AdapterCatalogSnapshot = { readonly revision: string; readonly domains: readonly AdapterCatalogDomain[] };
type CatalogResult = { kind: 'ready'; snapshot: AdapterCatalogSnapshot }
  | { kind: 'failed'; failure: { text: string; entryId: number | null } };
export type CatalogState = CatalogResult | { kind: 'unread' | 'loading' };
type CatalogReader = (revision: string | null) => Promise<ReturnType<typeof readAdapterCatalog>>;

export const useAdapterCatalog = create<CatalogState>(() => ({ kind: 'unread' }));

const choicesByCatalog = new WeakMap<AdapterCatalogSnapshot, Map<string, ReferenceCatalog<ResourceReferenceChoice>>>();

export function resourceCatalogChoices(snapshot: AdapterCatalogSnapshot, domain: string, context: string): ReferenceCatalog<ResourceReferenceChoice> {
  let choices = choicesByCatalog.get(snapshot);
  if (choices === undefined) {
    choices = new Map();
    choicesByCatalog.set(snapshot, choices);
  }
  const key = JSON.stringify([domain, context]);
  const cached = choices.get(key);
  if (cached !== undefined) return cached;
  const values = new Map<string, AdapterCatalogItem[]>();
  for (const group of snapshot.domains.filter(group => group.domain === domain))
    for (const item of group.items.filter(item => item.context === context || item.context === ''))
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

let snapshot: AdapterCatalogSnapshot | null = null;
let pending: Promise<CatalogResult> | null = null;

function refresh(read: CatalogReader): Promise<CatalogResult> {
  const run = async (): Promise<CatalogResult> => {
    const current = useAdapterCatalog.getState();
    if (current.kind !== 'ready') useAdapterCatalog.setState({ kind: 'loading' }, true);
    try {
      const response = await read(snapshot?.revision ?? null);
      if (response.changed) snapshot = { revision: response.revision, domains: response.domains };
      else if (current.kind === 'ready') return current;
      const result = { kind: 'ready' as const, snapshot: snapshot! };
      useAdapterCatalog.setState(result, true);
      return result;
    } catch (error) {
      const result = { kind: 'failed' as const, failure: { text: error instanceof Error ? error.message : String(error),
        entryId: consoleActions.error('资源目录', error) } };
      useAdapterCatalog.setState(result, true);
      return result;
    }
  };
  const request = pending === null ? run() : pending.then(run);
  pending = request;
  void request.then(() => { if (pending === request) pending = null; });
  return request;
}

export const adapterCatalogCache = {
  ensure(read: CatalogReader): Promise<CatalogResult> {
    if (pending !== null) return pending;
    const current = useAdapterCatalog.getState();
    return current.kind === 'ready' ? Promise.resolve(current) : refresh(read);
  },
  refresh,
};
