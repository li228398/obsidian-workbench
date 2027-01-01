// 豆包工作 · 文档整理卡（笔记工作流）纯逻辑（2026-12-26）
// ------------------------------------------------------------------
// 只做字符串/数字处理，不碰 Obsidian API，可直接单测：
//   1. 文档首「内容总结」H1 + 行内关键词块（幂等写入/读取/清除）；
//   2. 评分 → 文档名等级（S=5/6、A=4、B=3、C=2、D=1）；
//   3. 字数 → 万（向下取整到整万，不足 1 万也写「0万」，避免文件名里出现长数字）；
//   4. 高亮块计数（callout `> [!highlight…]`，跳代码围栏）；
//   5. 文档名 `2.14盛世(A)3万,2` 生成与旧尾巴剥离（重复整理不叠后缀）。
// 写入/重命名由模态层负责；本文件只产出确定性结果。

import { countTextWords, stripFrontmatter } from "./util/word-count.ts";

export type WorkflowGrade = "S" | "A" | "B" | "C" | "D";

export const WORKFLOW_DEFAULT_TAG_ROOT = "关键词";
export const WORKFLOW_SUMMARY_PREFIX = "内容总结：";

export interface WorkflowHeadData {
	summary: string;
	/** 不含前导 `#` 的行内标签，如 `关键词/内阁制`。 */
	keywords: string[];
	found: boolean;
}

export interface WorkflowHeadInput {
	summary: string;
	keywords: readonly string[];
}

export interface WorkflowNameParts {
	baseTitle: string;
	rating: number;
	wordCount: number;
	highlightCount: number;
}

/** 评分数字 → 文档名等级字母（0 / 非法值 → null，不写括号）。 */
export function gradeOfRating(rating: number): WorkflowGrade | null {
	if (!Number.isFinite(rating) || rating < 1) return null;
	if (rating >= 5) return "S";
	if (rating >= 4) return "A";
	if (rating >= 3) return "B";
	if (rating >= 2) return "C";
	return "D";
}

/**
 * 字数 → 文件名词段：一律向下取整到整万（不足 2 万 → 1万，不足 1 万 → 0万）。
 * 不输出精确字数，避免长数字把文档名撑乱；旧文件名里的 `N字` 仍由 stripWorkflowSuffix 兼容剥离。
 */
export function formatWordWan(wordCount: number): string {
	const n = Math.max(0, Math.floor(Number.isFinite(wordCount) ? wordCount : 0));
	return `${Math.floor(n / 10000)}万`;
}

/** 剥掉上一轮整理加在标题尾部的 `(A)3万,2` 之类尾巴；不认识的后缀原样保留。 */
export function stripWorkflowSuffix(basename: string): string {
	const original = String(basename ?? "").trim();
	let s = original;
	// 完整尾巴：…(A)3万,2 / …3万,2 / …(A),2 / …(A)3万
	const mCount = /^(.*?)\s*[,，]\s*(\d+)$/.exec(s);
	if (mCount && /(?:[（(][SABCD][)）]|\d+(?:万|字))\s*$/.test(mCount[1])) {
		s = mCount[1].trim();
		const mWord = /^(.*?)\s*(\d+(?:万|字))$/.exec(s);
		if (mWord) s = mWord[1].trim();
		const mGrade = /^(.*?)\s*[（(]([SABCD])[)）]$/.exec(s);
		if (mGrade && mGrade[1].trim()) s = mGrade[1].trim();
		return s || original;
	}
	// 旧式无块数尾巴：只认「(等级)+字/万」组合，避免误剥普通数字标题
	const mLegacy = /^(.*?)\s*[（(]([SABCD])[)）]\s*(\d+(?:万|字))$/.exec(s);
	if (mLegacy && mLegacy[1].trim()) return mLegacy[1].trim();
	return original;
}

/** 清理文件名不允许的字符与结尾点/空格。 */
export function sanitizeWorkflowTitle(title: string): string {
	return String(title ?? "")
		.replace(/[\\/:*?"<>|]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[. ]+$/g, "");
}

/** 生成整理后的文档名（不含扩展名）：`2.14盛世(A)3万,2`。 */
export function formatWorkflowFilename(parts: WorkflowNameParts): string {
	const base = sanitizeWorkflowTitle(stripWorkflowSuffix(parts.baseTitle));
	const grade = gradeOfRating(parts.rating);
	const wordPart = formatWordWan(parts.wordCount);
	const h = Math.max(0, Math.floor(Number.isFinite(parts.highlightCount) ? parts.highlightCount : 0));
	return `${base}${grade ? `(${grade})` : ""}${wordPart},${h}`;
}

/** 归一化关键词标签：剥 `#`、空格转 `-`，无 `/` 时补默认标签根。 */
export function normalizeKeyword(raw: string, defaultRoot = WORKFLOW_DEFAULT_TAG_ROOT): string {
	let t = String(raw ?? "")
		.trim()
		.replace(/^#+/, "")
		.replace(/^\/+/, "")
		.trim()
		.replace(/\s+/g, "-");
	if (!t) return "";
	const root = String(defaultRoot ?? "").replace(/^#+/, "").trim() || WORKFLOW_DEFAULT_TAG_ROOT;
	if (!t.includes("/")) t = `${root}/${t}`;
	return t;
}

export function normalizeKeywords(list: readonly string[], defaultRoot = WORKFLOW_DEFAULT_TAG_ROOT): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of list ?? []) {
		const k = normalizeKeyword(raw, defaultRoot);
		if (!k || seen.has(k)) continue;
		seen.add(k);
		out.push(k);
	}
	return out;
}

/** 拆出 YAML frontmatter（含分隔线）与正文，保证只改正文时属性原样保留。 */
export function splitFrontmatterText(raw: string): { frontmatter: string; body: string } {
	const text = String(raw ?? "");
	if (!/^---\r?\n/.test(text)) return { frontmatter: "", body: text };
	const m = /\r?\n---[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
	if (!m) return { frontmatter: "", body: text };
	const end = 3 + m.index + m[0].length;
	return { frontmatter: text.slice(0, end), body: text.slice(end) };
}

function isTagsOnlyLine(line: string): boolean {
	const tokens = line.trim().split(/\s+/).filter(Boolean);
	if (!tokens.length) return false;
	return tokens.every((t) => t.startsWith("#") && t.length > 1);
}

function tagsFromLine(line: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const token of line.trim().split(/\s+/)) {
		if (!token.startsWith("#") || token.length < 2) continue;
		const k = token.replace(/^#+/, "");
		if (!k || seen.has(k)) continue;
		seen.add(k);
		out.push(k);
	}
	return out;
}

const RE_SUMMARY_HEADING = /^#\s*内容总结(?:[:：]\s*(.*))?$/;
const RE_KEYWORD_LABEL = /^关键词(?:[:：]\s*(.*))?$/;

interface BlockRange {
	start: number;
	end: number;
}

function findWorkflowBlockRange(lines: string[]): BlockRange | null {
	for (let i = 0; i < lines.length; i++) {
		if (!RE_SUMMARY_HEADING.test(lines[i].trim())) continue;
		let end = i;
		let j = i + 1;
		while (j < lines.length && lines[j].trim() === "") j++;
		if (j < lines.length) {
			const lm = RE_KEYWORD_LABEL.exec(lines[j].trim());
			if (lm) {
				end = j;
				const rest = (lm[1] ?? "").trim();
				if (!rest) {
					let k = j + 1;
					while (k < lines.length && lines[k].trim() === "") k++;
					if (k < lines.length && isTagsOnlyLine(lines[k])) end = k;
				}
			}
		}
		return { start: i, end };
	}
	// 只有关键词、没有总结 H1 的块：只认正文开头的「关键词：」标签块，避免误伤正文里普通关键词行
	let lead = 0;
	while (lead < lines.length && lines[lead].trim() === "") lead++;
	if (lead < lines.length) {
		const lm = RE_KEYWORD_LABEL.exec(lines[lead].trim());
		if (lm) {
			const rest = (lm[1] ?? "").trim();
			if (rest && isTagsOnlyLine(rest)) return { start: lead, end: lead };
			if (!rest) {
				let k = lead + 1;
				while (k < lines.length && lines[k].trim() === "") k++;
				if (k < lines.length && isTagsOnlyLine(lines[k])) return { start: lead, end: k };
			}
		}
	}
	return null;
}

/** 读取文档首已有的内容总结块（用于二次打开模态时回填）。 */
export function readWorkflowHead(body: string): WorkflowHeadData {
	const lines = String(body ?? "").split("\n");
	for (let i = 0; i < lines.length; i++) {
		const hm = RE_SUMMARY_HEADING.exec(lines[i].trim());
		if (!hm) continue;
		const summary = (hm[1] ?? "").trim();
		let keywords: string[] = [];
		let j = i + 1;
		while (j < lines.length && lines[j].trim() === "") j++;
		if (j < lines.length) {
			const lm = RE_KEYWORD_LABEL.exec(lines[j].trim());
			if (lm) {
				const rest = (lm[1] ?? "").trim();
				if (rest) {
					keywords = isTagsOnlyLine(rest) ? tagsFromLine(rest) : [];
				} else {
					let k = j + 1;
					while (k < lines.length && lines[k].trim() === "") k++;
					if (k < lines.length && isTagsOnlyLine(lines[k])) keywords = tagsFromLine(lines[k]);
				}
			}
		}
		return { summary, keywords, found: true };
	}
	// 没有总结 H1 时，再认正文开头的「关键词：」标签块
	let lead = 0;
	while (lead < lines.length && lines[lead].trim() === "") lead++;
	if (lead < lines.length) {
		const lm = RE_KEYWORD_LABEL.exec(lines[lead].trim());
		if (lm) {
			const rest = (lm[1] ?? "").trim();
			if (rest && isTagsOnlyLine(rest)) return { summary: "", keywords: tagsFromLine(rest), found: true };
			if (!rest) {
				let k = lead + 1;
				while (k < lines.length && lines[k].trim() === "") k++;
				if (k < lines.length && isTagsOnlyLine(lines[k])) {
					return { summary: "", keywords: tagsFromLine(lines[k]), found: true };
				}
			}
		}
	}
	return { summary: "", keywords: [], found: false };
}

/** 生成块行（summary 为空且无关键词时返回空数组，表示应移除旧块）。 */
export function buildWorkflowHeadLines(summary: string, keywords: readonly string[]): string[] {
	const s = String(summary ?? "").replace(/\s+/g, " ").trim();
	const tags = normalizeKeywords(keywords);
	if (!s && !tags.length) return [];
	const lines: string[] = [];
	if (s) lines.push(`# ${WORKFLOW_SUMMARY_PREFIX}${s}`);
	if (tags.length) {
		if (lines.length) lines.push("");
		lines.push("关键词：");
		lines.push(tags.map((t) => `#${t}`).join(" "));
	}
	return lines;
}

/** 摘下旧内容总结块，返回剩余正文（用于字数统计与幂等替换）。 */
export function stripWorkflowHeadBlock(body: string): string {
	const text = String(body ?? "");
	const lines = text.split("\n");
	const range = findWorkflowBlockRange(lines);
	if (!range) return text;
	const rest = [...lines.slice(0, range.start), ...lines.slice(range.end + 1)];
	return rest.join("\n").replace(/^\n+/, "");
}

/**
 * 幂等写入正文首的内容总结块：
 *  - 已有块 → 原位替换；清空总结与关键词 → 移除旧块；
 *  - 无块 → 插到正文最前（frontmatter 之后）。原有正文与空行结构保留。
 */
export function upsertWorkflowHead(body: string, head: WorkflowHeadInput): string {
	const original = String(body ?? "");
	const lines = original.split("\n");
	const block = buildWorkflowHeadLines(head.summary, head.keywords);
	const range = findWorkflowBlockRange(lines);

	let restLines: string[];
	let insertAt: number;
	if (range) {
		restLines = [...lines.slice(0, range.start), ...lines.slice(range.end + 1)];
		insertAt = range.start;
		// 清掉新旧块交界的多余空行，统一由下面补一个空行
		while (insertAt < restLines.length && restLines[insertAt].trim() === "") restLines.splice(insertAt, 1);
		while (insertAt > 0 && restLines[insertAt - 1].trim() === "") {
			restLines.splice(insertAt - 1, 1);
			insertAt--;
		}
	} else {
		restLines = [...lines];
		insertAt = 0;
		while (restLines.length && restLines[0].trim() === "") restLines.shift();
	}

	const headPart = restLines.slice(0, insertAt).join("\n").replace(/^\n+|\n+$/g, "");
	const tailPart = restLines.slice(insertAt).join("\n").replace(/^\n+|\n+$/g, "");
	if (!block.length) {
		const parts = [headPart, tailPart].filter((p) => p.length > 0);
		if (!parts.length) return "";
		return parts.join("\n\n") + (original.endsWith("\n") ? "\n" : "");
	}
	const parts = [headPart, block.join("\n"), tailPart].filter((p) => p.length > 0);
	const hadTrail = original.endsWith("\n") || original === "";
	return parts.join("\n\n") + (hadTrail ? "\n" : "");
}

/** 在完整文件文本（含 frontmatter）里幂等写入内容总结块，frontmatter 原样保留。 */
export function upsertWorkflowContent(raw: string, head: WorkflowHeadInput): string {
	const { frontmatter, body } = splitFrontmatterText(raw);
	return frontmatter + upsertWorkflowHead(body, head);
}

/** 统计高亮块数量：`> [!highlight…]` callout 起始行，跳过代码围栏。 */
export function countHighlightBlocks(text: string): number {
	const lines = String(text ?? "").split(/\r?\n/);
	let count = 0;
	let fence: string | null = null;
	for (const raw of lines) {
		const t = raw.trim();
		const fm = /^(`{3,}|~{3,})/.exec(t);
		if (fm) {
			if (!fence) fence = fm[1][0];
			else if (t[0] === fence) fence = null;
			continue;
		}
		if (fence) continue;
		if (/^\s*>\s*(?:>\s*)*\[!highlight/i.test(raw)) count++;
	}
	return count;
}

/** 当前文件正文的字数（不含 frontmatter 与既有内容总结块）与高亮块数。 */
export function computeWorkflowStats(raw: string): { wordCount: number; highlightCount: number } {
	const { body } = splitFrontmatterText(raw);
	const cleanBody = stripFrontmatter(stripWorkflowHeadBlock(body));
	return {
		wordCount: countTextWords(cleanBody),
		highlightCount: countHighlightBlocks(body),
	};
}