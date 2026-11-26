import type { MacroParameter } from '../../api/workspaceDocuments';
import { PanelBar } from '../../ui/blocks';
import { Button, Select, TextInput } from '../../ui/controls';

export function MacroParameterFields({ className, label, ports, valueTypes, disabled, onChange }: {
  className?: string; label: string; ports: MacroParameter[]; valueTypes: string[];
  disabled: boolean; onChange(ports: MacroParameter[]): void;
}) {
  const options = valueTypes.map(type => ({ value: type, label: type }));
  const edit = (index: number, change: Partial<MacroParameter>) =>
    onChange(ports.map((port, position) => position === index ? { ...port, ...change } : port));
  const move = (index: number, to: number) => {
    const ordered = ports.slice();
    [ordered[index], ordered[to]] = [ordered[to], ordered[index]];
    onChange(ordered);
  };
  return <section className={className} aria-label={label + '参数'}>
    {ports.map((port, index) => <PanelBar key={port.id ?? index} wrap>
      <TextInput aria-label={label + '参数名称'} placeholder={label + '参数名称'} disabled={disabled} value={port.name}
        onChange={event => edit(index, { name: event.currentTarget.value })} />
      <Select label={label + '参数类型'} disabled={disabled} value={port.type} options={options}
        onChange={type => { if (type !== null) edit(index, { type }); }} />
      {ports.length > 1 && <>
        <Button type="button" variant="ghost" disabled={disabled || index === 0} aria-label={`上移${label}参数 ${index + 1}`}
          onClick={() => move(index, index - 1)}>上移</Button>
        <Button type="button" variant="ghost" disabled={disabled || index === ports.length - 1} aria-label={`下移${label}参数 ${index + 1}`}
          onClick={() => move(index, index + 1)}>下移</Button>
      </>}
      <Button type="button" variant="ghost" disabled={disabled} aria-label={`删除${label}参数 ${index + 1}`}
        onClick={() => onChange(ports.filter((_, position) => position !== index))}>删除</Button>
    </PanelBar>)}
    <Button type="button" variant="ghost" disabled={disabled}
      onClick={() => onChange([...ports, { name: '', type: valueTypes[0] }])}>添加{label}参数</Button>
  </section>;
}
