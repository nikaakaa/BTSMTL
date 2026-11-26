import { getJson, postJson, putJson, query } from './http';
import { array, boolean, choice, hosted, nullable, object, optional, text, type Decoder } from './playerRecords';
import { readExecutionScopeSelection, type ExecutionScopeSelection } from './resourceRegistration';
import type { SourceFile } from './types';

export const workspaceDocumentKinds = ['skill', 'timeline', 'curve', 'profile', 'scenario', 'variables', 'graph'] as const;
export type StorageRoles = Partial<Record<'transitionOrder' | 'timelineOwnership' | 'entryGraph' | 'displayName', string>>;
export const readStorageRoles: Decoder<StorageRoles> = object({ transitionOrder: optional(text), timelineOwnership: optional(text), entryGraph: optional(text), displayName: optional(text) });
const documentFields = {
  kind: choice(...workspaceDocumentKinds), identity: text, name: text, documentPath: text,
  rootFile: nullable(text), revision: text, sourceIdentity: text, contentDomain: nullable(text), scope: nullable(text),
  authoringType: optional(text),
  roles: readStorageRoles,
};
const readDocumentType = object({ id: choice(...workspaceDocumentKinds), displayName: text, rootType: nullable(text), directory: text, rootFile: nullable(text) });
export type DocumentType = ReturnType<typeof readDocumentType>;
const readWorkspaceFeatures = object({ projectTools: boolean, animationLibrary: boolean, documentCreation: boolean,
  sharedGraphReferrers: optional(boolean) });
export type WorkspaceFeatures = ReturnType<typeof readWorkspaceFeatures>;
const readDocumentTypes = object({ types: array(readDocumentType), features: readWorkspaceFeatures });
export const readWorkspaceDocumentInfo = object(documentFields);
const readDocument = readWorkspaceDocumentInfo;
export type WorkspaceDocumentInfo = ReturnType<typeof readDocument>;

const readFiles = (value: unknown, path = 'WorkspaceDocument.files'): Record<string, string> =>
  Object.fromEntries(Object.entries(hosted({})(value, path)).map(([name, content]) => [name, text(content, `${path}.${name}`)]));
export const readWorkspaceDocumentSnapshot = object({ ...documentFields, files: readFiles });
export type WorkspaceDocumentSnapshot = ReturnType<typeof readWorkspaceDocumentSnapshot>;

const readElement = object({ kind: text, identity: text, name: text,
  contentDomain: nullable(text), sourceIdentity: nullable(text), documentPath: text, relativePath: text,
  jsonPath: text, revision: text, authoringType: nullable(text) });
export type WorkspaceDocumentElement = ReturnType<typeof readElement>;
export const readWorkspaceDocumentElements = array(readElement);
export type WorkspaceDocumentWrite = Pick<WorkspaceDocumentSnapshot, 'kind' | 'documentPath' | 'files'> & { expectedRevision: string; deleted?: boolean };
export type WorkspaceDocumentRead = Pick<WorkspaceDocumentInfo, 'documentPath' | 'revision'>;
export type WorkspaceEditingView = {
  writes: WorkspaceDocumentWrite[];
  reads: WorkspaceDocumentRead[];
  execution: ExecutionScopeSelection;
  scene?: Pick<SourceFile, 'path' | 'revision'>;
};

const readList = object({ success: boolean, documents: array(readDocument) });
const readOpen = object({ success: boolean, document: readWorkspaceDocumentSnapshot });
const readChanged = object({ success: boolean, document: optional(readWorkspaceDocumentSnapshot) });
const readElements = object({ success: boolean, elements: readWorkspaceDocumentElements });
export const readWorkspaceDocumentView = object({ success: boolean, documents: array(readWorkspaceDocumentSnapshot), elements: readWorkspaceDocumentElements });
const readView = readWorkspaceDocumentView;
const readEditingView = object({
  writes: array(object({ kind: choice(...workspaceDocumentKinds), documentPath: text, expectedRevision: text, files: readFiles,
    deleted: optional(boolean) })),
  reads: array(object({ documentPath: text, revision: text })), execution: readExecutionScopeSelection,
  // Host 的 Scene 可空，未选场景时写出 null。
  scene: optional(nullable(object({ path: text, revision: text }))),
});
export function readWorkspaceEditingView(value: unknown): WorkspaceEditingView {
  const { scene, ...view } = readEditingView(value, 'EditingView');
  return { ...view, ...(scene == null ? {} : { scene }) };
}

export type MacroParameter = { id?: string; name: string; type: string };
export type MacroInterfaceEdit = { documentPath: string; inputs: MacroParameter[]; outputs: MacroParameter[] };

export const workspaceDocumentsApi = {
  types: (signal?: AbortSignal) => getJson<unknown>('/api/authoring/documents/types', signal)
    .then(value => readDocumentTypes(value)),
  list: (kind?: WorkspaceDocumentInfo['kind'], signal?: AbortSignal) =>
    getJson<unknown>(`/api/authoring/documents${query({ kind })}`, signal).then(value => readList(value).documents),
  open: (documentPath: string, signal?: AbortSignal) =>
    getJson<unknown>(`/api/authoring/documents/content${query({ documentPath })}`, signal).then(value => readOpen(value).document),
  // 修订未变时宿主只回执未变化，返回 null；变了才带回完整正文。带 waitSeconds 时宿主等到修订变化或到时再答复。
  openIfChanged: (documentPath: string, revision: string, signal?: AbortSignal, waitSeconds?: number) =>
    getJson<unknown>(`/api/authoring/documents/content${query({ documentPath, revision, wait: waitSeconds })}`, signal)
      .then(value => readChanged(value).document ?? null),
  elements: (kind?: WorkspaceDocumentElement['kind'], signal?: AbortSignal) =>
    getJson<unknown>(`/api/authoring/documents/elements${query({ kind })}`, signal).then(value => readElements(value).elements),
  editingView: (editingView: WorkspaceEditingView, signal?: AbortSignal) =>
    postJson<unknown>('/api/authoring/documents/editing-view', editingView, signal).then(value => readView(value)),
  save: (editingView: Pick<WorkspaceEditingView, 'writes' | 'reads'> & Partial<Omit<WorkspaceEditingView, 'writes' | 'reads'>>,
    macroInterface: MacroInterfaceEdit | null = null) =>
    (macroInterface === null ? putJson<unknown>('/api/authoring/documents', editingView)
      : putJson<unknown>('/api/authoring/documents/macro-interface', { editingView, ...macroInterface }))
      .then(value => readView(value)),
};
