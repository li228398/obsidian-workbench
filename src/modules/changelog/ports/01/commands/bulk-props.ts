import { App, TFile, TFolder, Notice } from "obsidian";
import type VaultChangelogPlugin from "../main";
import {
  READING_STATUS_FIELD,
  READING_MANAGED_FIELDS,
  applyReadingStatusFields,
  type ReadingStatus,
} from "../reading-status";
import { type MatchMode, scalarMatches, valueMatches } from "../core/property-index";
import {
  DEFAULT_MANAGED_FIELDS,
  DEFAULT_PRIVATE_FIELDS,
  isManagedProperty,
  isWrittenProperty,
  getManagedFieldList,
  getWrittenFieldList,
} from "../../../property-policy";
import { swallow } from '../core/swallow'

/**
 * 批量属性/标签操作核心逻辑。
 * 设计要点：
 *  - 任意自定义字段（自由输入属性名+值），但内置私有字段黑名单，提示用户避开。
 *  - 操作前可预览（dryRun 计算影响文件清单与改动内容）。
 *  - 操作后提供一键撤销（把每篇被改文件的原始 frontmatter 快照缓存，整批回滚）。
 */

/** 默认私有字段（受管属性默认子集）；实际运行名单见设置区「属性治理」→ `managed-properties`。 */
export const PRIVATE_FIELDS: readonly string[] = DEFAULT_PRIVATE_FIELDS;

export type BulkOpKind = "property" | "tag";

/** 一次添加多项属性时的一项草稿（豆包工作 2026-12-25）。 */
export interface BulkPropDraft {
  name: string;
  value: string;
  /** 同一属性的多个值（与 value 合并去重；豆包工作 2026-12-25）。 */
  values?: string[];
}

/** 按属性名归并后的属性组（多值用 values 表示；豆包工作 2026-12-25）。 */
export interface BulkPropGroup {
  name: string;
  values: string[];
}

/**
 * 标签输入框一次可以贴多个标签：英文/中文逗号、分号、空白均可分隔。
 * 导出供 UI 与单测共用（豆包工作 2026-12-25）。
 */
export function splitTagInput(raw: string): string[] {
  return raw
    .split(/[,，;；\s]+/)
    .map((t) => normalizeTag(t))
    .filter(Boolean);
}

/**
 * 属性值一次可以贴多个：中英文逗号与换行分隔。不清洗值内容，只去首尾空白。
 * 仅在用户手动输入/粘贴时启用；点选候选项不会触发拆分（豆包工作 2026-12-25）。
 */
export function splitValueInput(raw: string): string[] {
  return raw
    .split(/[,，\r\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * 规范化「本次要添加的标签集合」：tags 数组（多选）优先，兼容单值 tag。
 * 去 #、去空、去重、保序。
 */
export function resolveBulkTags(req: Pick<BulkApplyRequest, "tag" | "tags">): string[] {
  const raw = req.tags?.length ? req.tags : req.tag ? [req.tag] : [];
  const out: string[] = [];
  for (const r of raw) {
    const t = normalizeTag(r);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function draftValuesOf(d: BulkPropDraft): string[] {
  const out: string[] = [];
  const push = (raw: unknown) => {
    const s = String(raw ?? "");
    if (!out.includes(s)) out.push(s);
  };
  for (const v of d.values ?? []) {
    if (String(v ?? "") === "") continue;
    push(v);
  }
  if (!out.length || String(d.value ?? "") !== "") push(d.value ?? "");
  return out.length ? out : [""];
}

/**
 * 规范化「本次要添加/设置的属性组」：
 *  - 支持 props 多行（同名多行自动合并为多值）与 propValues 多值；
 *  - 组内值去重保序；兼容旧单值 propName/propValue。
 */
export function resolveBulkPropGroups(
  req: Pick<BulkApplyRequest, "propName" | "propValue" | "props" | "propValues">,
): BulkPropGroup[] {
  const raw: BulkPropDraft[] = req.props?.length
    ? req.props
    : req.propName
      ? [{
          name: req.propName,
          value: req.propValue ?? "",
          values: req.propValues?.length ? req.propValues : undefined,
        }]
      : [];
  const byName = new Map<string, BulkPropGroup>();
  for (const d of raw) {
    const name = String(d.name ?? "").trim();
    if (!name) continue;
    const vals = draftValuesOf(d);
    const g = byName.get(name);
    if (!g) {
      byName.set(name, { name, values: vals });
      continue;
    }
    for (const v of vals) {
      if (v === "") {
        if (!g.values.length) g.values.push("");
        continue;
      }
      if (g.values.length === 1 && g.values[0] === "") g.values.length = 0;
      if (!g.values.includes(v)) g.values.push(v);
    }
  }
  return [...byName.values()];
}

/** 兼容旧导出：把属性组摊平为单值草稿列表。 */
export function resolveBulkProps(
  req: Pick<BulkApplyRequest, "propName" | "propValue" | "props" | "propValues">,
): BulkPropDraft[] {
  const out: BulkPropDraft[] = [];
  for (const g of resolveBulkPropGroups(req)) {
    for (const v of g.values) out.push({ name: g.name, value: v });
  }
  return out;
}

/** 规范化「本次要删除的属性名集合」：propNames 数组（多选）优先，兼容单值 propName。 */
export function resolveDeletePropNames(req: Pick<BulkApplyRequest, "propName" | "propNames">): string[] {
  const raw = req.propNames?.length ? req.propNames : req.propName ? [req.propName] : [];
  const out: string[] = [];
  for (const r of raw) {
    const name = String(r ?? "").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 规范化多属性重命名对：propRenames 数组优先，兼容单值 propName/propNewName。 */
export function resolvePropRenames(req: Pick<BulkApplyRequest, "propName" | "propNewName" | "propRenames">): Array<{ from: string; to: string }> {
  const raw = req.propRenames?.length
    ? req.propRenames
    : req.propName
      ? [{ from: req.propName, to: req.propNewName ?? "" }]
      : [];
  const out: Array<{ from: string; to: string }> = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const from = String(r?.from ?? "").trim();
    const to = String(r?.to ?? "").trim();
    if (!from || seen.has(from)) continue;
    seen.add(from);
    out.push({ from, to });
  }
  return out;
}

/** 规范化多标签重命名对：tagRenames 数组优先，兼容单值 tag/tagNewName。 */
export function resolveTagRenames(req: Pick<BulkApplyRequest, "tag" | "tagNewName" | "tagRenames">): Array<{ from: string; to: string }> {
  const raw = req.tagRenames?.length
    ? req.tagRenames
    : req.tag
      ? [{ from: req.tag, to: req.tagNewName ?? "" }]
      : [];
  const out: Array<{ from: string; to: string }> = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const from = normalizeTag(r?.from ?? "");
    const to = normalizeTag(r?.to ?? "");
    if (!from || seen.has(from)) continue;
    seen.add(from);
    out.push({ from, to });
  }
  return out;
}

/** 把一组已解析的值收敛成实际写入值：阅读状态等受控字段只取首值，其余多值写数组。 */
function groupAppliedValue(name: string, parsed: unknown[]): unknown {
  if (name === READING_STATUS_FIELD) return parsed[0];
  return parsed.length > 1 ? parsed : parsed[0];
}

/**
 * 目标已存在该属性时的处理策略（2026-09-24 新增 append）：
 *  - skip：跳过，保留原值（默认，最安全）
 *  - append：把新值**并入**已有值（标量 → 数组，数组 → 去重 push），用于「给已有属性补值」
 *  - overwrite：用新值替换原值
 */
export type ExistingPolicy = "skip" | "append" | "overwrite";

/**
 * 操作模式：
 *  - add：批量添加（原行为）
 *  - delete：批量删除（标签 / 属性）—— 用户 9-22 提的真实痛点：
 *    正文里一段话被格式错误变成 `#某段话`，平时要手动去文档里找位置，太麻烦。
 *  - set：批量改值（属性级，P0 E3）—— 覆盖已有值，撤销走同一快照。
 *  - rename：批量重命名属性键（P0 E4）—— **单事务** `fm[新]=fm[旧]; delete fm[旧]`，天然原子。
 */
export type BulkMode = "add" | "delete" | "set" | "rename" | "rename-value";

/**
 * 删除属性遇到列表值时的处理（P0 E2 / 缺陷 C2）：
 *  - remove-key（默认）：整键删除——属性键从文件消失（可配合值匹配只删命中的文件）。
 *  - remove-element：只移除匹配的**元素**（`["a","b"]` 删 a → 留 `["b"]`）；删空后整键删除。
 */
export type ListOp = "remove-key" | "remove-element";

export interface BulkApplyRequest {
  files: TFile[];
  kind: BulkOpKind;
  /** 添加 / 删除。缺省 "add"，旧调用完全不受影响。 */
  mode?: BulkMode;
  /** 删除标签时是否连子孙一起删（#a/b → #a/b/c）。缺省 false = 仅精确，最保守。 */
  includeDescendants?: boolean;
  /** 删除属性时的可选「值匹配」：填了则只删值等于它的，不填=按属性名全删。 */
  propMatchValue?: string;
  /** kind=property 时的属性名；kind=tag 时忽略（用 tag 字段） */
  propName?: string;
  /** 写入的属性值（字符串/数字/布尔统一按原样写入）；modeset 支持多值 */
  propValue?: string;
  /** mode="set" 时把属性改为多个值（非空则优先于 propValue；豆包工作 2026-12-25）。 */
  propValues?: string[];
  /** kind=tag 时的标签名（不含 # 与空格） */
  tag?: string;
  /** 添加模式：一次添加多个标签（与 tag 二选一，优先本字段；豆包工作 2026-12-25）。 */
  tags?: string[];
  /** 删除模式：一次删除多个标签（与 tag 二选一，优先本字段；豆包工作 2026-12-25）。 */
  /** 添加模式：一次添加多个属性（与 propName/propValue 二选一，优先本字段；豆包工作 2026-12-25）。 */
  props?: BulkPropDraft[];
  /** 删除模式：一次删除多个属性（仅整属性 / 同值匹配；与 propName 二选一，优先本字段；豆包工作 2026-12-25）。 */
  propNames?: string[];
  /** 重命名模式：一次把多个属性键改成各自的新名（与 propName/propNewName 二选一，优先本字段；豆包工作 2026-12-25）。 */
  propRenames?: Array<{ from: string; to: string }>;
  /** 重命名模式：一次把多个标签改成各自的新名（与 tag/tagNewName 二选一，优先本字段；豆包工作 2026-12-25）。 */
  tagRenames?: Array<{ from: string; to: string }>;
  /** 已存在时的策略（优先于旧的 skipExisting） */
  existing?: ExistingPolicy;
  /** 兼容旧调用：true=跳过已存在；等价于 existing="skip" / "overwrite" */
  skipExisting?: boolean;
  /**
   * true=按文本写入：值原样作为字符串落地（YAML 会自动加引号保住文本类型）。
   * 勾选后 260925 不会被当成数字、2026-09-25 不会被当成日期。
   */
  forceText?: boolean;
  /** 删除属性遇列表值时的处理（P0 E2）。缺省 "remove-key" = 整键删除（保留旧行为）。 */
  listOp?: ListOp;
  /**
   * remove-element 把列表删空时，是否顺带删掉整个属性键。
   * 缺省 false = 保留空数组 `[]`（**绝不静默删键**，C2 回归护栏）。
   */
  deleteIfEmpty?: boolean;
  /** 值匹配口径（P0 E1）。缺省 "canonical" = 归一（7="7"、日期三写法同值）。 */
  matchMode?: MatchMode;
  /** mode="rename" 时的目标属性名（必填）。 */
  propNewName?: string;
  /** mode="rename" 且 kind="tag" 时的目标标签名（必填）。 */
  tagNewName?: string;
  /** 仅 kind="tag" 且 mode="delete"：true = 只清正文内联 #标签，保留 frontmatter 的 tags。 */
  inlineOnly?: boolean;
  /** 进度回调：每处理完一个文件调用一次（含跳过 / 失败）。 */
  onProgress?: (done: number, total: number) => void;
  /** 中止信号：aborted 后停止处理后续文件（已处理的保留，可撤销）。 */
  signal?: AbortSignal;
}

/** 解析策略：优先用 existing；缺失时由旧的 skipExisting 推导（默认跳过）。 */
function resolvePolicy(req: BulkApplyRequest): ExistingPolicy {
  if (req.existing) return req.existing;
  return req.skipExisting === false ? "overwrite" : "skip";
}

/** 预览用：把属性值格式化成紧凑可读文本（数组 → [a, b]）。 */
function fmtVal(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return `[${v.map(fmtVal).join(", ")}]`;
  if (v === undefined || v === null) return "（空）";
  if (typeof v === "object") {
    try {
      const s = JSON.stringify(v);
      return s.length > 80 ? `${s.slice(0, 77)}…` : s;
    } catch {
      return "[对象]";
    }
  }
  return String(v);
}

/**
 * 追加语义：把新值并入已有值（标量 → 数组，数组 → 去重 push）。
 * 未发生实际变化时**返回原引用**，调用方可用 `merged === existing` 判断是否改动。
 */
function appendValue(existing: unknown, add: string | number | boolean): unknown {
  if (existing === undefined || existing === null || existing === "") return add;
  const list = Array.isArray(existing) ? existing : [existing];
  const norm = (v: unknown) => (v instanceof Date ? String(v.getTime()) : String(v));
  if (list.some((x) => norm(x) === norm(add))) return existing;
  return [...list, add];
}

export interface BulkPreviewRow {
  file: TFile;
  action: "add" | "skip" | "update" | "delete";
  detail: string;
}

export interface BulkPreview {
  rows: BulkPreviewRow[];
  willAffect: number;
  skipped: number;
  /** 删除属性时：整键删除的文件数（P0 E2，供预览分列）。 */
  keyRemovals: number;
  /** 删除属性时：只移除列表元素的文件数（P0 E2，供预览分列）。 */
  elementRemovals: number;
}

/** 单篇文件的撤销快照。 */
export interface BulkUndoSnapshot {
  path: string;
  frontmatter: Record<string, unknown> | null;
  /**
   * 正文原文：仅当本次操作**改了正文**时留档（如删除内联 #tag）。
   * frontmatter 快照还原不了正文，撤销这类操作必须整篇写回。
   */
  content?: string;
}

/** 单次批量操作的可撤销快照 */
export interface BulkUndoRecord {
  id: number;
  label: string;
  at: number;
  snapshots: BulkUndoSnapshot[];
  fileCount: number;
}

let undoSeq = 0;

/** 把 #标签 形式/空格/特殊字符清洗成合法 Obsidian 标签（不含 #） */
export function normalizeTag(raw: string): string {
  return raw
    .replace(/^#+/, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_/-]/u, "");
}

/** 判断一个属性名是否命中「受管属性」名单（设置区可调，默认含私有字段与阅读状态体系）。 */
export function isPrivateField(name: string): boolean {
  return isManagedProperty(name);
}

/**
 * 默认受管字段全集（P0 E6）：私有字段 ∪ 阅读状态体系字段。
 * 运行期名单请用 `getManagedFieldList()` / `isManagedField()`，它们会跟随设置区「属性治理」。
 */
export const MANAGED_FIELDS: readonly string[] = DEFAULT_MANAGED_FIELDS;

/** 当前生效的受管属性列表（设置变更后由 01 模块刷新）。 */
export function getManagedFields(): readonly string[] {
  return getManagedFieldList();
}

/** 当前生效的写入属性列表（设置区「属性治理」→ `written-properties`）。 */
export function getWrittenFields(): readonly string[] {
  return getWrittenFieldList();
}

/** 是否受管字段（名字统一 trim 后比较，跟随设置区名单）。 */
export function isManagedField(name: string): boolean {
  return isManagedProperty(name);
}

/** 是否写入属性（插件写入/维护字段，跟随设置区名单）。 */
export function isWrittenField(name: string): boolean {
  return isWrittenProperty(name);
}

/* ─────────────── 删除模式：正文内联 #tag 清除 ─────────────── */

/** 围栏代码块起始行（``` 或 ~~~，允许前置空白）。 */
const FENCE_RE = /^\s*(?:```|~~~)/;
/** 内联标签体：中英文 / 数字 / 下划线 / 连字符 / 斜杠（层级）。不含空白与标点。 */
const TAG_BODY_RE = /^#([A-Za-z0-9_\-\/\u4e00-\u9fa5]+)/;

/**
 * 标签命中判定（精确 / 含子孙）。tag 与 inline 都允许带或不带前导 #。
 * 例：tag="a/b"，includeDescendants=true 时 "a/b/c" 也算命中。
 */
export function inlineTagMatches(
  tag: string,
  inline: string,
  includeDescendants = false,
): boolean {
  const t = tag.replace(/^#+/, "").toLowerCase();
  const i = inline.replace(/^#+/, "").toLowerCase();
  return includeDescendants ? i === t || i.startsWith(t + "/") : i === t;
}

/** 把 frontmatter 的 tags 形态统一成字符串数组（可能是字符串 / 缺失）。 */
function tagsAsArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string") return [v];
  return [];
}

/**
 * 清除**一行**里的内联标签。护栏 1：跳过 `[[笔记#标题]]`（那里的 # 是标题引用，不是标签）。
 * 只有「行首 / 前一个字符是空白」的 `#` 才被当作标签起点，
 * 因此 `## 标题`、`http://x/#锚点`、`(#tag)` 都不会被误伤。
 */
function stripInlineTagInLine(
  line: string,
  tag: string,
  includeDescendants: boolean,
): { line: string; removed: number } {
  let out = "";
  let removed = 0;
  let i = 0;
  const hadTrailingSpace = /\s$/.test(line);
  while (i < line.length) {
    const ch = line[i];
    // 护栏 1：wikilink 整段放行
    if (ch === "[" && line[i + 1] === "[") {
      const end = line.indexOf("]]", i + 2);
      if (end >= 0) {
        out += line.slice(i, end + 2);
        i = end + 2;
        continue;
      }
    }
    if (ch === "#") {
      const prevOk = i === 0 || /\s/.test(line[i - 1]);
      if (prevOk) {
        const m = TAG_BODY_RE.exec(line.slice(i));
        if (m && inlineTagMatches(tag, m[1], includeDescendants)) {
          removed++;
          i += m[0].length;
          // 护栏 3：空格归并 —— 前后都留了空格时吃掉一个，避免「去  了」这种双空格
          if (out.endsWith(" ") && line[i] === " ") i += 1;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  // 删完留下的行尾空格收掉（原本就有的行尾空白不动，避免改用户格式）
  if (removed > 0 && !hadTrailingSpace) out = out.replace(/[ \t]+$/, "");
  return { line: out, removed };
}

/**
 * 清除正文里的内联 `#tag`。护栏 2：围栏代码块（``` / ~~~）整段跳过。
 *
 * 纯函数、不读盘、不改文件 —— 便于回归测试锁住三条护栏：
 *  ① 不碰 `[[笔记#标题]]`  ② 跳过代码块  ③ 清掉后并掉多余空格
 * @returns 新文本与删除处数（0 = 无改动）
 */
export function stripInlineTag(
  text: string,
  tag: string,
  includeDescendants = false,
): { text: string; removed: number } {
  const lines: string[] = [];
  let inFence = false;
  let removed = 0;
  for (const line of text.split("\n")) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      lines.push(line);
      continue;
    }
    if (inFence) {
      lines.push(line);
      continue;
    }
    const r = stripInlineTagInLine(line, tag, includeDescendants);
    removed += r.removed;
    lines.push(r.line);
  }
  return { text: lines.join("\n"), removed };
}

/** 去掉前导 #（标签比较用）。 */
function bareTag(s: string): string {
  return String(s).replace(/^#+/, "");
}

/**
 * 把**一行**里命中的内联 `#tag` 改名为 `#newTag`（护栏与 stripInlineTagInLine 一致：
 * ① 不碰 `[[笔记#标题]]` ② 只有行首/空白前的 # 才算标签；子孙后缀（`a/b/c` 改 `x/y` → `x/y/c`）保留）。
 */
function renameInlineTagInLine(
  line: string,
  tag: string,
  newTag: string,
  includeDescendants: boolean,
): { line: string; changed: number } {
  let out = "";
  let changed = 0;
  let i = 0;
  const baseLen = bareTag(tag).length;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "[" && line[i + 1] === "[") {
      const end = line.indexOf("]]", i + 2);
      if (end >= 0) {
        out += line.slice(i, end + 2);
        i = end + 2;
        continue;
      }
    }
    if (ch === "#") {
      const prevOk = i === 0 || /\s/.test(line[i - 1]);
      if (prevOk) {
        const m = TAG_BODY_RE.exec(line.slice(i));
        if (m && inlineTagMatches(tag, m[1], includeDescendants)) {
          out += "#" + bareTag(newTag) + bareTag(m[1]).slice(baseLen);
          changed++;
          i += m[0].length;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return { line: out, changed };
}

/**
 * 把正文里的内联 `#tag` 改名为 `#newTag`（围栏代码块整段跳过）。
 * 纯函数、不读盘、不改文件 —— 便于回归测试。
 */
export function renameInlineTag(
  text: string,
  tag: string,
  newTag: string,
  includeDescendants = false,
): { text: string; changed: number } {
  const lines: string[] = [];
  let inFence = false;
  let changed = 0;
  for (const line of text.split("\n")) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      lines.push(line);
      continue;
    }
    if (inFence) {
      lines.push(line);
      continue;
    }
    const r = renameInlineTagInLine(line, tag, newTag, includeDescendants);
    changed += r.changed;
    lines.push(r.line);
  }
  return { text: lines.join("\n"), changed };
}

/** frontmatter tags 里命中则改名（含子孙后缀保留），否则原样。 */
function renameTagValue(t: string, tag: string, newTag: string, includeDescendants: boolean): string {
  if (!inlineTagMatches(tag, t, includeDescendants)) return t;
  return bareTag(newTag) + bareTag(t).slice(bareTag(tag).length);
}

/** 收集某文件夹下所有 markdown 文件（递归） */
export function collectFilesInFolder(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  const walk = (f: TFolder) => {
    for (const child of f.children) {
      if (child instanceof TFile && child.extension === "md") out.push(child);
      else if (child instanceof TFolder) walk(child);
    }
  };
  walk(folder);
  return out;
}

/**
 * 解析属性值为合适的类型：数字/布尔/字符串。
 * forceText=true 时一律按字符串写入 —— 用于「260925 要当编号/日期码而不是数字」
 * 「2026-09-25 要当文本而不是日期类型」这类场景（YAML 会自动加引号保住文本类型）。
 */
function parseValue(raw: string, forceText = false): string | number | boolean {
  if (forceText) return raw;
  const t = raw.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (t !== "" && !isNaN(Number(t))) return Number(t);
  return raw;
}

/**
 * 计算预览：不修改任何文件，返回每篇文件将发生的动作。
 */
export async function previewBulkApply(
  app: App,
  req: BulkApplyRequest
): Promise<BulkPreview> {
  const rows: BulkPreviewRow[] = [];
  let willAffect = 0;
  let skipped = 0;
  let keyRemovals = 0;
  let elementRemovals = 0;

  const mode = req.mode ?? "add";
  const matchMode = req.matchMode ?? "canonical";
  const listOp = req.listOp ?? "remove-key";

  for (const file of req.files) {
    if (req.signal?.aborted) break;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};

    // ── 删除模式：预览分别列出「正文 / frontmatter」各处影响，执行前可看清再确认 ──
    if (mode === "delete") {
      const parts: string[] = [];
      if (req.kind === "tag") {
        const tags = resolveBulkTags(req);
        const desc = !!req.includeDescendants;
        const multi = tags.length > 1;
        let text = "";
        if (tags.length) {
          try {
            text = await app.vault.cachedRead(file);
          } catch {
            text = "";
          }
        }
        const parts: string[] = [];
        for (const tag of tags) {
          const fmHit = req.inlineOnly
            ? 0
            : tagsAsArray(fm.tags).filter((t) => inlineTagMatches(tag, t, desc)).length;
          const bodyHit = text ? stripInlineTag(text, tag, desc).removed : 0;
          const one: string[] = [];
          if (fmHit > 0) one.push(`frontmatter ${fmHit} 处`);
          if (bodyHit > 0) one.push(`正文 ${bodyHit} 处`);
          if (one.length) parts.push(multi ? `#${tag} ${one.join(" ")}` : `删除 ${one.join(" · ")}`);
        }
        if (!parts.length) {
          rows.push({
            file,
            action: "skip",
            detail: multi || !tags.length
              ? `没有 ${tags.map((t) => `#${t}`).join(" ")}`.trim()
              : `没有 #${tags[0]}`,
          });
          skipped++;
        } else {
          rows.push({
            file,
            action: "delete",
            detail: multi ? `删除 ${parts.join("；")}` : parts[0],
          });
          willAffect++;
        }
      } else {
        const names = resolveDeletePropNames(req);
        const mv = req.propMatchValue?.trim();
        const multi = names.length > 1;
        const parts: string[] = [];
        const skips: string[] = [];
        let kRemoved = 0;
        let eRemoved = 0;
        for (const name of names) {
          const has = Object.prototype.hasOwnProperty.call(fm, name);
          const cur = fm[name];
          if (!has) {
            skips.push(multi ? `${name}:没有` : `没有属性 ${name}`);
            continue;
          }
          if (!mv) {
            parts.push(multi ? `${name}: ${fmtVal(cur)}` : `整键删除 ${name}: ${fmtVal(cur)}`);
            kRemoved++;
            continue;
          }
          if (listOp === "remove-element" && Array.isArray(cur)) {
            const kept = cur.filter((el) => !scalarMatches(el, mv, matchMode));
            if (kept.length === cur.length) {
              skips.push(multi ? `${name} 不含「${mv}」` : `${name} 不含值「${mv}」`);
            } else {
              parts.push(
                multi
                  ? `${name}: 移除元素「${mv}」（${cur.length} → ${kept.length}）`
                  : `移除元素「${mv}」（${cur.length} → ${kept.length}）`,
              );
              eRemoved++;
            }
            continue;
          }
          if (valueMatches(cur, mv, matchMode)) {
            parts.push(
              multi
                ? `${name}: 整键删除（值=${mv}）`
                : `整键删除 ${name}: ${fmtVal(cur)}（值=${mv}）`,
            );
            kRemoved++;
          } else {
            skips.push(multi ? `${name} 不匹配「${mv}」` : `${name} 的值不匹配「${mv}」`);
          }
        }
        if (!parts.length) {
          rows.push({ file, action: "skip", detail: skips.join("；") || `没有属性 ${names.join("、")}` });
          skipped++;
        } else {
          rows.push({
            file,
            action: "delete",
            detail: multi ? `删除 ${parts.join("；")}` : parts[0],
          });
          willAffect++;
          keyRemovals += kRemoved;
          elementRemovals += eRemoved;
        }
      }
      continue;
    }

    // ── 重命名模式（P0 E4）：把属性键整体改名，单事务 ──
    if (mode === "rename") {
      if (req.kind === "tag") {
        // 多标签同时重命名（豆包工作 2026-12-25）：每个文件只读一次正文，按对依次改名
        if (req.tagRenames?.length) {
          const pairs = resolveTagRenames(req);
          const desc = !!req.includeDescendants;
          let working = "";
          try {
            working = await app.vault.cachedRead(file);
          } catch {
            working = "";
          }
          const changes: string[] = [];
          for (const p of pairs) {
            if (!p.to || p.to === p.from) continue;
            const fmHit = tagsAsArray(fm.tags).some((t) => inlineTagMatches(p.from, t, desc));
            const res = working ? renameInlineTag(working, p.from, p.to, desc) : { text: working, changed: 0 };
            if (res.changed > 0) working = res.text;
            if (fmHit || res.changed > 0) changes.push(`#${p.from} → #${p.to}`);
          }
          if (!changes.length) {
            rows.push({ file, action: "skip", detail: "没有可重命名的标签" });
            skipped++;
          } else {
            rows.push({ file, action: "update", detail: `重命名 ${changes.join("、")}` });
            willAffect++;
          }
          continue;
        }
        const tag = req.tag!;
        const nname = req.tagNewName?.trim();
        const desc = !!req.includeDescendants;
        const fmHit = tagsAsArray(fm.tags).some((t) => inlineTagMatches(tag, t, desc));
        let bodyHit = 0;
        if (nname && nname !== tag) {
          try {
            bodyHit = renameInlineTag(await app.vault.cachedRead(file), tag, nname, desc).changed;
          } catch {
            bodyHit = 0;
          }
        }
        if (!nname || nname === tag) {
          rows.push({ file, action: "skip", detail: "目标标签名无效" });
          skipped++;
        } else if (!fmHit && bodyHit === 0) {
          rows.push({ file, action: "skip", detail: `没有 #${tag}` });
          skipped++;
        } else {
          rows.push({ file, action: "update", detail: `重命名 #${tag} → #${nname}` });
          willAffect++;
        }
        continue;
      }
      if (req.propRenames?.length) {
        const pairs = resolvePropRenames(req);
        const changes: string[] = [];
        for (const p of pairs) {
          if (!p.to || p.to === p.from) continue;
          if (Object.prototype.hasOwnProperty.call(fm, p.from)) changes.push(`${p.from} → ${p.to}`);
        }
        if (!changes.length) {
          rows.push({ file, action: "skip", detail: "没有可重命名的属性" });
          skipped++;
        } else {
          rows.push({ file, action: "update", detail: `重命名 ${changes.join("、")}` });
          willAffect++;
        }
        continue;
      }
      const name = req.propName!;
      const nname = req.propNewName?.trim();
      const has = Object.prototype.hasOwnProperty.call(fm, name);
      if (!has) {
        rows.push({ file, action: "skip", detail: `没有属性 ${name}` });
        skipped++;
      } else if (!nname || nname === name) {
        rows.push({ file, action: "skip", detail: `目标名无效` });
        skipped++;
      } else {
        rows.push({ file, action: "update", detail: `重命名 ${name} → ${nname}` });
        willAffect++;
      }
      continue;
    }

    // ── 改值模式（2026-10-23 第 2 批）：把属性里「等于旧值」的那个值换成新值，
    //    列表属性的其它元素原样保留（区别于 set：set 是整键覆盖）──
    if (mode === "rename-value") {
      const name = req.propName!;
      const oldV = (req.propMatchValue ?? "").trim();
      const newV = (req.propValue ?? "").trim();
      const has = Object.prototype.hasOwnProperty.call(fm, name);
      const cur = fm[name];
      if (!has) {
        rows.push({ file, action: "skip", detail: `没有属性 ${name}` });
        skipped++;
      } else if (!oldV || !newV || oldV === newV) {
        rows.push({ file, action: "skip", detail: "新旧值无效" });
        skipped++;
      } else if (Array.isArray(cur)) {
        const hit = cur.some((el) => scalarMatches(el, oldV, matchMode));
        if (hit) {
          rows.push({ file, action: "update", detail: `${name}: ${oldV} → ${newV}（列表元素）` });
          willAffect++;
        } else {
          rows.push({ file, action: "skip", detail: `${name} 不含 ${oldV}` });
          skipped++;
        }
      } else if (valueMatches(cur, oldV, matchMode)) {
        rows.push({ file, action: "update", detail: `${name}: ${oldV} → ${newV}` });
        willAffect++;
      } else {
        rows.push({ file, action: "skip", detail: `${name} 不是 ${oldV}` });
        skipped++;
      }
      continue;
    }

    if (req.kind === "tag") {
      const tags = resolveBulkTags(req);
      const cur = tagsAsArray(fm.tags);
      const missing = tags.filter((t) => !cur.includes(t));
      if (!missing.length) {
        rows.push({ file, action: "skip", detail: `已含标签 ${tags.map((t) => `#${t}`).join(" ")}` });
        skipped++;
      } else {
        rows.push({
          file,
          action: "add",
          detail: `将写入标签 ${missing.map((t) => `#${t}`).join(" ")}`,
        });
        willAffect++;
      }
    } else {
      // 多属性 / 多值逐项计算，合并成该文件的一条预览（豆包工作 2026-12-25）
      const groups = resolveBulkPropGroups(req);
      const parts: string[] = [];
      let anyNew = false;
      for (const group of groups) {
        const name = group.name;
        const parsed = group.values.map((v) => parseValue(v, req.forceText));
        const exists = Object.prototype.hasOwnProperty.call(fm, name);
        const policy: ExistingPolicy =
          mode === "set"
            ? "overwrite"
            : name === READING_STATUS_FIELD
              ? resolvePolicy(req) === "skip"
                ? "skip"
                : "overwrite"
              : resolvePolicy(req);
        if (exists && policy === "skip") continue;
        if (exists && policy === "append") {
          let merged = fm[name];
          for (const val of parsed) {
            const next = appendValue(merged, val);
            if (next !== merged) merged = next;
          }
          if (merged === fm[name]) continue;
          parts.push(`${name}: ${fmtVal(fm[name])} → ${fmtVal(merged)}`);
        } else {
          const nextVal = groupAppliedValue(name, parsed);
          if (exists) {
            parts.push(`${name}: ${fmtVal(fm[name])} → ${fmtVal(nextVal)}`);
          } else {
            anyNew = true;
            parts.push(`新增 ${name}: ${fmtVal(nextVal)}`);
          }
        }
      }
      if (!parts.length) {
        const names = groups.map((g) => g.name);
        rows.push({
          file,
          action: "skip",
          detail: names.length > 1 ? `已存在 ${names.join("、")}，跳过` : `已存在 ${names[0] ?? ""}，跳过`,
        });
        skipped++;
      } else {
        rows.push({ file, action: anyNew ? "add" : "update", detail: parts.join("；") });
        willAffect++;
      }
    }
  }
  return { rows, willAffect, skipped, keyRemovals, elementRemovals };
}

/**
 * 实际执行批量操作，并返回可撤销快照。
 * 执行前再次用 skipExisting 规则过滤，避免覆盖用户已有数据。
 */
export async function applyBulk(
  app: App,
  req: BulkApplyRequest
): Promise<{ record: BulkUndoRecord; applied: number }> {
  const snapshots: BulkUndoSnapshot[] = [];
  let applied = 0;
  const mode = req.mode ?? "add";
  const matchMode = req.matchMode ?? "canonical";
  const listOp = req.listOp ?? "remove-key";
  const total = req.files.length;
  let processed = 0;
  /** 每处理完一个文件（含跳过 / 失败）回报一次进度；回调异常不影响写入。 */
  const tick = () => {
    processed++;
    try {
      req.onProgress?.(processed, total);
    } catch (e) {
      /* ignore */
      swallow('commands/bulk-props:silent', e)
    }
  };

  for (const file of req.files) {
    if (req.signal?.aborted) break;
    // VC-17（2026-11-12）：进度回调只改 DOM，若整批都在同一微任务队列里跑完，
    // 浏览器没机会绘制 → 用户看到的是「一直卡顿」而不是进度递增（移动端尤其明显）。
    if (processed > 0 && processed % 16 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (req.signal?.aborted) break;
    }
    const cache = app.metadataCache.getFileCache(file);
    const before = (cache?.frontmatter as Record<string, unknown>) ?? null;

    // ── 删除模式 ──
    if (mode === "delete") {
      const snap: BulkUndoSnapshot = { path: file.path, frontmatter: before ? { ...before } : null };
      let changed = false;
      if (req.kind === "tag") {
        const tags = resolveBulkTags(req);
        const desc = !!req.includeDescendants;
        // ① 正文：整篇原文留档后才能撤销（frontmatter 快照救不回正文）；多标签顺序剥离后只写一次
        let text = "";
        try {
          text = await app.vault.cachedRead(file);
        } catch {
          text = "";
        }
        let working = text;
        let bodyRemoved = 0;
        if (text && tags.length) {
          for (const tag of tags) {
            const stripped = stripInlineTag(working, tag, desc);
            if (stripped.removed > 0) {
              bodyRemoved += stripped.removed;
              working = stripped.text;
            }
          }
          if (bodyRemoved > 0) {
            snap.content = text;
            await app.vault.modify(file, working);
            changed = true;
          }
        }
        // ② frontmatter 的 tags 数组（inlineOnly = 只清正文，保留 frontmatter）
        if (
          !req.inlineOnly &&
          tags.length &&
          tagsAsArray(before?.tags).some((t) => tags.some((tag) => inlineTagMatches(tag, t, desc)))
        ) {
          await app.fileManager.processFrontMatter(file, (fm) => {
            const kept = tagsAsArray(fm.tags).filter((t) => !tags.some((tag) => inlineTagMatches(tag, t, desc)));
            if (kept.length) fm.tags = kept;
            else delete fm.tags;
          });
          changed = true;
        }
      } else {
        const names = resolveDeletePropNames(req);
        const mv = req.propMatchValue?.trim();
        let willApply = false;
        for (const name of names) {
          if (!Object.prototype.hasOwnProperty.call(before ?? {}, name)) continue;
          const cur = (before ?? {})[name];
          if (!mv) {
            willApply = true;
            break;
          }
          if (listOp === "remove-element" && Array.isArray(cur)) {
            if (cur.some((el) => scalarMatches(el, mv, matchMode))) {
              willApply = true;
              break;
            }
          } else if (valueMatches(cur, mv, matchMode)) {
            willApply = true;
            break;
          }
        }
        if (willApply) {
          await app.fileManager.processFrontMatter(file, (fm) => {
            const f = fm as Record<string, unknown>;
            for (const name of names) {
              if (!Object.prototype.hasOwnProperty.call(f, name)) continue;
              const cur = f[name];
              if (!mv) {
                delete f[name];
              } else if (listOp === "remove-element" && Array.isArray(cur)) {
                // 只移除匹配的元素（P0 E2）；删空后默认保留空数组，绝不静默删键
                const kept = cur.filter((el) => !scalarMatches(el, mv, matchMode));
                if (kept.length !== cur.length) {
                  if (kept.length || !req.deleteIfEmpty) f[name] = kept;
                  else delete f[name];
                }
              } else if (valueMatches(cur, mv, matchMode)) {
                // 归一化/逐元素匹配（P0 E1，修 C2 的 `String(list)` 误判）
                delete f[name];
              }
            }
          });
          changed = true;
        }
      }
      if (changed) {
        snapshots.push(snap);
        applied++;
      }
      tick();
      continue;
    }

    // ── 重命名模式（P0 E4）：单事务 `fm[新]=fm[旧]; delete fm[旧]`，天然原子 ──
    if (mode === "rename") {
      if (req.kind === "tag") {
        // 多标签同时重命名（豆包工作 2026-12-25）：正文只读写一次、属性区只写一次
        if (req.tagRenames?.length) {
          const pairs = resolveTagRenames(req).filter((p) => p.to && p.to !== p.from);
          const desc = !!req.includeDescendants;
          if (pairs.length) {
            const snap: BulkUndoSnapshot = { path: file.path, frontmatter: before ? { ...before } : null };
            let changed = false;
            let text = "";
            try {
              text = await app.vault.cachedRead(file);
            } catch {
              text = "";
            }
            if (text) {
              let working = text;
              let any = false;
              for (const p of pairs) {
                const res = renameInlineTag(working, p.from, p.to, desc);
                if (res.changed > 0) {
                  working = res.text;
                  any = true;
                }
              }
              if (any) {
                snap.content = text;
                await app.vault.modify(file, working);
                changed = true;
              }
            }
            const origTags = tagsAsArray(before?.tags);
            if (origTags.some((t) => pairs.some((p) => inlineTagMatches(p.from, t, desc)))) {
              await app.fileManager.processFrontMatter(file, (fm) => {
                let arr = tagsAsArray(fm.tags);
                for (const p of pairs) arr = arr.map((t) => renameTagValue(t, p.from, p.to, desc));
                fm.tags = arr;
              });
              changed = true;
            }
            if (changed) {
              snapshots.push(snap);
              applied++;
            }
          }
          tick();
          continue;
        }
        const tag = req.tag!;
        const nname = req.tagNewName?.trim();
        const desc = !!req.includeDescendants;
        if (nname && nname !== tag) {
          const snap: BulkUndoSnapshot = { path: file.path, frontmatter: before ? { ...before } : null };
          let changed = false;
          // ① 正文内联（整篇原文留档才能撤销）
          let text = "";
          try {
            text = await app.vault.cachedRead(file);
          } catch {
            text = "";
          }
          if (text) {
            const renamed = renameInlineTag(text, tag, nname, desc);
            if (renamed.changed > 0) {
              snap.content = text;
              await app.vault.modify(file, renamed.text);
              changed = true;
            }
          }
          // ② frontmatter tags
          if (tagsAsArray(before?.tags).some((t) => inlineTagMatches(tag, t, desc))) {
            await app.fileManager.processFrontMatter(file, (fm) => {
              fm.tags = tagsAsArray(fm.tags).map((t) => renameTagValue(t, tag, nname, desc));
            });
            changed = true;
          }
          if (changed) {
            snapshots.push(snap);
            applied++;
          }
        }
        tick();
        continue;
      }
      const name = req.propName!;
      const nname = req.propNewName?.trim();
      // 多属性同时重命名（豆包工作 2026-12-25）：先按原值取出，再统一删旧键、写新键
      if (req.propRenames?.length) {
        const pairs = resolvePropRenames(req).filter((p) => p.to && p.to !== p.from);
        const hits = pairs.filter((p) => Object.prototype.hasOwnProperty.call(before ?? {}, p.from));
        if (hits.length) {
          snapshots.push({ path: file.path, frontmatter: before ? { ...before } : null });
          await app.fileManager.processFrontMatter(file, (fm) => {
            const f = fm as Record<string, unknown>;
            const updates: Array<{ to: string; value: unknown }> = [];
            for (const p of pairs) {
              if (!Object.prototype.hasOwnProperty.call(f, p.from)) continue;
              updates.push({ to: p.to, value: f[p.from] });
            }
            for (const p of pairs) delete f[p.from];
            for (const u of updates) f[u.to] = u.value;
          });
          applied++;
        }
        tick();
        continue;
      }
      const has = Object.prototype.hasOwnProperty.call(before ?? {}, name);
      if (has && nname && nname !== name) {
        snapshots.push({ path: file.path, frontmatter: before ? { ...before } : null });
        await app.fileManager.processFrontMatter(file, (fm) => {
          const f = fm as Record<string, unknown>;
          if (Object.prototype.hasOwnProperty.call(f, name)) {
            f[nname] = f[name];
            delete f[name];
          }
        });
        applied++;
      }
      tick();
      continue;
    }

    // ── 改值模式：只替换匹配的那一个值；列表属性按元素替换，标量属性整值替换 ──
    if (mode === "rename-value") {
      const name = req.propName!;
      const oldV = (req.propMatchValue ?? "").trim();
      const newV = (req.propValue ?? "").trim();
      const has = Object.prototype.hasOwnProperty.call(before ?? {}, name);
      const cur = (before ?? {})[name];
      const hit = has
        ? Array.isArray(cur)
          ? cur.some((el) => scalarMatches(el, oldV, matchMode))
          : valueMatches(cur, oldV, matchMode)
        : false;
      if (hit && oldV && newV && oldV !== newV) {
        snapshots.push({ path: file.path, frontmatter: before ? { ...before } : null });
        await app.fileManager.processFrontMatter(file, (fm) => {
          const f = fm as Record<string, unknown>;
          const next = parseValue(newV, req.forceText);
          if (Array.isArray(f[name])) {
            f[name] = (f[name] as unknown[]).map((el) =>
              scalarMatches(el, oldV, matchMode) ? next : el,
            );
          } else {
            f[name] = next;
          }
        });
        applied++;
      }
      tick();
      continue;
    }

    // 收集将被实际改写的文件（用于快照），仅记录会变化的；支持一次添加多项 / 同属性多值（豆包工作 2026-12-25）
    const draftTags = req.kind === "tag" ? resolveBulkTags(req) : [];
    const draftGroups = req.kind === "property" ? resolveBulkPropGroups(req) : [];
    const policyOf = (name: string): ExistingPolicy =>
      mode === "set"
        ? "overwrite"
        : name === READING_STATUS_FIELD
          ? resolvePolicy(req) === "skip"
            ? "skip"
            : "overwrite"
          : resolvePolicy(req);

    let willChange = false;
    if (req.kind === "tag") {
      const cur = tagsAsArray(before?.tags);
      willChange = draftTags.some((t) => !cur.includes(t));
    } else {
      for (const group of draftGroups) {
        const name = group.name;
        const parsed = group.values.map((v) => parseValue(v, req.forceText));
        const has = Object.prototype.hasOwnProperty.call(before ?? {}, name);
        const policy = policyOf(name);
        if (policy === "skip") {
          if (!has) willChange = true;
        } else if (policy === "append" && has) {
          let merged = (before ?? {})[name];
          for (const val of parsed) {
            const next = appendValue(merged, val);
            if (next !== merged) merged = next;
          }
          if (merged !== (before ?? {})[name]) willChange = true;
        } else {
          willChange = true;
        }
        if (willChange) break;
      }
    }
    if (!willChange) {
      tick();
      continue;
    }

    snapshots.push({ path: file.path, frontmatter: before ? { ...before } : null });

    await app.fileManager.processFrontMatter(file, (fm) => {
      if (req.kind === "tag") {
        const tags = Array.isArray(fm.tags)
          ? [...(fm.tags as string[])]
          : typeof fm.tags === "string"
          ? [fm.tags]
          : [];
        for (const t of draftTags) if (!tags.some((x) => x === t)) tags.push(t);
        if (draftTags.length) fm.tags = tags;
      } else {
        for (const group of draftGroups) {
          const name = group.name;
          const f = fm as Record<string, unknown>;
          const has = Object.prototype.hasOwnProperty.call(f, name);
          const policy = policyOf(name);
          const parsed = group.values.map((v) => parseValue(v, req.forceText));
          if (has && policy === "skip") {
            // 跳过
          } else if (has && policy === "append") {
            // 追加：逐个并入已有值（标量→数组，数组→去重 push）；已含则不写
            let merged = f[name];
            for (const val of parsed) {
              const next = appendValue(merged, val);
              if (next !== merged) merged = next;
            }
            if (merged !== f[name]) f[name] = merged;
          } else if (name === READING_STATUS_FIELD) {
            // 「阅读状态」走统一入口：自动维护 开始日期/添加时间/已读日期/默认计划/进度，
            // 否则只写状态字段会让读书日历因缺日期而看不到这些笔记。
            const v = String(parsed[0] ?? "");
            if (v === "在读" || v === "已读" || v === "未读") {
              applyReadingStatusFields(f, v as ReadingStatus);
            } else {
              f[name] = groupAppliedValue(name, parsed);
            }
          } else {
            f[name] = groupAppliedValue(name, parsed);
          }
        }
      }
    });
    applied++;
    tick();
  }

  const label =
    mode === "delete"
      ? req.kind === "tag"
        ? (() => {
            const ts = resolveBulkTags(req);
            return `批量删除标签 ${ts.map((t) => `#${t}`).join("、")}（${applied} 篇）`;
          })()
        : (() => {
            const ns = resolveDeletePropNames(req);
            const nameText = ns.join("、");
            return req.propMatchValue
              ? `批量删除值 ${nameText} = ${req.propMatchValue}（${applied} 篇）`
              : `批量删除属性 ${nameText}（${applied} 篇）`;
          })()
      : mode === "rename"
        ? req.kind === "tag"
          ? (() => {
              const ps = resolveTagRenames(req).filter((p) => p.to);
              return `批量重命名标签 ${ps.map((p) => `#${p.from} → #${p.to}`).join("、")}（${applied} 篇）`;
            })()
          : (() => {
              const ps = resolvePropRenames(req).filter((p) => p.to);
              return `批量重命名属性 ${ps.map((p) => `${p.from} → ${p.to}`).join("、")}（${applied} 篇）`;
            })()
        : mode === "rename-value"
          ? `批量改值 ${req.propName}: ${req.propMatchValue} → ${req.propValue}（${applied} 篇）`
          : mode === "set"
          ? `批量改值 ${req.propName} = ${req.propValue}（${applied} 篇）`
          : req.kind === "tag"
            ? (() => {
                const ts = resolveBulkTags(req);
                return ts.length > 1
                  ? `批量添加标签 ${ts.map((t) => `#${t}`).join("、")}（${applied} 篇）`
                  : `批量添加标签 #${ts[0] ?? ""}（${applied} 篇）`;
              })()
            : (() => {
                const groups = resolveBulkPropGroups(req);
                const text = groups
                  .map((g) => `${g.name}=${g.values.length > 1 ? `[${g.values.join("，")}]` : (g.values[0] ?? "")}`)
                  .join("、");
                return resolvePolicy(req) === "append"
                  ? `批量追加 ${text}（${applied} 篇）`
                  : `批量设置 ${text}（${applied} 篇）`;
              })();

  const record: BulkUndoRecord = {
    id: ++undoSeq,
    label,
    at: Date.now(),
    snapshots,
    fileCount: applied,
  };
  return { record, applied };
}

/**
 * 撤销某次批量操作：把每篇文件还原到快照时的 frontmatter。
 * 由于期间用户可能又改过这些文件，这里采用"合并还原"策略：
 *  仅还原本次操作涉及的字段（属性名 / 标签），不动其它字段。
 */
export async function undoBulk(
  app: App,
  record: BulkUndoRecord,
  req: BulkApplyRequest
): Promise<number> {
  let restored = 0;
  for (const snap of record.snapshots) {
    const file = app.vault.getAbstractFileByPath(snap.path);
    if (!(file instanceof TFile)) continue;

    // 撤销「删除」：改过正文的整篇写回原文（正文 + frontmatter 一次还原，一字不差）；
    // 只动过 frontmatter 的走下面的字段级还原（把删掉的加回来）。
    if ((req.mode ?? "add") === "delete") {
      if (typeof snap.content === "string") {
        await app.vault.modify(file, snap.content);
        restored++;
        continue;
      }
      if (req.kind === "tag") {
        const tags = resolveBulkTags(req);
        await app.fileManager.processFrontMatter(file, (fm) => {
          const cur = tagsAsArray(fm.tags);
          let changed = false;
          for (const tag of tags) {
            if (!cur.some((t) => t === tag)) {
              cur.push(tag);
              changed = true;
            }
          }
          if (changed) fm.tags = cur;
        });
        restored++;
        continue;
      }
      // 属性删除 → 把原值写回去（支持多属性）
      const names = resolveDeletePropNames(req);
      await app.fileManager.processFrontMatter(file, (fm) => {
        const f = fm as Record<string, unknown>;
        for (const name of names) {
          const hadBefore = snap.frontmatter
            ? Object.prototype.hasOwnProperty.call(snap.frontmatter, name)
            : false;
          if (hadBefore) f[name] = (snap.frontmatter as Record<string, unknown>)[name];
        }
      });
      restored++;
      continue;
    }

    // 撤销「改值」：按快照把这个字段整体还原（列表元素的增删改都能回来）
    if ((req.mode ?? "add") === "rename-value") {
      const name = req.propName!;
      await app.fileManager.processFrontMatter(file, (fm) => {
        const f = fm as Record<string, unknown>;
        const snapFm = (snap.frontmatter ?? {}) as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(snapFm, name)) f[name] = snapFm[name];
        else delete f[name];
      });
      restored++;
      continue;
    }

    // 撤销「重命名」：还原旧键 + 删掉新键（否则会留下改名的残影）
    if ((req.mode ?? "add") === "rename") {
      if (req.kind === "tag") {
        const desc = !!req.includeDescendants;
        // 动过正文 → 整篇写回原文（一次还原正文 + frontmatter）
        if (typeof snap.content === "string") {
          await app.vault.modify(file, snap.content);
          restored++;
          continue;
        }
        const pairs = resolveTagRenames(req).filter((p) => p.to && p.to !== p.from);
        if (pairs.length) {
          await app.fileManager.processFrontMatter(file, (fm) => {
            let arr = tagsAsArray(fm.tags);
            for (const p of [...pairs].reverse()) {
              arr = arr.map((t) => renameTagValue(t, p.to, p.from, desc));
            }
            fm.tags = arr;
          });
        }
        restored++;
        continue;
      }
      const pairs = resolvePropRenames(req).filter((p) => p.to && p.to !== p.from);
      await app.fileManager.processFrontMatter(file, (fm) => {
        const f = fm as Record<string, unknown>;
        const snapFm = (snap.frontmatter ?? {}) as Record<string, unknown>;
        for (const p of pairs) delete f[p.to];
        for (const p of pairs) {
          if (Object.prototype.hasOwnProperty.call(snapFm, p.from)) f[p.from] = snapFm[p.from];
          else delete f[p.from];
        }
      });
      restored++;
      continue;
    }

    await app.fileManager.processFrontMatter(file, (fm) => {
      if (req.kind === "tag") {
        const remove = resolveBulkTags(req);
        if (remove.length) {
          const tags: string[] = Array.isArray(fm.tags)
            ? (fm.tags as string[])
            : typeof fm.tags === "string"
            ? [fm.tags]
            : [];
          const next = tags.filter((t) => !remove.includes(normalizeTag(t)));
          if (next.length !== tags.length) fm.tags = next.length ? next : undefined;
        }
      } else {
        const names = Array.from(new Set(resolveBulkPropGroups(req).map((g) => g.name)));
        if (!names.length && req.propName) names.push(req.propName);
        const snapFm = (snap.frontmatter ?? {}) as Record<string, unknown>;
        for (const name of names) {
          if (name === READING_STATUS_FIELD) {
            // 改阅读状态时一并维护了日期字段 → 撤销时一并还原，避免残留孤儿日期
            for (const f of READING_MANAGED_FIELDS) {
              if (Object.prototype.hasOwnProperty.call(snapFm, f)) {
                (fm as Record<string, unknown>)[f] = snapFm[f];
              } else {
                delete (fm as Record<string, unknown>)[f];
              }
            }
            continue;
          }
          const hadBefore = Object.prototype.hasOwnProperty.call(snapFm, name);
          if (hadBefore) {
            (fm as Record<string, unknown>)[name] = snapFm[name];
          } else {
            delete (fm as Record<string, unknown>)[name];
          }
        }
      }
    });
    restored++;
  }
  return restored;
}
