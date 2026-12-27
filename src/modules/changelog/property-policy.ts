// 豆包工作 · 01 属性治理口径（2026-12-27）
//
// 属性浏览器把 frontmatter 分成「受管属性 / 写入属性 / 普通属性」三类，
// 批量改写保护也依赖「受管属性」名单。名单放设置区（「属性治理」分组）里，
// 这里只负责解析、默认值与运行期读取，不依赖 obsidian，方便设置单测与纯函数复用。

/** 用户明确声明勿动、且由属性整理入口写入的默认受管字段（与旧私有字段口径一致）。 */
export const DEFAULT_PRIVATE_FIELDS: readonly string[] = [
  "笔记状态",
  "整理次数",
  "整理时间",
  "评分",
  "#归档",
  "归档时间",
];

/** 默认受管属性全集：私有字段 ∪ 阅读状态体系字段。 */
export const DEFAULT_MANAGED_FIELDS: readonly string[] = [
  ...DEFAULT_PRIVATE_FIELDS,
  "阅读状态",
  "开始日期",
  "计划日期",
  "已读日期",
  "阅读优先级",
  "添加时间",
  "阅读进度",
];

/**
 * 默认写入属性全集：插件会写入或维护的 frontmatter 字段。
 * 动态名称（导出批次 / 排版整理修改·创建 / 排版整理补充属性）由调用方在运行时自动并入，
 * 不依赖用户在名单里手工同步。
 */
export const DEFAULT_WRITTEN_FIELDS: readonly string[] = [
  ...DEFAULT_MANAGED_FIELDS,
  "修改",
  "创建",
  "文件导出批次",
  "hb-generated",
  "hb-plugin",
  "outline-bookmark-backup",
  "类型",
  "状态",
  "目标字数",
  "更新",
];

/** 把设置区 textarea 解析成去空、去重、保序的属性名列表；支持每行一个或逗号分隔。 */
export function parsePropertyList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      const p = String(item ?? "").trim();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
    return out;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[\n,]/)) {
    const p = part.trim();
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

let configuredManaged: readonly string[] = DEFAULT_MANAGED_FIELDS;
let configuredWritten: readonly string[] = DEFAULT_WRITTEN_FIELDS;

/**
 * 设置变更时刷新运行期名单。
 * 传入 undefined/null 视为恢复默认；显式传空字符串/空列表则真正清空（用户可在设置里关掉保护）。
 */
export function applyPropertyPolicy(managedRaw: unknown, writtenRaw: unknown): void {
  configuredManaged =
    managedRaw === undefined || managedRaw === null
      ? DEFAULT_MANAGED_FIELDS
      : Object.freeze(parsePropertyList(managedRaw));
  configuredWritten =
    writtenRaw === undefined || writtenRaw === null
      ? DEFAULT_WRITTEN_FIELDS
      : Object.freeze(parsePropertyList(writtenRaw));
}

/** 测试收尾 / 设置重置用：恢复内置默认名单。 */
export function resetPropertyPolicy(): void {
  configuredManaged = DEFAULT_MANAGED_FIELDS;
  configuredWritten = DEFAULT_WRITTEN_FIELDS;
}

export function getManagedFieldList(): readonly string[] {
  return configuredManaged;
}

export function getWrittenFieldList(): readonly string[] {
  return configuredWritten;
}

/** 受管属性（保护名单）：批量改写/删除应拦截，属性浏览器归入「受管属性」。 */
export function isManagedProperty(name: string): boolean {
  return configuredManaged.includes(String(name ?? "").trim());
}

/** 写入属性：插件会写入或维护的字段，属性浏览器给出「写入」标识与风险提醒。 */
export function isWrittenProperty(name: string): boolean {
  return configuredWritten.includes(String(name ?? "").trim());
}

export function defaultManagedText(): string {
  return DEFAULT_MANAGED_FIELDS.join("\n");
}

export function defaultWrittenText(): string {
  return DEFAULT_WRITTEN_FIELDS.join("\n");
}