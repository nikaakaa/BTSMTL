import { useShallow } from 'zustand/react/shallow';
import { session } from '../state/session';
import { useWorkbench } from '../state/store';
import { Empty } from '../ui/blocks';
import { Button } from '../ui/controls';

export function RunSubmissionButton({ showReason = false }: { showReason?: boolean }) {
  const { label, blocked, hint } = useWorkbench(useShallow(session.runSubmissionAction));
  return <>
    <Button disabled={blocked !== null} tip={hint} onClick={() => void session.startNewRun()}>{label}</Button>
    {showReason && blocked !== null && <Empty text={blocked} />}
  </>;
}
