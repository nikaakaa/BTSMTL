import { NumberField } from '@base-ui/react/number-field';
import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { clockPosition, type PlayerJobReceipt } from '../api/playerRecords';
import { authoringRootFiles } from '../api/authoring';
import { workspaceDocumentsApi } from '../api/workspaceDocuments';
import { projectActions } from '../state/project';
import { authoringActions, authoringChangedFileCount, authoringDependencyRevisions, authoringDocument, authoringDocumentName, documentDeleted, scopeDocument, useAuthoring, watchAuthoringChanges } from '../state/authoring';
import { runLabel, runStageName, runSubmittingLabel, session } from '../state/session';
import { canUsePlayerView, consoleActions, contentActions, contentSelectionKey, inputRootKey, isQuickPreviewActive, previewContentChoices, runActions, useWorkbench } from '../state/store';
import { transport } from '../state/transport';
import { quickBounds, quickDocumentRevisions, quickPlan, quickPreview } from '../state/quickPreview';
import { Button, MenuButton, Select, TextInput, Tip, type MenuEntry } from '../ui/controls';
import { CrumbArrow, RedoIcon, UndoIcon } from '../ui/icons';
import { usePanelMenu } from './GroupActions';
import { openPanel } from './layout';
import { QuickCursor } from '../panels/timeline/QuickPreview';
import { SaveResult } from './SaveResult';
import styles from './toolbar.module.css';

// 顶部工具栏（D7，只有一行）：左侧内容与文档、运行；正中上一帧、播放／暂停、下一帧、帧号与秒数；
// 右侧预览档位、布局与连接圆点。面板不再各自放播放按钮。
export function Toolbar() {
  const quick = useWorkbench(isQuickPreviewActive);
  const playerView = useWorkbench(canUsePlayerView);
  const archiveAvailable = useWorkbench(state => state.host?.archiveAvailable === true);
  const submissionPending = useWorkbench(state => state.runSubmission !== 'idle');
  const projectTools = useAuthoring(state => state.workspaceFeatures?.projectTools === true);
  const menu = usePanelMenu();
  return (
    <header className={styles.toolbar}>
      <div className={styles.left}>
        <ContentChoice />
        <DocumentChoice />
        <AuthoringStatus />
        {(archiveAvailable || playerView && (!quick || submissionPending)) && <RunMenu recordingOptions={!quick} />}
      </div>
      <div className={styles.center}>
        {(quick || playerView) && <Transport />}{quick ? <QuickCursor /> : playerView && <FrameField />}
      </div>
      <div className={styles.right}>
        {projectTools && <Button variant="ghost" onClick={() => openPanel('export')}>导出</Button>}
        <PreviewModeChoice />
        <MenuButton label="布局" variant="ghost" entries={menu} caret>布局</MenuButton>
        <Connection />
      </div>
    </header>
  );
}

function ContentChoice() {
  const projectTools = useAuthoring(state => state.workspaceFeatures?.projectTools === true);
  const { sources, selection } = useWorkbench(useShallow(state => ({ sources: state.sources, selection: state.contentSelection })));
  if (!projectTools || !sources) return null;
  const options = previewContentChoices(sources);
  const key = contentSelectionKey(selection);
  const current = options.find(option => option.value === key);
  const entries: MenuEntry[] = options.map(option => ({
    kind: 'radio', label: option.label, checked: option.value === key, onSelect: () => contentActions.selectContent(option.selection),
  }));
  if (current?.selection.kind === 'scene')
    entries.push({ kind: 'separator' }, { label: '场景设置', onSelect: projectActions.inspectScene });
  return (
    <MenuButton label="场景" variant="ghost" caret entries={entries}>
      {current ? current.label : options.length ? '选择场景' : '宿主尚未提供场景'}
    </MenuButton>
  );
}

// 文档是节点图、Timeline 与检查器共同打开的内容，属于全局选择。
function DocumentChoice() {
  const { directory, target, available, unavailableReason } = useAuthoring(useShallow(state => ({
    directory: state.directory, target: state.target, available: state.available, unavailableReason: state.unavailableReason,
  })));
  const names = useAuthoring(useShallow(state => Object.fromEntries(Object.entries(state.documents)
    .map(([path, document]) => [path, authoringDocumentName(document)]))));
  const options = useMemo(() => (directory ?? []).map(item => ({
    value: item.documentPath, label: names[item.documentPath] || item.name,
  })), [directory, names]);
  useEffect(() => { if (directory === null) void authoringActions.listDocuments(); }, [directory]);
  if (available === false) return <>
    <CrumbArrow className={styles.crumbSeparator} />
    <Tip content={unavailableReason}><span className={styles.warn} role="status">作者目录读取失败</span></Tip>
    <Button variant="ghost" onClick={() => void authoringActions.listDocuments()}>重读作者目录</Button>
  </>;
  return (
    <>
      <CrumbArrow className={styles.crumbSeparator} />
      <Select variant="ghost" label="作者文档" placeholder="选择文档" value={target?.documentPath ?? null} disabled={!directory?.length}
        options={options}
        onChange={documentPath => void projectActions.openDocument(documentPath).catch(error => consoleActions.error('作者文档', error))} />
    </>
  );
}

function AuthoringStatus() {
  const owner = useAuthoring(state => state.resourceTarget);
  return owner === null ? <DocumentAuthoringStatus /> : <ScopeAuthoringStatus />;
}

function ScopeAuthoringStatus() {
  const document = useAuthoring(state => scopeDocument(state));
  if (document === undefined) return <div className={styles.authoring}>实际 Scope 来源尚未就绪。</div>;
  return <div className={styles.authoring}>
    <span>Scope · {document.source.scope} · 声明只读</span>
  </div>;
}

function quickAuthoringWatch(state: ReturnType<typeof useWorkbench.getState>) {
  const { description, scheme } = state.quickPreview;
  if (!isQuickPreviewActive(state) || description.kind !== 'ready') return { source: null, root: null, scheme: null };
  return {
    source: description.reply.data.source,
    root: description.reply.data.root,
    scheme,
  };
}

function DocumentAuthoringStatus() {
  const canApply = useWorkbench(state => state.host?.modes.find(mode => mode.id === state.previewMode)?.createsRun === true);
  const { source, root, scheme } = useWorkbench(useShallow(quickAuthoringWatch));
  const projectTools = useAuthoring(state => state.workspaceFeatures?.projectTools === true);
  const dataWorkspace = useAuthoring(state => state.workspaceFeatures?.dataWorkspace);
  const dependencyRevisions = useAuthoring(useShallow(authoringDependencyRevisions));
  const state = useAuthoring(useShallow(current => {
    const document = authoringDocument(current);
    let dirty = 0, removed = 0;
    let variablesWriting = false, saving = false, deletedElsewhere = false;
    let rejectedInterface = null;
    const conflicts: [documentPath: string, change: NonNullable<typeof document.externalChange>, hasDraft: boolean][] = [];
    for (const [path, owner] of Object.entries(current.documents)) {
      const changedFiles = authoringChangedFileCount(owner);
      dirty += changedFiles;
      removed += owner.removed.length;
      variablesWriting ||= owner.variablesWriting;
      saving ||= owner.saving;
      if (owner.externalChange !== null) {
        conflicts.push([path, owner.externalChange, changedFiles > 0]);
        deletedElsewhere ||= owner.externalChange === 'deleted';
      }
      if (owner.macroInterfaceDraft !== null && owner.lastSave?.ok === false) rejectedInterface ??= owner.lastSave;
    }
    return { open: current.author && current.target !== null, documentPath: current.target?.documentPath, documentKind: current.target?.kind,
      name: document.name, revision: document.revision,
      ready: document.documentGraphs !== null && !document.loading,
      deleting: documentDeleted(document),
      dirty, removed, variablesWriting, saving, deletedElsewhere,
      externalConflicts: conflicts.length === 0 ? null : JSON.stringify(conflicts),
      lastSave: rejectedInterface ?? document.lastSave, saveRunId: rejectedInterface === null ? document.saveRunId : null,
      undoDepth: document.undo.length, redoDepth: document.redo.length };
  }));
  useEffect(() => {
    const previewRevisions = quickDocumentRevisions(source, root, scheme);
    const revisions = new Map<string, string[]>(Array.from(previewRevisions, ([path, revision]) => [path, [revision]]));
    for (const [path, owner] of Object.entries(useAuthoring.getState().documents)) {
      if (owner.externalChange || revisions.has(path) || dependencyRevisions.has(path))
        revisions.set(path, [owner.revision ?? '']);
    }
    if (state.open && state.documentPath !== undefined && state.revision !== null)
      revisions.set(state.documentPath, [state.revision]);
    for (const [path, revision] of dependencyRevisions) {
      const baselines = revisions.get(path);
      if (baselines === undefined) revisions.set(path, [revision]);
      else if (!baselines.includes(revision)) baselines.push(revision);
    }
    if (!revisions.size) return;

    const watch = watchAuthoringChanges();
    if (watch === null) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      const opened = useAuthoring.getState().documents;
      let delay = 0;
      try {
        const expected = Array.from(revisions, ([documentPath, baselines]) => {
          const owner = opened[documentPath];
          return baselines.map(revision => ({ documentPath, revision,
            includeContent: owner !== undefined && (owner.revision ?? '') === revision }));
        }).flat();
        const changes = await workspaceDocumentsApi.changes(expected, 20, watch.signal);
        if (watch.signal.aborted) return;
        if (changes.length) {
          for (const change of changes) revisions.set(change.documentPath, [change.revision]);
          authoringActions.acceptExternalChanges(changes, opened);
          const active = quickAuthoringWatch(useWorkbench.getState());
          if (source === active.source && root === active.root && scheme === active.scheme && changes.some(({ documentPath, revision }) => {
            const previewRevision = previewRevisions.get(documentPath);
            return previewRevision !== undefined && previewRevision !== revision;
          })) quickPreview.invalidate('预览引用的作者文档或输入方案已变化');
        }
      } catch (error) {
        if (watch.signal.aborted) return;
        consoleActions.error('作者', error);
        delay = 3000;
      }
      timer = setTimeout(() => void check(), delay);
    };
    void check();
    return () => { watch.abort(); if (timer !== null) clearTimeout(timer); };
  }, [state.open, state.documentPath, state.revision, state.saving, state.externalConflicts, dependencyRevisions, source, root, scheme]);
  if (!state.open) return null;
  const dirty = state.dirty;
  const lastSave = state.lastSave;
  return (
    <div className={styles.authoring} data-authoring-document={state.ready ? state.documentPath : undefined}>
      <Button variant="ghost" aria-label="撤销" className={styles.iconButton} disabled={!state.undoDepth} tip="撤销（Ctrl+Z）"
        onClick={() => authoringActions.undo()}><UndoIcon /></Button>
      <Button variant="ghost" aria-label="重做" className={styles.iconButton} disabled={!state.redoDepth} tip="重做（Ctrl+Y／Ctrl+Shift+Z）"
        onClick={() => authoringActions.redo()}><RedoIcon /></Button>
      {state.externalConflicts !== null && (
        <Tip content={state.deletedElsewhere ? '文档已在外部删除。可以打开文档查看保留的草稿，放弃草稿后关闭文档。'
          : '磁盘来源在别处被修改。保存会拒绝旧修订，还原会丢弃网页修改。'}>
          <span className={styles.warn} tabIndex={0}>{state.deletedElsewhere ? '外部已删除' : '外部已修改'}</span>
        </Tip>
      )}
      {dirty > 0 && (
        <>
          <Tip content={`${dirty} 个文件未保存${state.removed ? `（含 ${state.removed} 个待删除）` : ''}`}>
            <span className={styles.dirty} tabIndex={0}>未保存</span>
          </Tip>
          <Button variant="ghost" disabled={state.saving || state.variablesWriting} tip={state.saving ? '正在保存，收到回执后可还原' : '丢弃网页中的全部未保存修改'}
            onClick={() => authoringActions.revert()}>还原</Button>
        </>
      )}
      <Button disabled={state.saving} tip="保存当前作者修改（Ctrl+S）" onClick={() => void authoringActions.save()}>
        {state.saving ? '保存中' : '保存'}
      </Button>
      {projectTools && <Button disabled={state.saving || state.deleting} tip={state.deleting ? '当前文档待删除，请使用保存' : '保存编辑文档并执行离线编译'}
        onClick={() => void authoringActions.save('compile')}>保存并编译</Button>}
      {canApply && <Button disabled={state.saving || state.deleting} tip="保存后按当前选择编译、发布并请求 Player 应用"
        onClick={() => void authoringActions.save('apply')}>保存并应用</Button>}
      {lastSave && (dirty === 0 || !lastSave.ok) && <SaveResult outcome={lastSave} jobId={state.saveRunId} />}
      {dataWorkspace != null && state.documentPath !== undefined && state.revision !== null &&
        (state.documentKind === 'graph' || state.documentKind === 'timeline') && <DownloadData key={`${state.documentPath}/${state.revision}`}
          path={state.documentPath} revision={state.revision} name={state.name}
          source={`${dataWorkspace}/${state.documentPath}/${authoringRootFiles[state.documentKind]}`}
          disabled={dirty > 0 || state.saving || state.externalConflicts !== null} />}
    </div>
  );
}

function DownloadData({ path, revision, name, source, disabled }: {
  path: string; revision: string; name: string; source: string; disabled: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async (document: Document) => {
    setPending(true);
    setError(null);
    try {
      const data = await workspaceDocumentsApi.download(path, revision);
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${name}.zip`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      consoleActions.error('下载作者数据', reason);
    } finally {
      setPending(false);
    }
  };
  return <>
    <Button variant="ghost" disabled={disabled || pending} tip={disabled ? '保存当前修改后可以下载' : `作者文件 ${source}`}
      onClick={event => void download(event.currentTarget.ownerDocument)}>{pending ? '下载中' : '下载数据'}</Button>
    {error !== null && <Tip content={error}><span className={styles.warn} role="alert" tabIndex={0}>数据下载失败</span></Tip>}
  </>;
}

const shortTime = (job: PlayerJobReceipt) => new Date(job.acceptedAt).toLocaleString(undefined, {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

// 运行：在看的运行、新建运行的输入来源、本次运行的输入方案和新建／取消合成一个菜单。
function RunMenu({ recordingOptions }: { recordingOptions: boolean }) {
  const { jobs, runId, receipt, inputSource, replays, localAvailable, roots, inputRoot, runSubmission } = useWorkbench(useShallow(state => ({
    jobs: state.archiveJobs, runId: state.runId, receipt: state.receipt, inputSource: state.inputSource,
    replays: state.sources?.replays, localAvailable: state.inputCatalog !== null, roots: state.inputTimeline?.roots, inputRoot: state.inputRoot,
    runSubmission: state.runSubmission,
  })));
  const start = useWorkbench(useShallow(state => recordingOptions || state.runSubmission !== 'idle'
    ? session.runSubmissionAction(state) : null));
  const current = receipt ?? jobs.find(job => job.jobId === runId);
  const cancellable = runId !== null && (receipt?.stage === 'queued' || receipt?.stage === 'running');
  const inputs: MenuEntry[] = recordingOptions ? [
    ...(localAvailable ? [{
      kind: 'radio' as const, label: '本地输入方案', checked: inputSource?.kind === 'local',
      onSelect: () => contentActions.selectInputSource({ kind: 'local' }),
    }] : []),
    ...(replays ?? []).map((replay): MenuEntry => ({
      kind: 'radio', label: replay.displayName, checked: inputSource?.kind === 'recorded' && inputSource.id === replay.id,
      onSelect: () => contentActions.selectInputSource({ kind: 'recorded', id: replay.id }),
    })),
  ] : [];
  const entries: MenuEntry[] = [
    { kind: 'label', label: '运行' },
    ...(jobs.length ? jobs.map((job): MenuEntry => ({
      kind: 'radio', label: runLabel(job), checked: job.jobId === runId, onSelect: () => session.selectRun(job.jobId),
    })) : [{ label: '还没有运行', disabled: true, onSelect: () => {} }]),
    ...(inputs.length ? [{ kind: 'separator' as const }, { kind: 'label' as const, label: '输入来源' }, ...inputs] : []),
  ];
  if (runId && roots && roots.length > 1)
    entries.push({ kind: 'separator' }, { kind: 'label', label: '本次运行的输入方案' }, ...roots.map((root): MenuEntry => ({
      kind: 'radio', label: root.displayName, checked: inputRootKey(root) === inputRoot,
      onSelect: () => runActions.selectInputRoot(inputRootKey(root)),
    })));
  entries.push({ kind: 'separator' });
  if (start !== null)
    entries.push({ label: start.label, onSelect: () => void session.startNewRun(), disabled: start.blocked !== null, tip: start.hint });
  if (cancellable)
    entries.push({ label: '取消运行', onSelect: () => void session.cancelRun(runId), tip: '请求取消，最终状态以同一作业回执为准' });
  entries.push({ label: '刷新列表', onSelect: () => void session.refresh() });
  return (
    <MenuButton label="运行" variant="ghost" entries={entries} caret>
      <span className={styles.dim}>运行</span>
      {runSubmission !== 'idle' ? <span className={styles.runLabel} role="status">
        {runSubmission === 'submitting' ? runSubmittingLabel : '受理未确认'}
      </span> : current ? <span className={styles.runLabel}>{shortTime(current)} · {runStageName(current)}</span> : <span className={styles.dim}>无</span>}
    </MenuButton>
  );
}

// 播放控制可用性：不可用时给出原因。
function useTransportState() {
  return useWorkbench(useShallow(state => {
    if (isQuickPreviewActive(state)) {
      const plan = quickPlan();
      const bounds = plan === null ? null : quickBounds(plan);
      const playing = state.quickPreview.playback !== null;
      const blocked = quickPreview.playbackReason();
      return { playing, blocked,
        previous: blocked ?? (playing ? '需要先暂停' : bounds !== null && state.quickPreview.seconds <= bounds.first ? '已在开头' : null),
        next: blocked ?? (playing ? '需要先暂停' : bounds !== null && state.quickPreview.seconds >= bounds.last ? '已在结尾' : null) };
    }
    const source = transport.source();
    const count = state.summary?.frameCount ?? 0;
    const playing = source ? transport.isPlaying() : false;
    let blocked: string | null = null;
    if (!source) blocked = state.runId ? (state.receipt ? runStageName(state.receipt) : '读取中') : '选择一个运行';
    else if (source !== 'player-live' && !count) blocked = '还没有确认帧';
    if (source === 'player-live') return {
      playing, blocked: transport.unavailableReason(playing ? 'pause' : 'play'),
      previous: transport.unavailableReason('previous'), next: transport.unavailableReason('next'),
    };
    let previous = blocked, next = blocked;
    if (!blocked) {
      if (playing) previous = next = '需要先暂停';
      else {
        if (state.frameIndex <= 0) previous = '已是第一帧';
        if (state.frameIndex >= count - 1)
          next = '已是最后一帧';
      }
    }
    return { playing, blocked, previous, next };
  }));
}

function Transport() {
  const { playing, blocked, previous, next } = useTransportState();
  const quick = useWorkbench(isQuickPreviewActive);
  const controls = quick ? quickPreview : transport;
  return (
    <div className={styles.play} role="group" aria-label="运行播放">
      <Button aria-label="上一帧" className={styles.playButton} tip={previous ?? '上一帧（←）'} disabled={!!previous}
        onClick={() => controls.step(-1)}>
        <span className={styles.stepGlyph}><i /><i className={styles.triangleBack} /></span>
      </Button>
      <Button aria-label={playing ? '暂停' : '播放'} pressed={playing} className={styles.playButton} data-on={playing || undefined}
        tip={blocked ?? (playing ? '暂停（空格）' : '播放（空格）')} disabled={!!blocked} onClick={() => controls.toggle()}>
        {playing ? <span className={styles.bars}><i /><i /></span> : <i className={styles.triangle} />}
      </Button>
      <Button aria-label="下一帧" className={styles.playButton} tip={next ?? '下一帧（→）'} disabled={!!next}
        onClick={() => controls.step(1)}>
        <span className={styles.stepGlyph}><i className={styles.triangle} /><i /></span>
      </Button>
    </div>
  );
}

function FrameField() {
  const view = useWorkbench(useShallow(state => {
    const source = transport.source();
    if (source === 'player-live') {
      const player = state.live!.player!;
      const clock = player.source!.clock;
      const last = transport.action('last')?.target;
      return { kind: 'live' as const, loadCommandId: player.source!.loadCommandId,
        frame: clockPosition(clock), last: last?.hostFrame, seconds: clock.seconds,
        label: clock.positionDisplayName, blocked: transport.unavailableReason('seek') };
    }
    if (source !== 'sealed' || !state.summary?.frameCount) return null;
    return {
      kind: 'archive' as const,
      frame: state.frameIndex,
      first: 0,
      last: state.summary.frameCount - 1,
      seconds: state.seconds,
      label: '记录序号',
      blocked: null,
    };
  }));
  if (!view) return null;
  return (
    <Tip content={view.blocked ?? view.label}>
      <div className={styles.frame}>
        {view.kind === 'live' ? <LiveFrameField key={view.loadCommandId} value={view.frame} label={view.label} blocked={view.blocked} /> :
        <NumberField.Root value={view.frame} min={view.first} max={view.last}
          onValueCommitted={value => { if (value !== null) transport.seekRecord(value); }} step={1}>
          <NumberField.Input className={styles.frameInput} aria-label={view.label} />
        </NumberField.Root>}
        {view.last !== undefined && <span className={styles.frameLast}>/ {view.last}</span>}
        {view.seconds !== null && <span className={styles.seconds}>{view.seconds.toFixed(3)} s</span>}
      </div>
    </Tip>
  );
}

function LiveFrameField({ value, label, blocked }: { value: string; label: string; blocked: string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [issue, setIssue] = useState<string | null>(null);
  const text = draft ?? value;
  const commit = () => {
    if (!/^-?(0|[1-9]\d*)$/.test(text)) {
      setIssue('请输入十进制整数');
      return;
    }
    if (text !== value) transport.seekPosition({ hostFrame: text });
    setDraft(null);
    setIssue(null);
  };
  return <>
    <TextInput className={styles.frameInput} style={{ width: `${Math.max(4, text.length)}ch` }} aria-label={label}
      inputMode="numeric" value={text} disabled={blocked !== null} aria-invalid={issue !== null}
      onFocus={() => setDraft(value)} onChange={event => setDraft(event.currentTarget.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') { setDraft(null); setIssue(null); }
      }} />
    {issue && <span role="alert">{issue}</span>}
  </>;
}

function PreviewModeChoice() {
  const { host, selected, observing, adoptedMode } = useWorkbench(useShallow(state => {
    const quick = isQuickPreviewActive(state);
    return {
      host: state.host, selected: state.runId !== null && state.previewMode === 'quick' ? null : state.previewMode,
      observing: quick ? state.quickPreview.job.kind !== 'idle' : state.runId !== null || state.live?.player?.source != null,
      adoptedMode: quick
        ? 'reply' in state.quickPreview.job ? state.quickPreview.job.reply?.data?.adoptedMode ?? null : null
        : state.runId !== null ? state.summary?.adoptedMode ?? state.receipt?.adoptedMode ?? null
        : state.live?.player?.source?.adoptedMode ?? null,
    };
  }));
  const modes = host?.modes.filter(mode => mode.id !== 'real' || host.player.available);
  if (!modes?.length && !observing) return null;
  const unavailable = modes?.find(mode => mode.id === selected && !mode.available);
  const adoptedLabel = adoptedMode === null ? '未记录' : modes?.find(mode => mode.id === adoptedMode)?.displayName ?? adoptedMode;
  // 档位按钮即预览入口：说明写在按钮提示里，实际采用档位只在所选按钮的提示中给出，工具条不再另列。
  return (
    <div className={styles.modes} role="group" aria-label="预览方式">
      {modes?.map(mode => (
        <Button key={mode.id} variant="ghost" pressed={selected === mode.id} disabled={!mode.available}
          tip={selected === mode.id && observing ? `${mode.reason}\n实际采用：${adoptedLabel}` : mode.reason}
          onClick={() => session.selectPreviewMode(mode.id)}>{mode.displayName}</Button>
      ))}
      {unavailable && <span role="status">{unavailable.reason}</span>}
    </div>
  );
}

function Connection() {
  const { hostAvailable, connected, lastError, host } = useWorkbench(useShallow(state => ({
    hostAvailable: state.hostAvailable, connected: state.connected, lastError: state.lastError, host: state.host,
  })));
  const status = hostAvailable === null && !lastError ? 'pending' : connected && hostAvailable ? 'ok' : 'down';
  const text = status === 'pending' ? '宿主连接中' : status === 'ok' ? '宿主已连接'
    : hostAvailable === false ? '宿主未接入' : '宿主已断开';
  const detail = status === 'ok' ? host?.displayName : status === 'down' ? lastError : null;
  return (
    <Tip content={detail ? `${text}\n${detail}` : text}>
      <span className={styles.connection} data-status={status} role="status" aria-label={text} tabIndex={0}><i /></span>
    </Tip>
  );
}
