// 检索台核心（纯函数，无 obsidian 依赖，可单测）
//
// 语法：
//   · 空格 = 全部满足（AND）；`OR` = 任一组成满足；`-` 前缀 = 排除
//   · 字段：tag:（或 #tag）、path:、title:、heading:、h1:–h6:、body:/text:/content:（正文）
//   · 双引号 = 精确短语；未知前缀（如 12:30）按普通关键词处理
// 口径：
//   · tag:foo 同时匹配 #foo 与 #foo/子标签；字段值大小写不敏感
//   · 大纲模式（outline）只检索标题 / 大纲 / 标签 / 路径，不读正文
//   · 相关度：标题 > 大纲 > 标签 > 正文；仅用于同一查询下的排序

export type SearchField =
  | "any"
  | "body"
  | "tag"
  | "path"
  | "title"
  | "heading"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "line"
  | "para"
  | "section";

export type SearchOrder = "relevance" | "updated" | "title";
export type SearchMode = "full" | "outline";

export interface SearchTerm {
  field: SearchField;
  value: string;
  negated: boolean;
  phrase: boolean;
  raw: string;
}

export interface ParsedSearch {
  /** OR 分组：组内 AND，组间 OR。 */
  groups: SearchTerm[][];
  terms: SearchTerm[];
  errors: string[];
  empty: boolean;
  /** 末尾是未填完的字段前缀 / 空短语 / 悬空 OR：温和提示“继续输入”，不当错误。 */
  incomplete: boolean;
}

export interface SearchHeading {
  level: number;
  heading: string;
  line: number;
}

export interface SearchDoc {
  path: string;
  basename: string;
  mtime: number;
  tags: string[];
  headings: SearchHeading[];
  content: string;
  /** frontmatter 属性（供检索台公式按属性筛查；正文检索不依赖）。 */
  props?: Record<string, unknown>;
}

export interface SearchSnippet {
  line: number;
  text: string;
}

export interface SearchEvalResult {
  matched: boolean;
  score: number;
  headingHits: SearchHeading[];
}

export interface HighlightSegment {
  text: string;
  hit: boolean;
}

const FIELD_ALIASES: Readonly<Record<string, SearchField>> = {
  any: "any",
  all: "any",
  tag: "tag",
  path: "path",
  title: "title",
  file: "title",
  heading: "heading",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  body: "body",
  text: "body",
  content: "body",
  line: "line",
  para: "para",
  section: "section",
};

const HEADING_LEVEL_FIELDS: ReadonlySet<SearchField> = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

interface RawToken {
  text: string;
  quoted: boolean;
}

/** 切词：空格分隔；双引号内整体保留（可写在字段前缀后，如 tag:"foo bar"）。 */
function tokenize(raw: string): { tokens: RawToken[]; unclosedQuote: boolean } {
  const tokens: RawToken[] = [];
  let i = 0;
  let unclosedQuote = false;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;
    let buf = "";
    let quoted = false;
    let inQuote = false;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === '"') {
        inQuote = !inQuote;
        quoted = true;
        i++;
        continue;
      }
      if (!inQuote && /\s/.test(ch)) break;
      buf += ch;
      i++;
    }
    if (inQuote) unclosedQuote = true;
    tokens.push({ text: buf, quoted });
  }
  return { tokens, unclosedQuote };
}

function parseTerm(token: RawToken): SearchTerm | null {
  let text = token.text;
  if (!text) return null;
  let negated = false;
  if (text.startsWith("-") && text.length > 1) {
    negated = true;
    text = text.slice(1);
  }
  let field: SearchField = "any";
  let value = text;
  const colon = text.indexOf(":");
  if (colon > 0) {
    const key = text.slice(0, colon).toLowerCase();
    const mapped = FIELD_ALIASES[key];
    if (mapped) {
      field = mapped;
      value = text.slice(colon + 1);
    }
  } else if (text.startsWith("#") && text.length > 1) {
    field = "tag";
    value = text;
  }
  value = value.trim();
  if (!value) return null;
  if (field === "tag") {
    value = value.replace(/^#+/, "");
    if (!value) return null;
  }
  return {
    field,
    value,
    negated,
    phrase: token.quoted || /\s/.test(value),
    raw: token.text,
  };
}

function isFieldPrefixToken(text: string): boolean {
  const clean = text.startsWith("-") ? text.slice(1) : text;
  if (!clean.endsWith(":")) return false;
  const key = clean.slice(0, -1).toLowerCase();
  return !!FIELD_ALIASES[key];
}

export function parseSearchQuery(raw: string): ParsedSearch {
  const trimmed = raw.trim();
  const errors: string[] = [];
  let incomplete = false;
  if (!trimmed) {
    return { groups: [], terms: [], errors, empty: true, incomplete: false };
  }
  const { tokens, unclosedQuote } = tokenize(trimmed);
  if (unclosedQuote) errors.push("引号未闭合，已按整段短语处理");

  const rawGroups: RawToken[][] = [[]];
  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
    const token = tokens[tokenIndex];
    const isLast = tokenIndex === tokens.length - 1;
    const isOr = !token.quoted && (token.text === "OR" || token.text === "or" || token.text === "|");
    if (isOr) {
      if (rawGroups[rawGroups.length - 1].length === 0) {
        errors.push("「OR」两侧都需要检索条件");
        continue;
      }
      if (isLast) {
        incomplete = true;
        continue;
      }
      rawGroups.push([]);
      continue;
    }
    rawGroups[rawGroups.length - 1].push(token);
  }

  const groups: SearchTerm[][] = [];
  for (const rawGroup of rawGroups) {
    const terms: SearchTerm[] = [];
    for (const token of rawGroup) {
      const parsed = parseTerm(token);
      if (parsed) {
        terms.push(parsed);
      } else if (token.quoted && token.text.trim() === "") {
        // 空引号 ""：用户刚插入“精确短语”，温和提示继续输入
        incomplete = true;
      } else if (isFieldPrefixToken(token.text)) {
        // 末尾字段前缀（如 tag: / h2: / -path:）输入中：不报错；中间位置仍提示
        const isTrailing = token === rawGroup[rawGroup.length - 1] && rawGroup === rawGroups[rawGroups.length - 1];
        if (isTrailing) incomplete = true;
        else errors.push(`字段「${token.text}」缺少关键词`);
      } else if (/:$/.test(token.text)) {
        errors.push(`字段「${token.text}」缺少关键词`);
      }
    }
    if (terms.length) groups.push(terms);
  }
  if (groups.length === 0) {
    return { groups: [], terms: [], errors, empty: true, incomplete };
  }
  return { groups, terms: groups.flat(), errors, empty: false, incomplete };
}

function fieldLabel(field: SearchField): string {
  switch (field) {
    case "any":
      return "";
    case "body":
      return "正文";
    case "tag":
      return "标签";
    case "path":
      return "路径";
    case "title":
      return "标题";
    case "heading":
      return "大纲";
    default:
      return field.toUpperCase();
  }
}

function termCore(term: SearchTerm): string {
  if (term.field === "tag") return `标签 #${term.value}`;
  const prefix = fieldLabel(term.field);
  if (term.field === "any") {
    return term.phrase ? `短语「${term.value}」` : `「${term.value}」`;
  }
  return `${prefix}「${term.value}」`;
}

export function describeTerm(term: SearchTerm): string {
  const core = termCore(term);
  return term.negated ? `不含 ${core}` : core;
}

export function conditionChips(parsed: ParsedSearch): string[] {
  return parsed.terms.map((term) => describeTerm(term));
}

export function describeSearchQuery(parsed: ParsedSearch): string {
  if (parsed.empty) return "（无关键词）";
  return parsed.groups
    .map((group) => group.map((term) => describeTerm(term)).join(" 且 "))
    .join(" 或 ");
}

/** 是否需要读取正文：切到大纲模式或纯字段检索（tag/path/title/heading）时不必读全文。 */
export function needsSearchContent(parsed: ParsedSearch, mode: SearchMode): boolean {
  if (mode !== "full" || parsed.empty) return false;
  return parsed.groups.some((group) =>
    group.some((term) => term.field === "any" || term.field === "body" || term.field === "line" || term.field === "para" || term.field === "section"),
  );
}

function needsFold(parsed: ParsedSearch): boolean {
  return parsed.terms.some((term) => /[A-Za-z]/.test(term.value));
}

function normalizeTag(tag: string): string {
  const clean = tag.trim().replace(/^#+/, "").toLowerCase();
  return clean ? `#${clean}` : "";
}

function tagMatches(doc: SearchDoc, value: string): boolean {
  const needle = normalizeTag(value);
  if (!needle) return false;
  for (const raw of doc.tags) {
    const tag = normalizeTag(raw);
    if (!tag) continue;
    if (tag === needle || tag.startsWith(`${needle}/`)) return true;
  }
  return false;
}

function headingMatches(heading: SearchHeading, term: SearchTerm, lowerValue: string, fold: boolean): boolean {
  if (HEADING_LEVEL_FIELDS.has(term.field)) {
    const level = Number.parseInt(term.field.slice(1), 10);
    if (heading.level !== level) return false;
  }
  const text = fold ? heading.heading.toLowerCase() : heading.heading;
  return text.includes(lowerValue);
}

function bodyContains(lowerOrRawContent: string, needle: string): boolean {
  return !!needle && lowerOrRawContent.includes(needle);
}

interface DocView {
  fold: boolean;
  title: string;
  headings: { level: number; heading: string; line: number; text: string }[];
  content: string;
  tags: string[];
  path: string;
}

function makeDocView(doc: SearchDoc, fold: boolean): DocView {
  return {
    fold,
    title: fold ? doc.basename.toLowerCase() : doc.basename,
    headings: doc.headings.map((h) => ({
      level: h.level,
      heading: h.heading,
      line: h.line,
      text: fold ? h.heading.toLowerCase() : h.heading,
    })),
    content: fold && doc.content ? doc.content.toLowerCase() : doc.content,
    tags: doc.tags.map(normalizeTag),
    path: doc.path.toLowerCase(),
  };
}

function termValue(term: SearchTerm, fold: boolean): string {
  return fold ? term.value.toLowerCase() : term.value;
}

function matchScopedBody(view: DocView, term: SearchTerm, needle: string, mode: SearchMode): boolean {
  if (mode !== "full" || !view.content) return false;
  const parts = needle.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  const containsAll = (seg: string) => parts.every((p) => seg.includes(p));
  if (term.field === "line") return view.content.split(/\r?\n/).some(containsAll);
  if (term.field === "para") return view.content.split(/\r?\n\s*\r?\n/).some(containsAll);
  // section：按 markdown 标题切段，标题本身归入其后段落
  const lines = view.content.split(/\r?\n/);
  let buf: string[] = [];
  for (const ln of lines) {
    if (/^#{1,6}\s/.test(ln) && buf.length > 0) {
      if (containsAll(buf.join("\n"))) return true;
      buf = [];
    }
    buf.push(ln);
  }
  return buf.length > 0 && containsAll(buf.join("\n"));
}

function matchTerm(view: DocView, doc: SearchDoc, term: SearchTerm, mode: SearchMode): boolean {
  const needle = termValue(term, view.fold);
  const useBody = mode === "full" && view.content.length > 0;
  switch (term.field) {
    case "any": {
      if (view.title.includes(needle)) return true;
      if (view.headings.some((h) => h.text.includes(needle))) return true;
      if (tagMatches(doc, term.value)) return true;
      return useBody && bodyContains(view.content, needle);
    }
    case "body":
      return useBody && bodyContains(view.content, needle);
    case "tag":
      return tagMatches(doc, term.value);
    case "path":
      return view.path.includes(term.value.toLowerCase());
    case "title":
      return view.title.includes(needle);
    case "heading":
      return view.headings.some((h) => h.text.includes(needle));
    case "line":
    case "para":
    case "section":
      return matchScopedBody(view, term, needle, mode);
    default:
      return view.headings.some((h) => headingMatches(h, term, needle, view.fold));
  }
}

function countOccurrences(haystack: string, needle: string, cap = 20): number {
  if (!haystack || !needle) return 0;
  let count = 0;
  let from = 0;
  while (count < cap) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    count++;
    from = idx + needle.length;
  }
  return count;
}

function scoreTerm(view: DocView, doc: SearchDoc, term: SearchTerm, mode: SearchMode): number {
  const needle = termValue(term, view.fold);
  const useBody = mode === "full" && view.content.length > 0;
  switch (term.field) {
    case "any": {
      let score = 0;
      if (view.title.includes(needle)) score += 10;
      if (view.title === needle) score += 8;
      if (view.headings.some((h) => h.text.includes(needle))) score += 5;
      if (tagMatches(doc, term.value)) score += 4;
      if (useBody) score += Math.min(6, countOccurrences(view.content, needle));
      return score;
    }
    case "body":
      return useBody ? Math.min(8, countOccurrences(view.content, needle)) : 0;
    case "tag":
      return 4;
    case "path":
      return 2;
    case "title":
      return view.title === needle ? 18 : 10;
    case "heading":
      return 5;
    case "line":
    case "para":
    case "section":
      return 6;
    default:
      return 6;
  }
}

function collectHeadingHits(view: DocView, term: SearchTerm, fold: boolean): SearchHeading[] {
  if (term.field !== "any" && term.field !== "heading" && !HEADING_LEVEL_FIELDS.has(term.field)) return [];
  const needle = termValue(term, fold);
  return view.headings
    .filter((h) => headingMatches(h, term, needle, fold))
    .map((h) => ({ level: h.level, heading: h.heading, line: h.line }));
}

export function evaluateSearchDoc(doc: SearchDoc, parsed: ParsedSearch, mode: SearchMode): SearchEvalResult {
  if (parsed.empty) return { matched: false, score: 0, headingHits: [] };
  const fold = needsFold(parsed);
  const view = makeDocView(doc, fold);
  const headingHits: SearchHeading[] = [];
  const seenHeadings = new Set<string>();
  let totalScore = 0;
  let matched = false;

  for (const group of parsed.groups) {
    let groupOk = true;
    let groupScore = 0;
    const groupHeadings: SearchHeading[] = [];
    for (const term of group) {
      const hit = matchTerm(view, doc, term, mode);
      if (term.negated) {
        if (hit) {
          groupOk = false;
          break;
        }
        continue;
      }
      if (!hit) {
        groupOk = false;
        break;
      }
      groupScore += scoreTerm(view, doc, term, mode);
      for (const h of collectHeadingHits(view, term, fold)) {
        const key = `${h.level}:${h.line}:${h.heading}`;
        if (!seenHeadings.has(key)) {
          seenHeadings.add(key);
          groupHeadings.push(h);
        }
      }
    }
    if (groupOk) {
      matched = true;
      totalScore += groupScore + 1;
      headingHits.push(...groupHeadings);
    }
  }

  return {
    matched,
    score: matched ? totalScore : 0,
    headingHits: headingHits.slice(0, 5),
  };
}

/** 抽取正文命中行：优先展示每个词各自第一条命中所在行，最多 max 行。 */
export function collectSnippets(
  doc: SearchDoc,
  parsed: ParsedSearch,
  max = 2,
  radius = 72,
): SearchSnippet[] {
  if (!doc.content || parsed.empty) return [];
  const terms = parsed.terms.filter((term) => !term.negated && (term.field === "any" || term.field === "body"));
  if (terms.length === 0) return [];
  const fold = terms.some((term) => /[A-Za-z]/.test(term.value));
  const lines = doc.content.split(/\r?\n/);
  const out: SearchSnippet[] = [];
  const usedLines = new Set<number>();
  const needles = terms.map((term) => (fold ? term.value.toLowerCase() : term.value)).filter(Boolean);

  const take = (lineIndex: number): boolean => {
    if (usedLines.has(lineIndex)) return false;
    const rawLine = lines[lineIndex] ?? "";
    const hay = fold ? rawLine.toLowerCase() : rawLine;
    let earliest = -1;
    let hitLen = 0;
    for (const needle of needles) {
      const at = hay.indexOf(needle);
      if (at >= 0 && (earliest < 0 || at < earliest)) {
        earliest = at;
        hitLen = needle.length;
      }
    }
    if (earliest < 0) return false;
    const half = Math.floor(radius / 2);
    const start = Math.max(0, earliest - half);
    const end = Math.min(rawLine.length, earliest + hitLen + radius);
    let text = rawLine.slice(start, end).trim();
    if (start > 0) text = `…${text}`;
    if (end < rawLine.length) text = `${text}…`;
    usedLines.add(lineIndex);
    out.push({ line: lineIndex + 1, text });
    return true;
  };

  for (const needle of needles) {
    if (out.length >= max) break;
    for (let i = 0; i < lines.length; i++) {
      if (usedLines.has(i)) continue;
      const hay = fold ? lines[i].toLowerCase() : lines[i];
      if (!hay.includes(needle)) continue;
      take(i);
      break;
    }
  }
  if (out.length < max) {
    for (let i = 0; i < lines.length && out.length < max; i++) {
      if (usedLines.has(i)) continue;
      take(i);
    }
  }
  return out;
}

/** 摘要里需要高亮的正向正文/通用词（去重、长词优先）。 */
export function highlightTerms(parsed: ParsedSearch): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of parsed.terms) {
    const scoped = term.field === "line" || term.field === "para" || term.field === "section";
    if (term.negated || (term.field !== "any" && term.field !== "body" && !scoped)) continue;
    const parts = scoped ? term.value.split(/\s+/).filter(Boolean) : [term.value];
    for (const part of parts) {
      const key = part.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      terms.push(part);
    }
  }
  return terms.sort((a, b) => b.length - a.length);
}

/** 把文本切成「命中 / 未命中」片段，供安全渲染（不走 innerHTML / 正则）。 */
export function splitHighlight(text: string, terms: string[]): HighlightSegment[] {
  if (!text) return [];
  const clean = terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (clean.length === 0) return [{ text, hit: false }];
  const fold = clean.some((t) => /[A-Za-z]/.test(t));
  const hay = fold ? text.toLowerCase() : text;
  const needles = clean.map((t) => (fold ? t.toLowerCase() : t));
  const segments: HighlightSegment[] = [];
  let pos = 0;
  while (pos < text.length) {
    let bestAt = -1;
    let bestLen = 0;
    for (const needle of needles) {
      if (!needle) continue;
      const at = hay.indexOf(needle, pos);
      if (at >= 0 && (bestAt < 0 || at < bestAt)) {
        bestAt = at;
        bestLen = needle.length;
      }
    }
    if (bestAt < 0) {
      segments.push({ text: text.slice(pos), hit: false });
      break;
    }
    if (bestAt > pos) segments.push({ text: text.slice(pos, bestAt), hit: false });
    segments.push({ text: text.slice(bestAt, bestAt + bestLen), hit: true });
    pos = bestAt + bestLen;
  }
  return segments;
}

export interface RankedSearchHit {
  doc: SearchDoc;
  score: number;
  headingHits: SearchHeading[];
  snippets: SearchSnippet[];
}

export function sortSearchHits(hits: RankedSearchHit[], order: SearchOrder): RankedSearchHit[] {
  const copy = [...hits];
  if (order === "updated") {
    copy.sort((a, b) => b.doc.mtime - a.doc.mtime || a.doc.basename.localeCompare(b.doc.basename, "zh"));
  } else if (order === "title") {
    copy.sort((a, b) => a.doc.basename.localeCompare(b.doc.basename, "zh") || a.doc.path.localeCompare(b.doc.path));
  } else {
    copy.sort(
      (a, b) =>
        b.score - a.score ||
        b.doc.mtime - a.doc.mtime ||
        a.doc.basename.localeCompare(b.doc.basename, "zh"),
    );
  }
  return copy;
}