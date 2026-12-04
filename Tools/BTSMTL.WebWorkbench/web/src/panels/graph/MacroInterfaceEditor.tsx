import type { AuthoringGraph } from '../../api/authoring';
import type { MacroParameter } from '../../api/workspaceDocuments';
import { authoringActions, useAuthoring } from '../../state/authoring';
import { PanelBar } from '../../ui/blocks';
import { Button } from '../../ui/controls';
import { MacroParameterFields } from './MacroParameterFields';
import styles from './graph.module.css';

function sameParameters(current: readonly MacroParameter[], saved: readonly MacroParameter[]) {
  return current.length === saved.length && current.every(({ id, name, type }, index) =>
    id === saved[index].id && name === saved[index].name && type === saved[index].type);
}

export function MacroInterfaceEditor({ documentPath, definition, onClose }: {
  documentPath: string; definition: NonNullable<AuthoringGraph['macroInterface']>; onClose(): void;
}) {
  const document = useAuthoring(state => state.documents[documentPath]);
  const saving = useAuthoring(state => Object.values(state.documents).some(owner => owner.saving));
  const disabled = saving || document.sourceRevision === null;
  const draft = document.macroInterfaceDraft;
  const { inputs, outputs } = draft ?? definition;
  const failure = draft !== null && document.lastSave?.ok === false ? document.lastSave.message : null;
  const edit = (nextInputs: MacroParameter[], nextOutputs: MacroParameter[]) => {
    const changed = !sameParameters(nextInputs, definition.inputs) || !sameParameters(nextOutputs, definition.outputs);
    authoringActions.editMacroInterface(documentPath, changed ? { inputs: nextInputs, outputs: nextOutputs } : null);
  };
  return <form className={styles.macroInterface} aria-label="共享子图接口" onSubmit={event => {
    event.preventDefault();
    void authoringActions.save().then(saved => { if (saved === true) onClose(); });
  }}>
    <PanelBar><strong>共享子图接口</strong></PanelBar>
    <div className={styles.blackboardBody}>
      <MacroParameterFields label="输入" ports={inputs} valueTypes={definition.valueTypes} disabled={disabled} onChange={ports => edit(ports, outputs)} />
      <MacroParameterFields label="输出" ports={outputs} valueTypes={definition.valueTypes} disabled={disabled} onChange={ports => edit(inputs, ports)} />
      {failure !== null && <p role="alert" className={styles.notice}>{failure}</p>}
    </div>
    <PanelBar wrap>
      <Button type="submit" disabled={disabled} tip="同时保存当前工作区的作者草稿">保存接口</Button>
      <Button type="button" variant="ghost" disabled={saving} onClick={() => {
        if (draft !== null) authoringActions.editMacroInterface(documentPath, null);
        onClose();
      }}>{draft === null ? '关闭' : '放弃接口修改'}</Button>
    </PanelBar>
  </form>;
}
