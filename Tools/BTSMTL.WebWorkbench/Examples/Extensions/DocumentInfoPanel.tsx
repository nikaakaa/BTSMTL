import { authoringDocumentName, Empty, Facts, useAuthoring, type WorkbenchExtension } from '@btsmtl/workbench';

function DocumentInfoPanel() {
  const owner = useAuthoring(state => state.target === null ? undefined : state.documents[state.target.documentPath]);
  if (owner === undefined) return <Empty text="在 Project 中打开作者文档。" />;

  return <Facts fields={[
    { displayName: '文档', value: authoringDocumentName(owner) },
    { displayName: '保存修订', value: owner.revision ?? '未保存' },
  ]} />;
}

export default {
  id: 'example-document-info',
  panels: [{
    type: 'example-document-info',
    title: '文档信息',
    multi: false,
    companions: ['inspector'],
    component: DocumentInfoPanel,
  }],
} satisfies WorkbenchExtension;
