// 设置注册表（M0-3）
// 职责：收集各模块的 section、按契约校验、给出渲染顺序。
// 不做的事：不读写磁盘、不碰 DOM —— 那两件事分别在 store.ts 与 render.ts。

import type {
  SettingsSection,
  SettingItem,
  ValidationIssue,
  ValidationResult,
} from "./types.ts";

const ID_RE = /^[a-z][a-z0-9-]*$/;

/** 供开发期与单测复用的纯校验函数：不抛错，返回问题清单。 */
export function validateSection(section: SettingsSection): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const scope = `section:${section.id}`;

  if (!ID_RE.test(section.id)) issues.push({ scope, message: `section id 不合规（${section.id}）` });
  if (!section.title.trim()) issues.push({ scope, message: "section 缺 title" });

  const seen = new Set<string>();
  const seenGroup = new Set<string>();

  for (const item of section.items) {
    const at = `${scope}.${item.key}`;
    if (!ID_RE.test(item.key)) issues.push({ scope: at, message: `key 不合规（${item.key}）` });
    if (seen.has(item.key)) issues.push({ scope: at, message: `key 在模块内重复（${item.key}）` });
    seen.add(item.key);
    if (!item.label.trim()) issues.push({ scope: at, message: "缺 label" });
    if (item.group) seenGroup.add(item.group);

    issues.push(...validateItem(item, at));
  }

  return issues;
}

function validateItem(item: SettingItem, at: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const need = (cond: boolean, message: string) => {
    if (!cond) issues.push({ scope: at, message });
  };

  switch (item.kind) {
    case "toggle":
      need(typeof item.default === "boolean", "toggle 的 default 必须是布尔");
      break;
    case "text":
    case "textarea":
      need(typeof item.default === "string", "文本项 default 必须是字符串");
      break;
    case "number":
      need(Number.isFinite(item.default), "number 的 default 必须是数字");
      need(item.min === undefined || item.max === undefined || item.min <= item.max, "number 的 min 大于 max");
      if (item.min !== undefined) need(item.default >= item.min, "number 的 default 小于 min");
      if (item.max !== undefined) need(item.default <= item.max, "number 的 default 大于 max");
      break;
    case "slider":
      need(Number.isFinite(item.default), "slider 的 default 必须是数字");
      need(item.min < item.max, "slider 的 min 必须小于 max");
      need(item.step > 0, "slider 的 step 必须为正");
      need(item.default >= item.min && item.default <= item.max, "slider 的 default 超出范围");
      break;
    case "dropdown": {
      need(item.options.length > 0, "dropdown 至少要有一个选项");
      const values = new Set(item.options.map((o) => o.value));
      need(values.size === item.options.length, "dropdown 的选项 value 有重复");
      need(values.has(item.default), "dropdown 的 default 不在选项里");
      break;
    }
    case "multiselect": {
      need(item.options.length > 0, "multiselect 至少要有一个选项");
      const values = new Set(item.options.map((o) => o.value));
      need(values.size === item.options.length, "multiselect 的选项 value 有重复");
      need(Array.isArray(item.default), "multiselect 的 default 必须是数组");
      need(item.default.every((v) => values.has(v)), "multiselect 的 default 含未声明的选项");
      break;
    }
    case "color":
      need(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(item.default), "color 的 default 必须是十六进制色值");
      break;
    case "button":
      need(!!item.buttonText.trim(), "button 缺 buttonText");
      need(typeof item.action === "function", "button 缺 action");
      break;
    default: {
      // 穷尽检查：将来加类型时这里会编译不过，逼着补分支
      const never: never = item;
      issues.push({ scope: at, message: `未知控件类型（${(never as { kind?: string }).kind ?? "?"}）` });
    }
  }
  return issues;
}

/** 注册表：注册即校验，坏 section 直接拒绝，不让它进渲染。 */
export class SettingsRegistry {
  private readonly sections = new Map<string, SettingsSection>();

  register(section: SettingsSection): void {
    const issues = validateSection(section);
    if (issues.length) {
      const detail = issues.map((i) => `${i.scope} ${i.message}`).join("; ");
      throw new Error(`设置区校验失败：${detail}`);
    }
    if (this.sections.has(section.id)) {
      throw new Error(`设置区 id 重复：${section.id}`);
    }
    this.sections.set(section.id, section);
  }

  /** 渲染顺序：order 升序，order 相同按 id 字典序，保证多次运行顺序一致。 */
  list(): SettingsSection[] {
    return [...this.sections.values()].sort((a, b) => {
      const oa = a.order ?? 100;
      const ob = b.order ?? 100;
      return oa === ob ? a.id.localeCompare(b.id) : oa - ob;
    });
  }

  get(id: string): SettingsSection | undefined {
    return this.sections.get(id);
  }

  /** 全部默认值，扁平化为 `modules.<id>.<key>`，供 store 初始化。 */
  defaults(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const section of this.sections.values()) {
      for (const item of section.items) {
        if (item.kind === "button") continue;
        out[`modules.${section.id}.${item.key}`] = item.default;
      }
    }
    return out;
  }

  validateAll(): ValidationResult {
    const issues: ValidationIssue[] = [];
    for (const section of this.sections.values()) issues.push(...validateSection(section));
    return { ok: issues.length === 0, issues };
  }
}

/** 把扁平键写进嵌套对象（`a.b.c` → {a:{b:{c}}}），store 与迁移器共用。 */
export function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const k = parts[i] as string;
    const next = cur[k];
    if (typeof next !== "object" || next === null || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1] as string] = value;
}

/** 读扁平键，路径不存在时返回 undefined（不抛错）。 */
export function getByPath(source: Record<string, unknown>, path: string): unknown {
  let cur: unknown = source;
  for (const part of path.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
