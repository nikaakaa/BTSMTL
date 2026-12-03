import { useShallow } from 'zustand/react/shallow';
import { runLabel, runReceiptDetails, runSubmittingLabel, session, stageNames } from '../../state/session';
import { consoleActions, useWorkbench } from '../../state/store';
import { openPanel } from '../../shell/layout';
import { PanelBar } from '../../ui/blocks';
import { ErrorLine } from '../../ui/ErrorLine';
import { Button } from '../../ui/controls';
import { QuickRouteComparison } from './QuickRouteComparison';
import styles from './quickPreview.module.css';

// 非快速预览时 Timeline 顶部的入口：说明当前看的是什么，并给出新建运行或改用快速预览。
export function RunBar() {
  const { mode, runId, job, failure, runSubmission } = useWorkbench(useShallow(state => ({
    mode: state.host?.modes.find(item => item.id === state.previewMode) ?? null,
    runId: state.runId, failure: state.failure, runSubmission: state.runSubmission,
    job: state.receipt ?? state.archiveJobs.find(item => item.jobId === state.runId) ?? null,
  })));
  const start = useWorkbench(useShallow(session.runSubmissionAction));
  const quick = useWorkbench(state => state.host?.modes.find(item => item.id === 'quick') ?? null);
  const status = runId === null
    ? mode?.createsRun ? '还没有运行。新建一次运行后，这里按时间显示实际经过的状态和 Timeline。'
      : '当前不预览，只编辑作者内容。'
    : job === null ? `所选运行 · ${stageNames.queued}` : runLabel(job);
  return <section className={styles.bar} aria-label="运行">
    <PanelBar wrap>
      <strong>{runId === null ? mode?.displayName ?? '预览' : '运行回看'}</strong>
      <span role="status" className={styles.status}>{runSubmission === 'submitting' ? runSubmittingLabel : status}</span>
      <span className={styles.grow} />
      {job?.stage === 'completed' && <Button variant="ghost" onClick={() => {
        const entryId = consoleActions.log('info', 'run', runLabel(job), runReceiptDetails(job));
        consoleActions.focus(entryId);
        openPanel('console');
      }}>查看运行回执</Button>}
      {runId !== null && <Button variant="ghost" onClick={() => session.selectRun(null)}>退出回看</Button>}
      <Button disabled={start.blocked !== null} tip={start.blocked ?? (runSubmission === 'unconfirmed'
        ? '用本次作业身份确认原请求的受理结果' : '按当前场景和输入方案运行一次并录制')}
        onClick={() => void session.startNewRun()}>{start.label}</Button>
      {quick !== null && <Button variant="ghost" disabled={!quick.available} tip={quick.reason}
        onClick={() => session.selectPreviewMode(quick.id)}>改用{quick.displayName}</Button>}
    </PanelBar>
    {failure !== null && <ErrorLine text={failure.reason} entryId={failure.entryId} />}
    <QuickRouteComparison />
  </section>;
}
