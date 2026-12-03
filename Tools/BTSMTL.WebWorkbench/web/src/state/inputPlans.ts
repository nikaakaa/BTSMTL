import type { InputCatalog, PlayerInputChoice } from '../api/types';
import type { PreviewQuickInputSource } from '../api/previewQuickRecords';

export type InputPlanSelection = { actorId: string; inputPlanRoot: string; schemeId: string };

export function resolveInputScheme(player: InputCatalog['players'][number], selection: InputPlanSelection | undefined) {
  if (selection === undefined) return null;
  const plan = player.localPlans.find(item => item.path === selection.inputPlanRoot);
  const scheme = plan?.schemes.find(item => item.id === selection.schemeId);
  return plan && scheme ? { plan, scheme } : null;
}

export function localPlayerInputs(catalog: InputCatalog, selections: readonly InputPlanSelection[]) {
  const players: PlayerInputChoice[] = [];
  for (const player of catalog.players) {
    if (!player.localPlans.length)
      return { kind: 'unavailable', reason: `${player.actorId} 没有可用的本地输入方案` } as const;
    const selection = selections.find(item => item.actorId === player.actorId);
    const resolved = resolveInputScheme(player, selection);
    if (resolved === null)
      return { kind: 'unavailable', reason: `请为 ${player.actorId} 选择当前场景可用的输入方案` } as const;
    const { plan, scheme } = resolved;
    players.push({ actorId: player.actorId, inputPlanRoot: plan.path, inputPlanRevision: plan.revision, schemeIndex: scheme.index });
  }
  return { kind: 'available', players } as const;
}

export function quickRunInputSelection(catalog: InputCatalog, actorId: string,
  source: Extract<PreviewQuickInputSource, { kind: 'documentInput' }>): InputPlanSelection {
  const player = catalog.players.find(item => item.actorId === actorId);
  if (player === undefined) throw new Error(`当前真实场景没有快速预览角色 ${actorId}`);
  const plan = player.localPlans.find(item => item.documentPath === source.documentPath && item.id === source.inputId);
  if (plan === undefined) throw new Error('当前真实场景没有所选输入方案；请选择与方案匹配的场景或先应用入口内容');
  const scheme = plan.schemes.find(item => item.id === source.schemeId);
  if (scheme === undefined) throw new Error('所选输入方案已被删除或更换，请重新选择');
  return { actorId, inputPlanRoot: plan.path, schemeId: scheme.id };
}
