// 豆包工作（插件源码不加标记）：计划引用 / 引用闭环的唯一判定入口。
// 以前「计划引用」在文档标签与动态数据 planToCite 之间各判各的：
//   - 卡片/灯塔/闪念只认 block.planToCite；
//   - 大河田野部分面板用 planToCite || tags.includes('计划引用')；
//   - 用户手写 `#计划引用` 时元数据只增不减，手删标签也不会取消。
// 本模块把「是否计划引用」「引用目标语法」「引用后分流档位」收成纯函数，
// 供 host 反向同步与视图消费共用，避免口径漂移。

export const PLAN_CITE_TAG = "计划引用";

/** 把标签归一化：去 #、去首尾空白；中文标签原样比较。 */
export function normalizeTagName(raw: string): string {
  return String(raw ?? "").replace(/^#+/, "").trim();
}

/** tags 数组里是否带「计划引用」（兼容带 # / 大小写差异）。 */
export function hasPlanTag(tags?: readonly string[] | null): boolean {
  if (!Array.isArray(tags)) return false;
  return tags.some((t) => normalizeTagName(t) === PLAN_CITE_TAG);
}

const PLAN_TAG_INLINE = /(^|[^#\w\u4e00-\u9fa5])#计划引用(?=$|[^#\w\u4e00-\u9fa5])/m;

/**
 * 正文里是否手写了独立的 `#计划引用` 标签。
 * 直接读正文的意义：Obsidian metadataCache 是异步索引，刚改完文件那一刻 tags 往往还没刷新；
 * 正文已经能说明用户意图，不能等缓存追上（否则手写标签会漏捕一拍）。
 */
export function hasPlanTagInContent(content?: string | null): boolean {
  if (!content) return false;
  return PLAN_TAG_INLINE.test(content);
}

export interface CitationPlanLike {
  planToCite?: boolean;
  tags?: string[];
  content?: string;
}

/**
 * 判定一个块是否处于「计划引用」。
 * 并集判定：动态标记已同步时与标签一致；未及同步的瞬间（刚存盘 / 刚输入）也不丢。
 */
export function isCitationPlanned(block?: CitationPlanLike | null): boolean {
  if (!block) return false;
  return block.planToCite === true || hasPlanTag(block.tags) || hasPlanTagInContent(block.content);
}

/** 文档正文里的「计划引用」意图（用于反向同步到 planToCite）。 */
export function planTagInBlock(block?: CitationPlanLike | null): boolean {
  if (!block) return false;
  return hasPlanTag(block.tags) || hasPlanTagInContent(block.content);
}

// ---- 引用目标语法（隐藏注释优先）----
// 推荐写法：`%% 引用目标:: [[文章名]] %%`（Obsidian 原生注释，阅读/实时预览都不显示，也不会被
// Dataview 内联字段样式误伤）。同时兼容老习惯 `[引用目标:: [[文章名]]]` 与 `[引用目标:: 文章名]`。
const TARGET_COMMENT = /%%\s*引用目标\s*::\s*([\s\S]*?)%%/g;
const TARGET_BRACKET = /\[引用目标\s*::\s*(\[\[[^\]]*\]\]|[^\]]*)\]/g;
const WIKILINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/;

function normalizeCiteTarget(raw: string): string {
  const first = WIKILINK.exec(raw);
  let value = (first ? first[1] : raw).trim();
  // 容错：别名/标题锚点多层括号被截掉一半时，仍把开头 [[ 与结尾 ]] 剥干净
  value = value.replace(/^\[+/, "").replace(/\]+$/, "");
  return value.split("|")[0].split("#")[0].replace(/\[+$/, "").trim();
}

/**
 * 从块正文提取引用目标文章名（去重、保持出现顺序）。
 * 支持一条块标多个目标（多段 `%% 引用目标:: [[A]] %%`）。
 */
export function extractCitationTargets(content?: string | null): string[] {
  if (!content) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const collect = (m: RegExpMatchArray): void => {
    const target = normalizeCiteTarget(m[1] ?? "");
    if (!target || seen.has(target)) return;
    seen.add(target);
    out.push(target);
  };
  for (const m of content.matchAll(TARGET_COMMENT)) collect(m);
  for (const m of content.matchAll(TARGET_BRACKET)) collect(m);
  return out;
}

/**
 * 去掉正文中的引用目标标记，返回干净的展示正文（供卡片摘要 / 搜索时避免露出语法）。
 * 只去 `引用目标` 这一种标记，不碰用户其它注释与内联字段。
 */
export function stripCitationTargetMarkup(content?: string | null): string {
  if (!content) return "";
  return content
    .replace(TARGET_COMMENT, "")
    .replace(TARGET_BRACKET, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---- 引用后分流档位（纯函数，视图只做呈现）----
export type CitationDisposition = "keep" | "essence" | "writing" | "reverse" | "archive";

export const CITATION_DISPOSITION_META: Record<CitationDisposition, { label: string; hint: string }> = {
  keep: { label: "保持可复用", hint: "留在资源池，下次写作还能取用" },
  essence: { label: "收为精品", hint: "沉淀为精品库素材" },
  writing: { label: "送写作台", hint: "交给写作台作为成稿素材" },
  reverse: { label: "送反向创作", hint: "送去短篇 / 组合片段创作" },
  archive: { label: "归档", hint: "本轮引用结束，不再主动打扰" },
};

/**
 * 引用页「待整理 / 待写入 / 已引用」三段的唯一分层：
 *   cited      → 已被文章引用（referenceCount / 引用图里有去向）
 *   writing    → 已指派计划引用与方向，但引用还没落地
 *   inbox      → 计划引用还没有方向（刚捕获 / 刚手写标签）
 *   none       → 与引用无关
 */
export type CitationTier = "cited" | "writing" | "inbox" | "none";

export function citationTierOf(input: {
  planned?: boolean;
  directionCount?: number;
  citedCount?: number;
}): CitationTier {
  if ((input.citedCount ?? 0) > 0) return "cited";
  if (input.planned || (input.directionCount ?? 0) > 0) {
    return (input.directionCount ?? 0) > 0 ? "writing" : "inbox";
  }
  return "none";
}
