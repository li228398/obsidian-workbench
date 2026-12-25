/**
 * 大纲属性 · P1 sidecar 纯逻辑（2026-12-24 · 豆包工作）
 *
 * 不可见属性（类型 / 主题 / 状态）存 `cache/outline/outline-attrs.json`，
 * 不进标题、不进 frontmatter；「不相关 / 评分」仍以标题行尾 ★ 标记为唯一真源。
 * 键：`filePath::归一化标题::出现序号`，并带标题指纹容错（改名后按指纹匹配、新标题覆盖）。
 * 零依赖，可直接 node:test。
 */
import { stripScoreMark } from "./section-score-markup.ts";

export type OutlineAttrStatus = "待办" | "进行中" | "已完成" | "搁置";

export interface OutlineAttrFields {
  /** 类型：观点 / 方法 / 案例 / 定义 / 其他（也允许自定义） */
  kind?: string;
  /** 主题：自由文本 */
  topic?: string;
  /** 状态：待办 / 进行中 / 已完成 / 搁置 */
  status?: string;
}

export interface OutlineAttrRecord extends OutlineAttrFields {
  filePath: string;
  title: string;
  nth: number;
  /** 归一化标题的 FNV-1a 指纹，用于行号/改名容错 */
  fingerprint: string;
  updatedAt: number;
}

export interface OutlineAttrsFile {
  version: 1;
  items: Record<string, OutlineAttrRecord>;
}

export const OUTLINE_ATTR_KINDS = ["观点", "方法", "案例", "定义", "其他"] as const;
export const OUTLINE_ATTR_STATUSES: OutlineAttrStatus[] = ["待办", "进行中", "已完成", "搁置"];

/** 去评分标记 + 裁首尾空白（不剥 # 前缀，标题原文不含 #） */
export function normalizeAttrTitle(title: string): string {
  return stripScoreMark((title || "").replace(/^\s{0,3}#{1,6}\s+/, "")).trim();
}

export function attrFingerprint(title: string): string {
  const s = normalizeAttrTitle(title);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function outlineAttrKey(filePath: string, title: string, nth = 1): string {
  const n = Math.max(1, Math.floor(nth || 1));
  return `${filePath}::${normalizeAttrTitle(title)}::${n}`;
}

export function emptyOutlineAttrs(): OutlineAttrsFile {
  return { version: 1, items: {} };
}

function validField(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s ? s.slice(0, 80) : undefined;
}

/** 容错解析：坏项丢弃，不连累整份文件 */
export function parseOutlineAttrs(raw: string): OutlineAttrsFile {
  const probe = JSON.parse(raw) as unknown;
  if (!probe || typeof probe !== "object") throw new Error("outline-attrs 不是对象");
  const obj = probe as Partial<OutlineAttrsFile>;
  const src = obj.items && typeof obj.items === "object" ? obj.items : {};
  const items: Record<string, OutlineAttrRecord> = {};
  for (const v of Object.values(src as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const r = v as Partial<OutlineAttrRecord>;
    if (typeof r.filePath !== "string" || typeof r.title !== "string") continue;
    const nth = typeof r.nth === "number" && r.nth >= 1 ? Math.floor(r.nth) : 1;
    const record: OutlineAttrRecord = {
      filePath: r.filePath,
      title: normalizeAttrTitle(r.title),
      nth,
      fingerprint: typeof r.fingerprint === "string" && r.fingerprint ? r.fingerprint : attrFingerprint(r.title),
      updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
      kind: validField(r.kind),
      topic: validField(r.topic),
      status: validField(r.status),
    };
    if (!record.kind && !record.topic && !record.status) continue;
    // 键一律按记录内容重新规范化，不信任外部文件里的键（防止错键/注入键导致串条）
    items[outlineAttrKey(record.filePath, record.title, nth)] = record;
  }
  return { version: 1, items };
}

/** 设置 / 合并一条属性；空字段（""/undefined）表示删除该字段；三项全空时删整条 */
export function setOutlineAttr(
  file: OutlineAttrsFile,
  input: { filePath: string; title: string; nth?: number } & OutlineAttrFields,
  now: number = Date.now()
): OutlineAttrsFile {
  const title = normalizeAttrTitle(input.title);
  const nth = Math.max(1, Math.floor(input.nth || 1));
  const key = outlineAttrKey(input.filePath, title, nth);
  const prev = file.items[key];
  const next: OutlineAttrRecord = {
    filePath: input.filePath,
    title,
    nth,
    fingerprint: attrFingerprint(title),
    updatedAt: now,
    kind: input.kind === undefined ? prev?.kind : validField(input.kind),
    topic: input.topic === undefined ? prev?.topic : validField(input.topic),
    status: input.status === undefined ? prev?.status : validField(input.status),
  };
  const items = { ...file.items };
  if (!next.kind && !next.topic && !next.status) delete items[key];
  else items[key] = next;
  return { version: 1, items };
}

/** 读取属性：先按 exact key，再退回同文件同指纹（标题改名/行号变化容错） */
export function getOutlineAttr(
  file: OutlineAttrsFile,
  filePath: string,
  title: string,
  nth = 1
): OutlineAttrRecord | undefined {
  const key = outlineAttrKey(filePath, title, nth);
  if (file.items[key]) return file.items[key];
  const fp = attrFingerprint(title);
  for (const rec of Object.values(file.items)) {
    if (rec.filePath === filePath && rec.fingerprint === fp) return rec;
  }
  return undefined;
}

export interface OutlineAttrFilter extends OutlineAttrFields {
  /** true 时仅匹配带任意一项属性的记录（用于「只看已标属性」） */
  any?: boolean;
}

export function matchesOutlineAttr(rec: OutlineAttrFields | undefined, filter: OutlineAttrFilter): boolean {
  if (!filter.kind && !filter.topic && !filter.status && !filter.any) return true;
  if (!rec) return false;
  if (filter.kind && rec.kind !== filter.kind) return false;
  if (filter.topic && rec.topic !== filter.topic) return false;
  if (filter.status && rec.status !== filter.status) return false;
  return true;
}