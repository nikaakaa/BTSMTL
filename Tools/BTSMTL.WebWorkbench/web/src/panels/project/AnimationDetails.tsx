import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AnimationClip, AnimationLibrary } from '../../api/types';
import { usePanelAnimationFrame, usePanelApi, usePanelVisible, usePanelWindow } from '../../shell/panel';
import { writeResourceReady } from '../../shell/readiness';
import { resourceCache } from '../../state/resources';
import { consoleActions, getState, resourceActions, useWorkbench } from '../../state/store';
import { BarSeparator, PanelBar } from '../../ui/blocks';
import { Button, NumberInput } from '../../ui/controls';
import { ErrorLine } from '../../ui/ErrorLine';
import { ResourceScene } from '../resources/resourceScene';
import styles from '../resources/resources.module.css';
import projectStyles from './project.module.css';

export function AnimationDetails({ library, clip }: { library: AnimationLibrary; clip: AnimationClip }) {
  const identity = clip.resource.identity;
  const panelId = usePanelApi().id;
  const visible = usePanelVisible();
  const { time, playing, inspecting } = useWorkbench(useShallow(state => ({
    time: state.identity === identity ? state.time : 0,
    playing: state.identity === identity && state.playingPanelId === panelId,
    inspecting: state.selection?.kind === 'resource' && state.selection.id === identity,
  })));
  const duration = clip.exportedDuration;
  const outOfRange = time < 0 || time > duration;
  useEffect(() => {
    if (outOfRange) consoleActions.log('error', 'resources', `请求的素材秒数 ${time} 超出该片段的实际导出范围 0—${duration}`);
  }, [outOfRange, time, duration]);

  const last = useRef<number | null>(null);
  usePanelAnimationFrame(useCallback((now: number) => {
    const previous = last.current;
    last.current = now;
    if (previous !== null) resourceActions.advance(panelId, (now - previous) / 1000, duration);
  }, [panelId, duration]), playing);
  useEffect(() => { if (!visible || !playing) last.current = null; }, [visible, playing]);

  const scene = useRef<ResourceScene>(null);
  return <div className={projectStyles.animation}>
    {!inspecting && <div className={projectStyles.facts}>
      <strong>{clip.name}</strong>
      <small>{clip.category} · {clip.duration.toFixed(3)} s · {clip.frameRate} fps · {clip.provenance.description}</small>
    </div>}
    <PanelBar wrap>
      <Button variant="ghost" onClick={() => {
        if (playing) resourceActions.seek(identity, time);
        else resourceActions.play(identity, time >= duration ? 0 : time, panelId);
      }}>{playing ? '暂停' : time >= duration ? '重播' : '播放'}</Button>
      <input className={styles.slider} type="range" min={0} max={duration} step={0.001} value={Math.min(time, duration)}
        aria-label="素材秒数" onChange={event => resourceActions.seek(identity, Number(event.currentTarget.value))} />
      <NumberInput label="素材秒数" value={Number(time.toFixed(3))} min={0} max={duration} step={0.001}
        onChange={value => { if (value !== null) resourceActions.seek(identity, value); }} />
      <BarSeparator />
      <Button variant="ghost" onClick={() => scene.current?.fit()}>适配角色</Button>
      {!inspecting && <Button variant="ghost" onClick={() => resourceActions.inspect(identity, time)}>素材信息</Button>}
    </PanelBar>
    <ResourceCanvas library={library} clip={clip} sceneRef={scene} />
  </div>;
}

function ResourceCanvas({ library: { sha256, sourceSha256 }, clip, sceneRef }: {
  library: AnimationLibrary; clip: AnimationClip; sceneRef: RefObject<ResourceScene | null>;
}) {
  const { name, animationIndex, exportedDuration, resource: { identity, contentRevision } } = clip;
  const host = useRef<HTMLDivElement>(null);
  const panelId = usePanelApi().id;
  const panelWindow = usePanelWindow();
  const visible = usePanelVisible();
  const [failure, setFailure] = useState<number | null>(null);

  useEffect(() => {
    if (!visible || !host.current) return;
    let scene: ResourceScene;
    try {
      scene = new ResourceScene(host.current, panelWindow);
    } catch (error) {
      setFailure(consoleActions.error('动画素材预览', error));
      return;
    }
    setFailure(null);
    sceneRef.current = scene;

    const timeAt = (state: ReturnType<typeof getState>) => state.identity === identity ? state.time : 0;
    const reports = (state: ReturnType<typeof getState>) => state.selection?.kind === 'resource'
      ? state.selection.id === identity
      : state.identity === identity || state.activePanel === panelId;
    let alive = true;
    let loaded = false;
    let drawnTime: number | null = null;
    scene.onRendered = () => {
      if (drawnTime === null || !reports(getState())) return;
      writeResourceReady(panelId, {
        identity, revision: contentRevision, library: sha256, source: sourceSha256, time: drawnTime,
      });
    };
    const apply = (time: number) => {
      if (!loaded) return;
      writeResourceReady(panelId, null);
      drawnTime = null;
      if (time < 0 || time > exportedDuration) return;
      scene.setTime(time);
      drawnTime = time;
    };
    void resourceCache.file(sha256).then(async data => {
      if (!alive) return;
      await scene.load(data);
      if (!alive) return;
      scene.showClip({ name, animationIndex });
      loaded = true;
      apply(timeAt(getState()));
      scene.fit();
    }).catch(error => { if (alive) setFailure(consoleActions.error('动画素材预览', error)); });

    const unsubscribe = useWorkbench.subscribe((state, previous) => {
      const time = timeAt(state);
      if (time !== timeAt(previous)) apply(time);
      const report = reports(state);
      if (report === reports(previous)) return;
      if (!report) writeResourceReady(panelId, null);
      else if (loaded) scene.requestRender();
    });
    return () => {
      alive = false;
      unsubscribe();
      sceneRef.current = null;
      writeResourceReady(panelId, null);
      scene.dispose();
    };
  }, [visible, panelId, panelWindow, sha256, sourceSha256, name, animationIndex, exportedDuration, identity, contentRevision, sceneRef]);

  return <div className={styles.canvasWrap}>
    {failure !== null && <ErrorLine text="动画素材预览失败" entryId={failure} />}
    <div ref={host} className={styles.canvas} />
  </div>;
}
