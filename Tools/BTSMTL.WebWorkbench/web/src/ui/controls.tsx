import { Button as BaseButton } from '@base-ui/react/button';
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Input } from '@base-ui/react/input';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { NumberField } from '@base-ui/react/number-field';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Tooltip } from '@base-ui/react/tooltip';
import { useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import styles from './controls.module.css';
import { CheckIcon } from './icons';
import { usePortalContainer } from './portal';

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

// ── 悬停提示：工作台唯一的悬停提示，同一外观与时机；不用系统 title ──
// content 为解释或不可用原因，不写进面板正文，总是提示；name 为元素的名字，只在被截断或没写出来时补在提示首行，
// 只有 name 时名字完整可见就不提示。名字所在元素标 data-name（触发元素自身或其内部）；没有该元素视为没写出来。
// 第一次悬停等 500 毫秒，之后 400 毫秒内移到相邻元素立即显示（Tooltip.Provider 的分组）。触发元素不嵌套。

export function TipProvider({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delay={500} closeDelay={0}>{children}</Tooltip.Provider>;
}

function nameCut(trigger: Element | undefined): boolean {
  const text = trigger?.matches('[data-name]') ? trigger : trigger?.querySelector('[data-name]');
  return !text || text.scrollWidth > text.clientWidth;
}

function TipPopup({ children }: { children: ReactNode }) {
  const container = usePortalContainer();
  return (
    <Tooltip.Portal container={container}>
      <Tooltip.Positioner className={styles.positioner} sideOffset={6}>
        <Tooltip.Popup className={styles.tooltip}>{children}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  );
}

export function Tip({ content, name, children }: { content?: ReactNode; name?: string; children: ReactElement }) {
  const [cut, setCut] = useState(false);
  const explained = content !== null && content !== undefined && content !== '';
  if (!explained && !name) return children;
  return (
    <Tooltip.Root onOpenChange={name ? (open, details) => {
      if (!open) return;
      const hidden = nameCut(details.trigger);
      if (!hidden && !explained) details.cancel();
      else setCut(hidden);
    } : undefined}>
      <Tooltip.Trigger render={children} />
      <TipPopup>{name && cut ? explained ? <>{name}{'\n'}{content}</> : name : content}</TipPopup>
    </Tooltip.Root>
  );
}

// 表单字段名：写不下时悬停补全；有 tip 时提示说明，名字写不下时补在首行。
export function FieldLabel({ label, tip }: { label: string; tip?: string }) {
  return <Tip name={label} content={tip}><label data-name>{label}</label></Tip>;
}

// 大量同类元素（如曲线采样点）共用一个提示：TipGroup 放一次，各元素用 GroupTip 带上各自的说明。
export type TipGroupHandle = Tooltip.Handle<ReactNode>;
export const createTipGroup = (): TipGroupHandle => Tooltip.createHandle<ReactNode>();

export function TipGroup({ group }: { group: TipGroupHandle }) {
  return <Tooltip.Root handle={group}>{({ payload }) => <TipPopup>{payload}</TipPopup>}</Tooltip.Root>;
}

export function GroupTip({ group, content, children }: { group: TipGroupHandle; content: ReactNode; children: ReactElement }) {
  return <Tooltip.Trigger handle={group} payload={content} render={children} />;
}

// ── 按钮 ──

export interface ButtonProps extends Omit<ComponentProps<typeof BaseButton>, 'className'> {
  variant?: 'default' | 'icon' | 'ghost';
  pressed?: boolean;
  tip?: ReactNode;
  className?: string;
}

export function Button({ variant = 'default', pressed, tip, className, ...props }: ButtonProps) {
  const button = (
    <BaseButton
      {...props}
      focusableWhenDisabled={tip ? true : props.focusableWhenDisabled}
      aria-pressed={pressed}
      className={join(styles.button, variant === 'icon' && styles.icon, variant === 'ghost' && styles.ghost, className)}
    />
  );
  return tip ? <Tip content={tip}>{button}</Tip> : button;
}

// ── 下拉选择 ──

export interface Option<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  value: T | null;
  options: Option<T>[];
  onChange(value: T): void;
  placeholder?: string;
  disabled?: boolean;
  label: string;
  tip?: ReactNode;
  // ghost：工具栏与面包屑里的平铺下拉，平时无底色。
  variant?: 'default' | 'ghost';
}

export function Select<T extends string>({ value, options, onChange, placeholder, disabled, label, tip, variant = 'default' }: SelectProps<T>) {
  const container = usePortalContainer();
  const trigger = (
    <BaseSelect.Trigger className={join(styles.trigger, variant === 'ghost' && styles.ghost)} aria-label={label}>
      <BaseSelect.Value className={styles.triggerValue} placeholder={placeholder} />
      <span className={styles.caret} aria-hidden />
    </BaseSelect.Trigger>
  );
  return (
    <BaseSelect.Root<T>
      value={value}
      items={options.map(option => ({ value: option.value, label: option.label }))}
      onValueChange={next => { if (next !== null) onChange(next); }}
      disabled={disabled}
    >
      {tip ? <Tip content={tip}>{trigger}</Tip> : trigger}
      <BaseSelect.Portal container={container}>
        <BaseSelect.Positioner className={styles.positioner} alignItemWithTrigger={false} sideOffset={2}>
          <BaseSelect.Popup className={styles.popup}>
            <BaseSelect.List>
              {options.map(option => (
                <BaseSelect.Item key={option.value} value={option.value} disabled={option.disabled} className={styles.item}>
                  <BaseSelect.ItemIndicator className={styles.indicator}><CheckIcon /></BaseSelect.ItemIndicator>
                  <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

// ── 菜单与右键菜单 ──

export type MenuEntry =
  | { kind?: 'item'; label: ReactNode; onSelect(): void; disabled?: boolean; tip?: ReactNode }
  | { kind: 'check'; label: ReactNode; checked: boolean; onChange(checked: boolean): void; disabled?: boolean }
  // 单选：点击即选中并关闭菜单，当前项带对勾。
  | { kind: 'radio'; label: ReactNode; checked: boolean; onSelect(): void; disabled?: boolean; tip?: ReactNode }
  | { kind: 'separator' }
  | { kind: 'label'; label: ReactNode };

type MenuParts = typeof BaseMenu | typeof BaseContextMenu;

function MenuEntries({ parts, entries }: { parts: MenuParts; entries: MenuEntry[] }) {
  return entries.map((entry, index) => {
    switch (entry.kind) {
      case 'separator':
        return <parts.Separator key={index} className={styles.separator} />;
      case 'label':
        return <div key={index} className={styles.groupLabel}>{entry.label}</div>;
      case 'check':
        return (
          <parts.CheckboxItem key={index} className={styles.item} checked={entry.checked}
            onCheckedChange={entry.onChange} disabled={entry.disabled}>
            <parts.CheckboxItemIndicator className={styles.indicator}><CheckIcon /></parts.CheckboxItemIndicator>
            {entry.label}
          </parts.CheckboxItem>
        );
      default: {
        const current = entry.kind === 'radio' && entry.checked;
        const item = (
          <parts.Item key={index} className={styles.item} onClick={entry.onSelect} disabled={entry.disabled}
            aria-current={current || undefined}>
            {current && <span className={styles.indicator}><CheckIcon /></span>}
            {entry.label}
          </parts.Item>
        );
        return entry.tip ? <Tip key={index} content={entry.tip}>{item}</Tip> : item;
      }
    }
  });
}

// iconOnly：按钮只有图标，悬停时用 label 作说明。
export function MenuButton({ label, entries, children, variant = 'default', caret = false, className, iconOnly = false, onOpenChange }: {
  label: string;
  entries: MenuEntry[];
  children: ReactNode;
  variant?: ButtonProps['variant'];
  caret?: boolean;
  className?: string;
  iconOnly?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const container = usePortalContainer();
  return (
    <BaseMenu.Root onOpenChange={onOpenChange}>
      <Tip content={iconOnly ? label : undefined}>
        <BaseMenu.Trigger aria-label={label}
          className={join(styles.button, variant === 'icon' && styles.icon, variant === 'ghost' && styles.ghost, className)}>
          {children}
          {caret && <span className={styles.caret} />}
        </BaseMenu.Trigger>
      </Tip>
      <BaseMenu.Portal container={container}>
        <BaseMenu.Positioner className={styles.positioner} sideOffset={2} align="start">
          <BaseMenu.Popup className={styles.popup}>
            <MenuEntries parts={BaseMenu} entries={entries} />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function ContextMenu({ entries, children }: { entries: MenuEntry[]; children: ReactElement }) {
  const container = usePortalContainer();
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={children} />
      <BaseContextMenu.Portal container={container}>
        <BaseContextMenu.Positioner className={styles.positioner}>
          <BaseContextMenu.Popup className={styles.popup}>
            <MenuEntries parts={BaseContextMenu} entries={entries} />
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

// ── 输入 ──

// 对象引用框：kind 为类型色变量，如 'var(--track-anim)'。给出 onOpen 时整框可点击，跳到所引用的对象。
export function ObjectField({ text, kind, className, onOpen, tip }: {
  text: ReactNode; kind?: string; className?: string; onOpen?(): void; tip?: string;
}) {
  const content = (
    <>
      <i className={styles.objectIcon} />
      <span className={styles.objectText} data-name>{text}</span>
      <i className={styles.objectPick} />
    </>
  );
  const style = kind ? { ['--kind' as string]: kind } : undefined;
  return (
    <Tip name={typeof text === 'string' ? text : undefined} content={tip}>
      {onOpen
        ? <button type="button" className={join(styles.objectField, styles.objectLink, className)} style={style} onClick={onOpen}>{content}</button>
        : <span className={join(styles.objectField, className)} style={style}>{content}</span>}
    </Tip>
  );
}

export function CheckMark({ checked }: { checked: boolean }) {
  return <span className={styles.check} aria-hidden>{checked && <CheckIcon />}</span>;
}

export function Checkbox({ checked, onChange, disabled, label }: { checked: boolean; onChange(checked: boolean): void; disabled?: boolean; label: string }) {
  return (
    <BaseCheckbox.Root className={styles.check} checked={checked} onCheckedChange={next => onChange(next)} disabled={disabled} aria-label={label}>
      <BaseCheckbox.Indicator render={<CheckIcon />} />
    </BaseCheckbox.Root>
  );
}

export function TextInput({ className, ...props }: Omit<ComponentProps<typeof Input>, 'className'> & { className?: string }) {
  return <Input {...props} className={join(styles.field, className)} />;
}

export interface NumberInputProps {
  value: number | null;
  onChange(value: number | null): void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  label: string;
  // 占满所在格（检查器字段），否则为固定窄框。
  wide?: boolean;
}

// 按原值显示：不分组、不截断小数，避免作者数值在聚焦提交时被显示精度改写。
const exactNumber: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 12 };

export function NumberInput({ value, onChange, min, max, step, disabled, label, wide }: NumberInputProps) {
  return (
    <NumberField.Root value={value} onValueCommitted={next => onChange(next)} min={min} max={max} step={step}
      disabled={disabled} format={exactNumber}>
      <NumberField.Group className={join(styles.numberGroup, wide && styles.numberWide)}>
        {/* Base UI 只在失焦或方向键时提交；回车与文本框一致，经失焦提交后留在原框继续编辑。 */}
        <NumberField.Input className={styles.field} aria-label={label} onKeyDown={event => {
          if (event.key !== 'Enter') return;
          const input = event.currentTarget;
          input.blur();
          input.focus();
        }} />
      </NumberField.Group>
    </NumberField.Root>
  );
}
