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

// ---- 引用目标语法（可见内联属性优先，兼容旧隐藏注释）----
// 推荐写法：`[引用目标:: [[文章名]]]`（可见内联属性，编辑与阅读都能一眼看到）。
// 同时兼容旧写法 `%% 引用目标:: [[文章名]] %%`（Obsidian 原生注释，不显示）与 `[引用目标:: 文章名]`。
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

// ---- 标记日期 / 标记备注（可见内联属性，跟随计划引用） ----
// 推荐写法（不隐藏，编辑/阅读都直接可见）：
//   [标记日期:: 2026-12-31] [标记备注:: 为什么值得留]
// 仍兼容旧版隐藏注释 `%% 标记日期:: … %%`，保存时会自动转成可见写法。
const MARK_DATE_COMMENT = /%%\s*标记日期\s*::\s*([0-9]{4}-[0-9]{2}-[0-9]{2})?\s*%%/g;
const MARK_NOTE_COMMENT = /%%\s*标记备注\s*::\s*([\s\S]*?)%%/g;
const MARK_DATE_BRACKET = /\[标记日期\s*::\s*([0-9]{4}-[0-9]{2}-[0-9]{2})?\s*\]/g;
const MARK_NOTE_BRACKET = /\[标记备注\s*::\s*([^\]]*)\]/g;
const PLAN_TAG_GLOBAL = /(^|[^#\w\u4e00-\u9fa5])#计划引用(?=$|[^#\w\u4e00-\u9fa5])/gm;
const TRAILING_BLOCK_ID = /\s*\^([A-Za-z0-9_-]+)\s*$/;

export function extractMarkDate(content?: string | null): string {
  if (!content) return "";
  const raw = String(content);
  MARK_DATE_BRACKET.lastIndex = 0;
  const visible = MARK_DATE_BRACKET.exec(raw);
  if (visible && visible[1]) return visible[1];
  MARK_DATE_COMMENT.lastIndex = 0;
  const m = MARK_DATE_COMMENT.exec(raw);
  return m && m[1] ? m[1] : "";
}

export function extractMarkNote(content?: string | null): string {
  if (!content) return "";
  const raw = String(content);
  let out = "";
  for (const m of raw.matchAll(MARK_NOTE_COMMENT)) out = (m[1] ?? "").trim();
  for (const m of raw.matchAll(MARK_NOTE_BRACKET)) out = (m[1] ?? "").trim();
  return out.replace(/\s+/g, " ").trim();
}

/** 去掉计划引用标签、引用目标、标记日期、标记备注，返回干净展示正文。其它标签/链接不动。 */
export function stripCitationMarkup(content?: string | null): string {
  if (!content) return "";
  return String(content)
    .replace(TARGET_COMMENT, "")
    .replace(TARGET_BRACKET, "")
    .replace(MARK_DATE_COMMENT, "")
    .replace(MARK_NOTE_COMMENT, "")
    .replace(MARK_DATE_BRACKET, "")
    .replace(MARK_NOTE_BRACKET, "")
    .replace(PLAN_TAG_GLOBAL, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 拆出段尾块锚点：正文用于编辑，锚点原样保留在末尾。 */
export function splitTrailingBlockId(text: string): { body: string; anchor: string; token: string } {
  const raw = String(text ?? "");
  const m = TRAILING_BLOCK_ID.exec(raw);
  if (!m) return { body: raw.trim(), anchor: "", token: "" };
  return { body: raw.slice(0, m.index).trim(), anchor: `^${m[1]}`, token: m[1] };
}

function cleanInlineValue(v: string): string {
  return String(v ?? "").replace(/%%/g, "").replace(/[\[\]]/g, " ").replace(/\s+/g, " ").trim();
}

export interface CitationMarkupInput {
  planned: boolean;
  date?: string;
  note?: string;
  target?: string;
}

/**
 * 唯一的计划引用正文改写算式：保留正文、其它标签与段尾块锚点，只替换引用元数据。
 * - planned=false：只清 `#计划引用` 与引用字段，不动其它内容；
 * - planned=true：在正文末尾补 `#计划引用` 与日期/备注/目标可见内联属性；
 * - 日期为空时不写日期字段；备注/目标为空时不写对应字段。
 */
export function upsertCitationMarkup(text: string, opts: CitationMarkupInput): string {
  const { body, anchor } = splitTrailingBlockId(text);
  const base = stripCitationMarkup(body);
  let out = base;
  if (opts.planned) {
    const parts: string[] = ["#计划引用"];
    const date = String(opts.date ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) parts.push(`[标记日期:: ${date}]`);
    const note = cleanInlineValue(opts.note ?? "");
    if (note) parts.push(`[标记备注:: ${note}]`);
    const target = cleanInlineValue(opts.target ?? "").replace(/^\[+|\]+$/g, "").trim();
    if (target) parts.push(`[引用目标:: [[${target}]]]`);
    out = out ? `${out} ${parts.join(" ")}` : parts.join(" ");
  }
  if (anchor) out = out ? `${out} ${anchor}` : anchor;
  return out;
}

/** 生成自然内联引用（Obsidian 原生块链接）：源稿只存链接不复制原文；阅读视图与导出成稿会直接展开源块原文摘录。 */
export function buildNaturalCitation(block: {
  id?: string;
  title?: string;
  content?: string;
  filePath?: string;
  fileName?: string;
}, opts?: { withSee?: boolean; label?: string }): string {
  if (!block || !block.id) return "";
  const rawFile = String(block.filePath || block.fileName || "").split("/").pop() || "";
  const src = rawFile.replace(/\.md$/i, "");
  if (!src) return "";
  const token = String(block.id).replace(/^\^/, "");
  const rawTitle = String(opts?.label || block.title || "").replace(/[\r\n]+/g, " ").trim();
  const label = (rawTitle || String(block.content || "").replace(/\s+/g, " ").trim().slice(0, 18) || "高亮块")
    .replace(/[\[\]|]/g, " ")
    .trim()
    .slice(0, 28);
  const link = `[[${src}#^${token}|${label}]]`;
  return opts?.withSee === false ? link : `（参见 ${link}）`;
}

/** 解析块引用链接 / href：返回源文件名、块 id 与原始别名。 */
export function parseBlockCitationRef(raw: string): { file: string; blockId: string; label: string } | null {
  let s = String(raw || "").trim();
  if (!s) return null;
  s = s.replace(/^!/, "").replace(/^\[\[/, "").replace(/\]\]$/, "");
  const pipe = s.indexOf("|");
  const targetPart = (pipe >= 0 ? s.slice(0, pipe) : s).trim();
  const label = pipe >= 0 ? s.slice(pipe + 1).trim() : "";
  const m = /#\^([A-Za-z0-9_-]+)/.exec(targetPart);
  if (!m) return null;
  const file = (targetPart.split("#")[0] || "").trim();
  return { file, blockId: m[1], label };
}

/** 把高亮块 / 段落标记清洗成可直接嵌进句子的单行引文（只做展示，不写回源稿）。 */
export function citationPlainText(block: any, maxLen = 160): string {
  if (!block) return "";
  let text = String(block.content || block.paragraphText || block.text || block.raw || "");
  if (!text) return "";
  text = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^\s*>\s*(\[![^\]]*\][+-]?\s*)?/, "").trim())
    .filter((line) => line && !/^#[^\s]+(?:\s+#[^\s]+)*$/.test(line))
    .join(" ")
    .replace(/\s*\^hl-[A-Za-z0-9_-]+\s*$/, "")
    .replace(/\[\s*标记(?:日期|备注|引用目标)::[^\]]*\]/g, "")
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]+)\]\]/g, "$1")
    .replace(/==([^=\n]+)==/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  const chars = Array.from(text);
  if (chars.length > maxLen) text = chars.slice(0, maxLen).join("").replace(/[，、；：\s]+$/, "") + "…";
  return text;
}

export function citationSourceTitle(block: any): string {
  const rawFile = String(block?.fileName || block?.filePath || "").split("/").pop() || "";
  const src = rawFile.replace(/\.md$/i, "");
  const title = String(block?.title || "").replace(/\s+/g, " ").trim();
  return [src, title].filter(Boolean).join(" › ");
}

function textBeforeAnchor(a: any): string {
  const parent = a?.parentElement;
  if (!parent) return "";
  let out = "";
  let cur: any = a;
  while (cur && cur !== parent && out.length < 24) {
    let prev = cur.previousSibling;
    while (prev && out.length < 24) {
      out = String(prev.textContent || "") + out;
      prev = prev.previousSibling;
    }
    cur = cur.parentNode;
  }
  return out.slice(-24);
}

/**
 * 阅读视图「引用即内容」增强（2027-01-01，豆包工作）：
 *   · 自然引用包裹（参见 [[源#^块|标题]]）→ 链接外观改成正文里的原文摘录（不写回源稿、不复制原文）；
 *   · 脚注来源条目里的块链接 → 在链接后补一段原文摘录（悬停 / 文末都有实际内容）；
 *   · 普通块链接仍只补完整内容 title，不改正文。
 * 返回被增强的链接数量，方便单测 / 诊断。
 */
export function enhanceCitationInlineDom(root: any, pool: any[], opts?: { maxLen?: number }): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0
  const maxLen = opts?.maxLen ?? 160
  const doc = root.ownerDocument || (typeof document !== "undefined" ? document : null)
  if (!doc) return 0
  const list = [...pool || []]
  const findById = (id: string) => list.find((b: any) => String(b?.id || "").replace(/^\^/, "") === id) || null
  const anchors = Array.from(root.querySelectorAll('a.internal-link[data-href*="#^"], a.internal-link[href*="#^"]')) as any[]
  let count = 0
  for (const a of anchors) {
    try {
      if (a.dataset && a.dataset.wbCiteDone === "1") continue
      const href = String(a.getAttribute("data-href") || a.getAttribute("href") || "")
      const parsed = parseBlockCitationRef(href)
      if (!parsed) continue
      const hit = findById(parsed.blockId)
      if (!hit) continue
      const full = citationPlainText(hit, 600)
      if (full) a.setAttribute("title", full)
      const excerpt = citationPlainText(hit, maxLen)
      if (!excerpt) continue
      const before = textBeforeAnchor(a)
      const inSee = /[（(]\s*参见\s*$/.test(before)
      const inFootnote = !!(a.closest && a.closest(".footnotes, .footnote-item, section[data-footnotes], [data-footnote-id], .mod-footnote"))
      if (inFootnote) {
        const quote = doc.createElement("span")
        quote.className = "wb-cite-footnote-quote"
        quote.textContent = `“${excerpt}”`
        if (a.insertAdjacentElement) a.insertAdjacentElement("afterend", quote)
        else if (a.parentElement) a.parentElement.appendChild(quote)
        if (a.classList) a.classList.add("wb-cite-source-link")
        count += 1
      } else if (inSee) {
        a.textContent = `“${excerpt}”`
        if (a.classList) a.classList.add("wb-cite-inline")
        count += 1
      }
      if (a.dataset) a.dataset.wbCiteDone = "1"
    } catch (_) { /* 单个链接增强失败不影响整段渲染 */ }
  }
  return count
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
