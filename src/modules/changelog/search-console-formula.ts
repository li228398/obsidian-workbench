// 检索台公式核心（纯函数，无 obsidian 依赖，可单测）
//
// 一条公式 = 若干文件级条件（标签 / 属性 / 路径 / 标题）+ 分组方式。
// 与高级搜索的分工：这里只做「筛查文件 → 分组列出」的轻量公式，不做正文表达式/打分反馈；
// 关键词正文检索仍由 search-console-core 负责，两者可叠加（关键词 AND 公式）。

export type FormulaField = "tag" | "prop" | "path" | "title" | "words" | "mtime";
export type FormulaOp = "contains" | "not-contains" | "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "exists";
export type FormulaGroup = "none" | "folder" | "tag" | "prop";
/** 多条件组合方式：all=全部满足（且，默认）；any=任一满足（或）。 */
export type FormulaMatch = "all" | "any";

export interface FormulaCondition {
  field: FormulaField;
  op: FormulaOp;
  value: string;
  /** field=prop 时的属性名（frontmatter 键）。 */
  propKey?: string;
}

export interface SearchFormula {
  conditions: FormulaCondition[];
  groupBy: FormulaGroup;
  /** 多条件组合方式；省略等同 all（全部满足）。 */
  match?: FormulaMatch;
  /** groupBy=prop 时的分组属性名。 */
  groupProp?: string;
}

export interface FormulaDoc {
  path: string;
  basename: string;
  tags: string[];
  props: Record<string, unknown>;
  mtime: number;
  /** 字数值（来自 frontmatter.words / word_count，没有则 undefined）。 */
  words?: number;
}

export const FIELD_LABEL: Readonly<Record<FormulaField, string>> = {
  tag: "标签",
  prop: "属性",
  path: "路径",
  title: "文件名",
  words: "字数",
  mtime: "修改时间",
};

export const OP_LABEL: Readonly<Record<FormulaOp, string>> = {
  contains: "包含",
  "not-contains": "不含",
  eq: "等于",
  neq: "不等于",
  gt: "大于",
  gte: "大于等于",
  lt: "小于",
  lte: "小于等于",
  exists: "存在",
};

export const GROUP_LABEL: Readonly<Record<FormulaGroup, string>> = {
  none: "不分组",
  folder: "按文件夹",
  tag: "按标签",
  prop: "按属性",
};

/** 判断 tag 是否命中（忽略 # 前缀，支持嵌套标签：#foo 命中 #foo/bar）。 */
export function tagMatches(docTags: string[], wanted: string): boolean {
  const want = wanted.replace(/^#/, "").trim().toLowerCase();
  if (!want) return false;
  return docTags.some((raw) => {
    const tag = raw.replace(/^#/, "").toLowerCase();
    return tag === want || tag.startsWith(`${want}/`);
  });
}

function propLookup(props: Record<string, unknown>, key: string): unknown {
  if (!key) return undefined;
  const lower = key.toLowerCase();
  for (const k of Object.keys(props)) {
    if (k.toLowerCase() === lower) return props[k];
  }
  return undefined;
}

function hasValue(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function numeric(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** 单个属性值是否满足某个比较；数组属性按「任一元素满足」处理。 */
function compareValue(actual: unknown, cond: FormulaCondition): boolean {
  const want = cond.value.trim();
  if (cond.op === "exists") return hasValue(actual);
  if (!hasValue(actual)) return false;
  const values = Array.isArray(actual) ? actual : [actual];
  switch (cond.op) {
    case "contains":
      return values.some((v) => String(v).toLowerCase().includes(want.toLowerCase()));
    case "not-contains":
      return values.every((v) => !String(v).toLowerCase().includes(want.toLowerCase()));
    case "eq": {
      const wn = numeric(want);
      return values.some((v) => {
        const n = numeric(v);
        return n !== null && wn !== null ? n === wn : String(v).trim().toLowerCase() === want.toLowerCase();
      });
    }
    case "neq": {
      const wn = numeric(want);
      return values.every((v) => {
        const n = numeric(v);
        return n !== null && wn !== null ? n !== wn : String(v).trim().toLowerCase() !== want.toLowerCase();
      });
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const wn = numeric(want);
      if (wn === null) return false;
      return values.some((v) => {
        const n = numeric(v);
        if (n === null) return false;
        if (cond.op === "gt") return n > wn;
        if (cond.op === "gte") return n >= wn;
        if (cond.op === "lt") return n < wn;
        return n <= wn;
      });
    }
    default:
      return false;
  }
}

/**
 * 日期值转本地零点毫秒；空或非法返回 null。
 * 支持两种写法：① 绝对日期 `YYYY-MM-DD` / 可解析日期串；② 相对天数 `7d`（最近 N×24 小时，便于做「最近一周」这类动态视图）。
 */
function dateValue(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const rel = /^(\d+)d$/i.exec(s);
  if (rel) return Date.now() - Number(rel[1]) * 86_400_000;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function dayKeyOfMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function compareDate(ms: number, cond: FormulaCondition): boolean {
  const target = dateValue(cond.value);
  if (target === null) return false;
  if (cond.op === "eq") return dayKeyOfMs(ms) === dayKeyOfMs(target);
  if (cond.op === "neq") return dayKeyOfMs(ms) !== dayKeyOfMs(target);
  if (cond.op === "gt") return ms > target;
  if (cond.op === "gte") return ms >= target;
  if (cond.op === "lt") return ms < target;
  if (cond.op === "lte") return ms <= target;
  return false;
}

export function evaluateCondition(doc: FormulaDoc, cond: FormulaCondition): boolean {
  const want = cond.value.trim();
  if (cond.field === "words") {
    const words = typeof doc.words === "number" && Number.isFinite(doc.words) ? doc.words : null;
    if (cond.op === "exists") return words !== null;
    if (words === null) return false;
    return compareValue(words, cond);
  }
  if (cond.field === "mtime") {
    if (!doc.mtime) return cond.op === "neq";
    if (cond.op === "exists") return true;
    return compareDate(doc.mtime, cond);
  }
  if (cond.field === "tag") {
    if (cond.op === "exists") return doc.tags.length > 0;
    if (!want) return false;
    if (cond.op === "contains" || cond.op === "eq") return tagMatches(doc.tags, want);
    if (cond.op === "not-contains" || cond.op === "neq") return !tagMatches(doc.tags, want);
    return false;
  }
  if (cond.field === "path") {
    if (cond.op === "exists") return doc.path.length > 0;
    return compareValue(doc.path, cond);
  }
  if (cond.field === "title") {
    if (cond.op === "exists") return doc.basename.length > 0;
    return compareValue(doc.basename, cond);
  }
  // prop
  const key = (cond.propKey ?? "").trim();
  if (!key) return cond.op === "not-contains" || cond.op === "neq";
  return compareValue(propLookup(doc.props, key), cond);
}

/** 整条公式：按 match 组合条件（默认 AND=全部满足；any=任一满足）；空条件 = 匹配全部文件。 */
export function evaluateFormula(doc: FormulaDoc, formula: SearchFormula): boolean {
  if (formula.conditions.length === 0) return true;
  if (formula.match === "any") return formula.conditions.some((cond) => evaluateCondition(doc, cond));
  return formula.conditions.every((cond) => evaluateCondition(doc, cond));
}

export function describeCondition(cond: FormulaCondition): string {
  const field = FIELD_LABEL[cond.field];
  if (cond.op === "exists") {
    return cond.field === "prop" ? `属性 ${cond.propKey || "?"} 存在` : `${field} 存在`;
  }
  const value = cond.value.trim() || "…";
  if (cond.field === "prop") return `属性「${cond.propKey || "?"}」${OP_LABEL[cond.op]} ${value}`;
  return `${field}${OP_LABEL[cond.op]} ${value}`;
}

/** 一句人话摘要：条件 + 组合方式 + 分组。 */
export function describeFormula(formula: SearchFormula): string {
  const parts = formula.conditions.map((c) => describeCondition(c));
  const joiner = formula.match === "any" ? " 或 " : " 且 ";
  const where = parts.length ? parts.join(joiner) : "全部文件";
  const group =
    formula.groupBy === "none"
      ? "不分组"
      : formula.groupBy === "prop"
        ? `按属性「${formula.groupProp || "?"}」分组`
        : `${GROUP_LABEL[formula.groupBy]}分组`;
  return `${where} · ${group}`;
}

/** 分组键：文件夹路径 / 命中标签 / 属性取值。 */
export function groupKeyOf(doc: FormulaDoc, formula: SearchFormula): string {
  if (formula.groupBy === "none") return "";
  if (formula.groupBy === "folder") {
    const idx = doc.path.lastIndexOf("/");
    return idx > 0 ? doc.path.slice(0, idx) : "根目录";
  }
  if (formula.groupBy === "tag") {
    const wanted = formula.conditions.find((c) => c.field === "tag" && c.op === "contains")?.value.replace(/^#/, "");
    if (wanted) {
      const hit = doc.tags.find((t) => tagMatches([t], wanted));
      return hit ? hit.replace(/^#/, "") : "无标签";
    }
    const first = doc.tags[0];
    return first ? first.replace(/^#/, "") : "无标签";
  }
  const val = propLookup(doc.props, formula.groupProp ?? "");
  if (!hasValue(val)) return `（未设置 ${formula.groupProp || "属性"}）`;
  return Array.isArray(val) ? val.map((v) => String(v)).join("、") : String(val);
}

export function cloneFormula(formula: SearchFormula): SearchFormula {
  return {
    conditions: formula.conditions.map((c) => ({ ...c })),
    groupBy: formula.groupBy,
    ...(formula.match === "any" ? { match: "any" as const } : {}),
    ...(formula.groupProp ? { groupProp: formula.groupProp } : {}),
  };
}

/** 内置公式模板：一键套用，可改后再另存。 */
export const FORMULA_TEMPLATES: readonly { key: string; name: string; icon: string; desc: string; formula: SearchFormula }[] = [
  {
    key: "tidy-later",
    name: "稍后整理",
    icon: "inbox",
    desc: "带 #稍后整理 标签的文件，按文件夹分组",
    formula: {
      conditions: [{ field: "tag", op: "contains", value: "稍后整理" }],
      groupBy: "folder",
    },
  },
  {
    key: "by-folder",
    name: "按文件夹查看",
    icon: "folder-tree",
    desc: "列出全部文件并按所在文件夹分组",
    formula: { conditions: [], groupBy: "folder" },
  },
  {
    key: "by-tag",
    name: "按标签查看",
    icon: "tags",
    desc: "列出带标签的文件并按首个标签分组",
    formula: {
      conditions: [{ field: "tag", op: "exists", value: "" }],
      groupBy: "tag",
    },
  },
  {
    key: "recent-week",
    name: "最近 7 天改过",
    icon: "calendar-clock",
    desc: "修改时间在最近 7 天内的文件，按文件夹分组（7d 为动态相对时间）",
    formula: {
      conditions: [{ field: "mtime", op: "gte", value: "7d" }],
      groupBy: "folder",
    },
  },
  {
    key: "long-notes",
    name: "长文（≥3000 字）",
    icon: "file-text",
    desc: "按字数属性筛出 3000 字以上的文件",
    formula: {
      conditions: [{ field: "words", op: "gte", value: "3000" }],
      groupBy: "none",
    },
  },
];

export function isValidFormula(raw: unknown): raw is SearchFormula {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Partial<SearchFormula>;
  if (!Array.isArray(obj.conditions)) return false;
  if (obj.groupBy !== "none" && obj.groupBy !== "folder" && obj.groupBy !== "tag" && obj.groupBy !== "prop") return false;
  if (obj.match !== undefined && obj.match !== "all" && obj.match !== "any") return false;
  return obj.conditions.every((c) => {
    if (!c || typeof c !== "object") return false;
    const cond = c as Partial<FormulaCondition>;
    return (
      (cond.field === "tag" || cond.field === "prop" || cond.field === "path" || cond.field === "title" || cond.field === "words" || cond.field === "mtime") &&
      typeof cond.op === "string" &&
      typeof cond.value === "string"
    );
  });
}

export function normalizeFormula(raw: unknown): SearchFormula | null {
  if (!isValidFormula(raw)) return null;
  const conditions = raw.conditions.map((c) => ({
    field: c.field,
    op: c.op,
    value: typeof c.value === "string" ? c.value : "",
    ...(c.field === "prop" ? { propKey: typeof c.propKey === "string" ? c.propKey : "" } : {}),
  }));
  return {
    conditions,
    groupBy: raw.groupBy,
    ...(raw.match === "any" ? { match: "any" as const } : {}),
    ...(raw.groupBy === "prop" && typeof raw.groupProp === "string" ? { groupProp: raw.groupProp } : {}),
  };
}