import { ApiError, getBlob, getJson, postJson, putJson, query } from './http';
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
  sharedGraphReferrers: optional(boolean), dataWorkspace: optional(nullable(text)) });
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
export const readWorkspaceDocumentReads = array(object({ documentPath: text, revision: text }));
export type WorkspaceEditingView = {
  writes: WorkspaceDocumentWrite[];
  reads: WorkspaceDocumentRead[];
  execution: ExecutionScopeSelection;
  scene?: Pick<SourceFile, 'path' | 'revision'>;
};

const readList = object({ success: boolean, documents: array(readDocument) });
const readOpen = object({ success: boolean, document: readWorkspaceDocumentSnapshot });
const readUnchanged = object({ success: boolean, changed: boolean, revision: text });
const readChange = object({ documentPath: text, revision: text, document: optional(readWorkspaceDocumentSnapshot) });
export type WorkspaceDocumentChange = ReturnType<typeof readChange>;
const readRevisionConflict = object({ documentPath: text, expectedRevision: text, actualRevision: text });
export type WorkspaceDocumentRevisionConflict = ReturnType<typeof readRevisionConflict>;
const readSaveConflicts = object({ documentConflicts: optional(array(readRevisionConflict)) });
export const readDocumentRevisionConflicts = (value: unknown) => readSaveConflicts(value).documentConflicts ?? [];

export class WorkspaceDocumentSaveConflict extends ApiError {
  readonly documentConflicts: readonly WorkspaceDocumentRevisionConflict[];

  constructor(error: ApiError) {
    super(error.path, error.status, error.reason, error.raw);
    this.documentConflicts = readDocumentRevisionConflicts(JSON.parse(error.raw));
  }
}
const readChanges = object({ success: boolean, changes: array(readChange) });
const readElements = object({ success: boolean, elements: readWorkspaceDocumentElements });
const documentReceiptFields = { success: boolean, documents: array(readWorkspaceDocumentSnapshot) };
export const readWorkspaceDocumentReceipts = object(documentReceiptFields);
const readEditingView = object({
  writes: array(object({ kind: choice(...workspaceDocumentKinds), documentPath: text, expectedRevision: text, files: readFiles,
    deleted: optional(boolean) })),
  reads: readWorkspaceDocumentReads, execution: readExecutionScopeSelection,
  // Host 的 Scene 可空，未选场景时写出 null。
  scene: optional(nullable(object({ path: text, revision: text }))),
});
export function readWorkspaceEditingView(value: unknown): WorkspaceEditingView {
  const { scene, ...view } = readEditingView(value, 'EditingView');
  return { ...view, ...(scene == null ? {} : { scene }) };
}

export type MacroParameter = { id?: string; name: string; type: string };
export type MacroInterfaceEdit = { documentPath: string; inputs: MacroParameter[]; outputs: MacroParameter[] };

function readDocumentContent(documentPath: string, signal?: AbortSignal, revision?: string) {
  return getJson<unknown>(`/api/authoring/documents/content${query({ documentPath, revision })}`, signal);
}

export const workspaceDocumentsApi = {
  download: (documentPath: string, revision: string) => getBlob(`/api/authoring/documents/download${query({ documentPath, revision })}`)
    .then(response => response.blob()),
  types: (signal?: AbortSignal) => getJson<unknown>('/api/authoring/documents/types', signal)
    .then(value => readDocumentTypes(value)),
  list: (kind?: WorkspaceDocumentInfo['kind'], signal?: AbortSignal) =>
    getJson<unknown>(`/api/authoring/documents${query({ kind })}`, signal).then(value => readList(value).documents),
  open: (documentPath: string, signal?: AbortSignal) =>
    readDocumentContent(documentPath, signal).then(value => readOpen(value).document),
  async reopen(documentPath: string, revision: string, signal: AbortSignal): Promise<WorkspaceDocumentChange> {
    const response = hosted({})(await readDocumentContent(documentPath, signal, revision), 'WorkspaceDocumentContent');
    if ('changed' in response) return { documentPath, revision: readUnchanged(response).revision, document: undefined };
    const { document } = readOpen(response);
    return { documentPath, revision: document.revision, document };
  },
  changes: (documents: readonly (WorkspaceDocumentRead & { includeContent: boolean })[], wait: number, signal: AbortSignal) =>
    postJson<unknown>(`/api/authoring/documents/changes${query({ wait })}`, documents, signal)
      .then(value => readChanges(value).changes),
  elements: (kind?: WorkspaceDocumentElement['kind'], signal?: AbortSignal) =>
    getJson<unknown>(`/api/authoring/documents/elements${query({ kind })}`, signal).then(value => readElements(value).elements),
  referenceElements: (contentDomain: string, editingView: WorkspaceEditingView) =>
    postJson<unknown>(`/api/authoring/documents/elements${query({ contentDomain })}`, editingView)
      .then(value => readElements(value).elements),
  save: (editingView: Pick<WorkspaceEditingView, 'writes' | 'reads'> & Partial<Omit<WorkspaceEditingView, 'writes' | 'reads'>>,
    macroInterface: MacroInterfaceEdit | null = null) =>
    (macroInterface === null ? putJson<unknown>('/api/authoring/documents', editingView)
      : putJson<unknown>('/api/authoring/documents/macro-interface', { editingView, ...macroInterface }))
      .then(value => readWorkspaceDocumentReceipts(value))
      .catch(error => {
        if (error instanceof ApiError && error.status === 409) throw new WorkspaceDocumentSaveConflict(error);
        throw error;
      }),
};
