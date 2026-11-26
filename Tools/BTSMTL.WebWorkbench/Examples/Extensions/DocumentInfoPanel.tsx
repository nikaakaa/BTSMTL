import { Empty, Facts, useAuthoring, type WorkbenchExtension } from '@btsmtl/workbench';

function DocumentInfoPanel() {
  const document = useAuthoring(state => state.target === null ? undefined : state.documents[state.target.documentPath]);
  if (document === undefined) return <Empty text="在 Project 中打开作者文档。" />;

  return <Facts fields={[
    { displayName: '文档', value: document.name },
    { displayName: '保存修订', value: document.revision ?? '未保存' },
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
