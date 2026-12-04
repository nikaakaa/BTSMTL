import { useEffect, useRef, useState } from 'react';
import type { AdapterCatalogItem, ReferenceReplacementCompleted, ReferenceReplacementInput, ReferenceReplacementPrepared, ReferenceReplacementResult } from '../../api/authoring';
import { ApiError, isAbort } from '../../api/http';
import { consoleActions } from '../../state/store';
import { Fold, PanelBar } from '../../ui/blocks';
import { Button, Select } from '../../ui/controls';
import { ErrorLine } from '../../ui/ErrorLine';
import styles from './project.module.css';

const catalogItemKey = (item: Pick<AdapterCatalogItem, 'adapter' | 'domain' | 'value' | 'context'>) =>
  JSON.stringify([item.adapter, item.domain, item.value, item.context]);

type ReferenceReplacementConflict = { owner: string; path: string | null; reason: string };
type Failure = { text: string; entryId: number | null };
type ReferenceReplacementRefresh = { conflicts: ReferenceReplacementConflict[]; failures: Failure[] };
type Stage = { kind: 'closed' | 'editing' | 'preparing' | 'committing' }
  | { kind: 'prepared'; plan: ReferenceReplacementPrepared }
  | { kind: 'refreshing'; result: ReferenceReplacementCompleted }
  | { kind: 'saved'; result: ReferenceReplacementCompleted; refresh: ReferenceReplacementRefresh }
  | { kind: 'failed'; failure: Failure; raw: string | null };

export function ResourceReferenceReplacement({ source, candidates, currentContext, scopeNames, conflicts, onPrepare, onCommit, onRefresh, onOpenSkill }: {
  source: Pick<AdapterCatalogItem, 'domain' | 'value' | 'display'>;
  candidates: AdapterCatalogItem[];
  currentContext: string | null;
  scopeNames: ReadonlyMap<string, string>;
  conflicts(plan: ReferenceReplacementPrepared): ReferenceReplacementConflict[];
  onPrepare(input: ReferenceReplacementInput, signal: AbortSignal): Promise<ReferenceReplacementPrepared>;
  onCommit(plan: ReferenceReplacementPrepared, onSaved: (result: ReferenceReplacementCompleted) => void):
    Promise<{ result: ReferenceReplacementCompleted; refresh: ReferenceReplacementRefresh }>;
  onRefresh(result: ReferenceReplacementCompleted): Promise<ReferenceReplacementRefresh>;
  onOpenSkill(skill: string): void;
}) {
  const [stage, setStage] = useState<Stage>({ kind: 'closed' });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [scope, setScope] = useState<'current' | 'all'>(currentContext === null ? 'all' : 'current');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const context = scope === 'current' ? currentContext : null;
  const choices = candidates.filter(item => item.value !== source.value &&
    (context === null || item.context === '' || item.context === context));
  const selected = choices.find(item => catalogItemKey(item) === selectedKey);
  const issues = stage.kind === 'prepared' ? conflicts(stage.plan) : [];
  const busy = stage.kind === 'committing' || stage.kind === 'refreshing';
  const fail = (error: unknown) => setStage({ kind: 'failed', failure: {
    text: error instanceof Error ? error.message : String(error), entryId: consoleActions.error('引用替换', error),
  }, raw: error instanceof ApiError ? error.raw : null });
  const edit = () => { controller.current?.abort(); setStage({ kind: 'editing' }); };
  const close = () => {
    controller.current?.abort();
    setSelectedKey(null);
    setStage({ kind: 'closed' });
  };
  const prepare = async (selected: AdapterCatalogItem) => {
    controller.current?.abort();
    const pending = controller.current = new AbortController();
    setStage({ kind: 'preparing' });
    try {
      const plan = await onPrepare({ domain: source.domain, oldValue: source.value, newValue: selected.value, context }, pending.signal);
      pending.signal.throwIfAborted();
      setStage({ kind: 'prepared', plan });
    } catch (error) { if (!isAbort(error)) fail(error); }
  };
  const refresh = async (result: ReferenceReplacementCompleted) => {
    setStage({ kind: 'refreshing', result });
    const refreshed = await onRefresh(result);
    setStage({ kind: 'saved', result, refresh: refreshed });
  };
  const commit = async (plan: ReferenceReplacementPrepared) => {
    setStage({ kind: 'committing' });
    try {
      const receipt = await onCommit(plan, result => setStage({ kind: 'refreshing', result }));
      setStage({ kind: 'saved', ...receipt });
    } catch (error) { fail(error); }
  };
  const result = stage.kind === 'prepared' ? stage.plan : stage.kind === 'saved' || stage.kind === 'refreshing' ? stage.result : null;
  const saved = stage.kind === 'saved' || stage.kind === 'refreshing';
  return <Fold title={`批量替换引用（${source.domain}）`}>
    {stage.kind === 'closed'
      ? <Button variant="ghost" onClick={edit}>开始替换</Button>
      : <div className={styles.facts}>
        {!saved && <>
          <strong>将命中的「{source.display}」引用替换为</strong>
          <Select<'current' | 'all'> label="查找范围" value={scope} disabled={busy} options={[
            ...(currentContext === null ? [] : [{ value: 'current' as const, label: '从当前角色查找' }]),
            { value: 'all', label: '从所有角色查找' },
          ]} onChange={value => { setScope(value); setSelectedKey(null); edit(); }} />
          <Select label="替换为" value={selected === undefined ? null : selectedKey} placeholder="选择同类资源" disabled={busy}
            options={choices.map(item => ({ value: catalogItemKey(item), label: `${item.display}（${item.value}）` }))}
            onChange={value => { setSelectedKey(value); edit(); }} />
          <PanelBar><Button disabled={busy || selected === undefined || stage.kind === 'preparing'} onClick={selected === undefined ? undefined : () => void prepare(selected)}>
            {stage.kind === 'preparing' ? '正在检查影响范围' : '检查影响范围'}</Button>
            <Button variant="ghost" disabled={busy} onClick={close}>取消</Button></PanelBar>
        </>}
        {result !== null && <ReferenceReplacementImpact plan={result} scopeNames={scopeNames} onOpenSkill={onOpenSkill} />}
        {issues.map(item => <div key={JSON.stringify([item.owner, item.path])} className={styles.issue}>
          {item.owner}{item.path === null ? '' : `/${item.path}`}：{item.reason}，请先按原保存或还原流程处理。
        </div>)}
        {stage.kind === 'prepared' && <Button disabled={issues.length !== 0} onClick={() => void commit(stage.plan)}>提交此引用替换计划</Button>}
        {stage.kind === 'committing' && <span role="status">正在提交已准备的作者引用替换</span>}
        {stage.kind === 'refreshing' && <span role="status">作者引用已替换，正在读取受影响的已打开文档</span>}
        {stage.kind === 'failed' && <><ErrorLine {...stage.failure} />
          {stage.raw !== null && <details><summary>实际 Host 回执</summary><pre>{stage.raw}</pre></details>}</>}
        {stage.kind === 'saved' && <>
          {stage.refresh.conflicts.map(item => <div key={JSON.stringify([item.owner, item.path])} className={styles.issue}>
            {item.owner}{item.path === null ? '' : `/${item.path}`}：{item.reason}。网页草稿已保留，需先处理外部变化。
          </div>)}
          {stage.refresh.failures.map((failure, index) => <ErrorLine key={index} {...failure} />)}
          <PanelBar>
            {(stage.refresh.conflicts.length !== 0 || stage.refresh.failures.length !== 0) &&
              <Button variant="ghost" onClick={() => void refresh(stage.result)}>重新读取已保存结果</Button>}
            <Button variant="ghost" onClick={close}>关闭</Button>
          </PanelBar>
        </>}
      </div>}
  </Fold>;
}

function ReferenceReplacementImpact({ plan, scopeNames, onOpenSkill }: {
  plan: ReferenceReplacementResult;
  scopeNames: ReadonlyMap<string, string>;
  onOpenSkill(skill: string): void;
}) {
  const hasSharedFields = plan.context !== null && plan.files.some(file => file.contexts.some(scope => scope !== plan.context));
  return <div className={styles.facts}>
    <strong>{plan.oldValue} → {plan.newValue}</strong>
    <span>{plan.saved ? '作者引用已替换。' : '引用替换计划已准备，尚未写入作者文件。'}</span>
    {hasSharedFields && !plan.saved && <span role="status" className={styles.note}>共用字段会同时更新下方列出的角色。</span>}
    <span>{plan.runtimeState === 'pending' ? '运行内容待应用，请通过原发布和采用入口继续。' : '本次没有需要应用运行内容的文档。'}</span>
    <details><summary>引用替换修订</summary><code>{plan.revision}</code></details>
    <details open><summary>{plan.saved ? '已修改' : '会修改'}的文件 · {plan.files.length}</summary>
      {plan.files.map(file => <div className={styles.facts} key={file.path}>
        <code>{file.path}</code><span>字段位置：{file.members.join('、')}</span>
        {file.contexts.length > 0 && <div>
          <span>使用这些字段的角色</span>
          <ul>{file.contexts.map(scope => <li key={scope} title={scope}>{scopeNames.get(scope) ?? scope}</li>)}</ul>
        </div>}
        <small>读取修订：{file.readRevision}</small><small>写入修订：{file.writeRevision}</small>
      </div>)}
    </details>
    <Fold nested title={`计划读取的文件 · ${plan.readFiles.length}`}>
      <ReferenceReadFiles files={plan.readFiles} />
    </Fold>
    <details open><summary>受影响文档 · {plan.affectedDocuments.length}</summary>
      {plan.affectedDocuments.map(documentPath => <Button key={documentPath} variant="ghost" onClick={() => onOpenSkill(documentPath)}>{documentPath}</Button>)}
    </details>
  </div>;
}

function ReferenceReadFiles({ files }: { files: ReferenceReplacementResult['readFiles'] }) {
  return <>{files.map(file => <div className={styles.facts} key={file.path}><code>{file.path}</code><small>{file.revision}</small></div>)}</>;
}
