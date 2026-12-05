// 文档 JSON 的读写：原文按宿主格式（两格缩进、"键": 值、原换行）整份写回，未改动的文件逐字节不变。
// 浮点成员在原文里写作 1.0 这类整数值时，解析为 JsonFloat 保留小数点；新写入的浮点也用 JsonFloat。

export class JsonFloat {
  constructor(readonly value: number) {}
}

export type JsonValue = null | boolean | number | bigint | string | JsonFloat | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export const getIn = (value: JsonValue | undefined, keys: readonly (string | number)[]): JsonValue | undefined =>
  keys.reduce<JsonValue | undefined>((current, key) =>
    current !== null && typeof current === 'object' && !(current instanceof JsonFloat) && Object.hasOwn(current, key)
      ? (current as Record<string | number, JsonValue>)[key] : undefined, value);

function setOwnMember(target: Record<string | number, JsonValue>, key: string | number, value: JsonValue) {
  if (Object.hasOwn(target, key)) target[key] = value;
  else Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

export function setIn(target: JsonValue, keys: readonly (string | number)[], value: JsonValue) {
  let current = target as Record<string | number, JsonValue>;
  for (const key of keys.slice(0, -1)) {
    if (!Object.hasOwn(current, key) || current[key] == null) setOwnMember(current, key, {});
    current = current[key] as Record<string | number, JsonValue>;
  }
  setOwnMember(current, keys[keys.length - 1], value);
}

type SourceReviver = (key: string, value: unknown, context: { source?: string }) => unknown;

export function parseSkillJson(text: string): JsonValue {
  const reviver: SourceReviver = (_key, value, context) => {
    if (typeof value !== 'number') return value;
    const source = context.source!;
    if (/[.eE]/.test(source)) return Number.isInteger(value) ? new JsonFloat(value) : value;
    return Number.isSafeInteger(value) ? value : BigInt(source);
  };
  return JSON.parse(text, reviver as Parameters<typeof JSON.parse>[1]) as JsonValue;
}

// 深拷贝，保留 JsonFloat。
export function cloneJson<T extends JsonValue>(value: T): T {
  if (value instanceof JsonFloat) return new JsonFloat(value.value) as T;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => cloneJson(item)) as T;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneJson(item)])) as T;
}

// 按键序（序数比较）重排对象成员，与宿主写出的 JSON 一致。
export const sortedObject = (value: JsonObject): JsonObject =>
  Object.fromEntries(Object.keys(value).sort((left, right) => left < right ? -1 : left > right ? 1 : 0).map(key => [key, value[key]]));

export const numberOf = (value: JsonValue | undefined) => value instanceof JsonFloat ? value.value : typeof value === 'number' ? value : NaN;

function floatText(value: number): string {
  if (Object.is(value, -0)) return '-0.0';
  const formatted = String(value);
  return Number.isInteger(value) && !formatted.includes('e') ? `${formatted}.0` : formatted;
}

export function stringifySkillJson(value: JsonValue, newline: string): string {
  const write = (item: JsonValue, indent: string): string => {
    if (item instanceof JsonFloat) return floatText(item.value);
    if (typeof item === 'bigint') return item.toString();
    if (typeof item === 'number' && Object.is(item, -0)) return '-0';
    if (item === null || typeof item !== 'object') return JSON.stringify(item);
    const inner = indent + '  ';
    if (Array.isArray(item))
      return item.length ? `[${newline}${item.map(entry => inner + write(entry, inner)).join(`,${newline}`)}${newline}${indent}]` : '[]';
    const keys = Object.keys(item);
    return keys.length
      ? `{${newline}${keys.map(key => `${inner}${JSON.stringify(key)}: ${write(item[key], inner)}`).join(`,${newline}`)}${newline}${indent}}`
      : '{}';
  };
  return write(value, '');
}

// 原文的换行与结尾空白（宿主文件为 CRLF 正文、LF 结尾）。
export interface TextShape { newline: string; tail: string }
export const shapeOf = (text: string): TextShape =>
  ({ newline: text.includes('\r\n') ? '\r\n' : '\n', tail: text.slice(text.trimEnd().length) });
export const writeSkillJson = (value: JsonValue, shape: TextShape) => stringifySkillJson(value, shape.newline) + shape.tail;

// 宿主 Timeline 时间以 FP 原始值（秒 × 65536）存盘。
export const fpRaw = (seconds: number) => Math.round(seconds * 65536);
export const fpSeconds = (raw: number) => raw / 65536;
