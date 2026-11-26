import { lazy, Suspense } from 'react';
import type { AnimationClip, AnimationLibrary } from '../../api/types';
import styles from './project.module.css';

const AnimationDetails = lazy(() => import('./AnimationDetails').then(({ AnimationDetails }) => ({ default: AnimationDetails })));

export function AnimationPreview({ library, clip }: { library: AnimationLibrary; clip: AnimationClip }) {
  return <Suspense fallback={<div className={styles.note}>正在加载动画预览。</div>}>
    <AnimationDetails library={library} clip={clip} />
  </Suspense>;
}
