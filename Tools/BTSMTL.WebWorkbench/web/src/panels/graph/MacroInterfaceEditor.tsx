import { useState } from 'react';
import type { AuthoringGraph } from '../../api/authoring';
import { authoringActions, authoringDocument, useAuthoring } from '../../state/authoring';
import { PanelBar } from '../../ui/blocks';
import { Button } from '../../ui/controls';
import { MacroParameterFields } from './MacroParameterFields';
import styles from './graph.module.css';

export function MacroInterfaceEditor({ documentPath, definition, onClose }: {
  documentPath: string; definition: NonNullable<AuthoringGraph['macroInterface']>; onClose(): void;
}) {
  const [base] = useState(() => JSON.stringify(definition));
  const [inputs, setInputs] = useState(definition.inputs);
  const [outputs, setOutputs] = useState(definition.outputs);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const documentSaving = useAuthoring(state => authoringDocument(state).saving);
  const stale = base !== JSON.stringify(definition);
  const disabled = saving || documentSaving || stale;
  return <form className={styles.macroInterface} aria-label="共享子图接口" onSubmit={event => {
    event.preventDefault();
    if (disabled) return;
    setSaving(true);
    setFailure(null);
    void (async () => {
      try {
        const saved = await authoringActions.save({ documentPath, inputs, outputs });
        if (saved === true) {
          onClose();
        } else {
          const result = useAuthoring.getState().documents[documentPath]?.lastSave;
          setFailure(result?.ok === false ? result.message : '本次接口保存未开始。');
        }
      } finally {
        setSaving(false);
      }
    })();
  }}>
    <PanelBar><strong>共享子图接口</strong></PanelBar>
    <div className={styles.blackboardBody}>
      <MacroParameterFields label="输入" ports={inputs} valueTypes={definition.valueTypes} disabled={disabled} onChange={setInputs} />
      <MacroParameterFields label="输出" ports={outputs} valueTypes={definition.valueTypes} disabled={disabled} onChange={setOutputs} />
      {(stale || failure !== null) && <p role="alert" className={styles.notice}>
        {stale ? '子图接口已变化，请关闭后重新打开。' : failure}
      </p>}
    </div>
    <PanelBar wrap>
      <Button type="submit" disabled={disabled} tip="同时保存当前工作区的作者草稿">保存接口</Button>
      <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>关闭</Button>
    </PanelBar>
  </form>;
}
