// 反向创作中心 · 纯函数核心（2026-12-17）
// 对象模型：素材块 clip（外部参考）+ 产出 artifact（回复/文章/回流，可标为模板）。
// 全部派生关系（hash / 相似度 / 句级 diff / 去重簇 / 复用排序）都是可重建的纯函数，不删原文。

export type ReverseKind = "clip" | "artifact";
export type ReverseSource = "web" | "chat" | "book" | "self" | "note" | "paste";

/** 引用式作品的一条来源：库内笔记（可带标题锚点）或素材库块；只存指针不复制正文 */
export interface ReverseSourceRef {
	kind: "note" | "clip";
	/** kind=note 时的库内相对路径 */
	path?: string;
	/** 可选锚点：#标题 或 ^块id */
	anchor?: string;
	/** kind=clip 时的素材块 id */
	blockId?: string;
	/** 仅用于列表展示的名称，可重算 */
	label?: string;
}

export interface ReverseBlock {
	id: string;
	kind: ReverseKind;
	text: string;
	source?: ReverseSource;
	title?: string;
	url?: string;
	platform?: string;
	tags: string[];
	createdAt: string;
	lastUsedAt?: string;
	/** 复用次数：clip=被复制/插入；artifact=被复制/引用 */
	useCount: number;
	isTemplate?: boolean;
	/** 作为模板被复制派生的次数 */
	templateUseCount?: number;
	/** 草稿：还没写完或还没决定是否采用；仍可继续编辑，完成后转作品 */
	isDraft?: boolean;
	/** 豁免重复/查重：我自己的作品允许与素材或其它作品高度相似，不参与重复簇提醒 */
	exemptFromDup?: boolean;
	/** 引用式作品：有序来源列表（只存引用，正文由来源实时/按需重生成到 Markdown 渲染笔记） */
	composition?: ReverseSourceRef[];
	/** 渲染作品在库内的相对路径（可被 Obsidian 全文搜索命中） */
	renderPath?: string;
	/** 上次生成时来源内容的指纹，用于提示「来源有更新」 */
	sourceStamp?: string;
}

/** 渲染作品 frontmatter 的查重豁免标记：大纲索引/重复片段检测据此跳过 */
export const REVERSE_EXEMPT_FLAG = "workbench-rc-exempt";

/** 从库内 Markdown 中按锚点提取正文；anchor 为空取整篇（去 frontmatter）。 */
export function extractNoteExcerpt(markdown: string, anchor?: string): string {
	const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
	if (!anchor) return body;
	const lines = body.split(/\r?\n/);
	if (anchor.startsWith("#")) {
		const target = anchor.slice(1).trim();
		const idx = lines.findIndex((line) => {
			const m = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
			return !!m && m[2].trim() === target;
		});
		if (idx < 0) return body;
		const head = /^(#{1,6})\s+/.exec(lines[idx]);
		const level = head ? head[1].length : 1;
		const out: string[] = [lines[idx]];
		for (let i = idx + 1; i < lines.length; i += 1) {
			const m = /^(#{1,6})\s+/.exec(lines[i]);
			if (m && m[1].length <= level) break;
			out.push(lines[i]);
		}
		return out.join("\n").trim();
	}
	if (anchor.startsWith("^")) {
		const id = anchor.slice(1).trim();
		const idx = lines.findIndex((line) => new RegExp(`\\^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`).test(line));
		if (idx < 0) return body;
		let start = idx;
		while (start > 0 && lines[start - 1].trim() !== "") start -= 1;
		let end = idx;
		while (end + 1 < lines.length && lines[end + 1].trim() !== "") end += 1;
		const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const keep = lines.slice();
		keep[idx] = keep[idx].replace(new RegExp(`\\s*\\^${escaped}\\s*$`), "");
		return keep
			.slice(start, end + 1)
			.join("\n")
			.trim();
	}
	return body;
}

/** 生成引用式渲染作品的 Markdown：真实纯文本正文（可被搜索）+ 不打扰阅读的豁免/来源元数据。 */
export function composeWorkMarkdown(
	title: string,
	refs: ReverseSourceRef[],
	sections: Array<{ label: string; text: string }>,
): string {
	const sourceLinks = refs
		.filter((r) => r.kind === "note" && r.path)
		.map((r) => {
			const link = r.path!.replace(/\.md$/i, "");
			return `  - "[[${link}${r.anchor && r.anchor.startsWith("#") ? r.anchor : ""}]]"`;
		});
	const fm = [
		"---",
		`${REVERSE_EXEMPT_FLAG}: true`,
		`workbench-rc-title: ${JSON.stringify(title)}`,
		...(sourceLinks.length ? ["rc-sources:", ...sourceLinks] : []),
		"---",
		"",
	].join("\n");
	const body = sections
		.map((s) => s.text.trim())
		.filter(Boolean)
		.join("\n\n");
	return `${fm}${body}\n`;
}

/** 文件名安全化：去掉 Obsidian/Windows 不允许的字符，空标题回落时间戳。 */
export function safeWorkFileName(title: string): string {
	const cleaned = title.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim();
	return (cleaned || `未命名作品-${Date.now().toString(36)}`).slice(0, 80);
}

/** 渲染作品是否带查重豁免 frontmatter（供大纲索引等外部模块跳过）。 */
export function isReverseExemptFrontmatter(fm: Record<string, unknown> | undefined | null): boolean {
	if (!fm) return false;
	const v = fm[REVERSE_EXEMPT_FLAG];
	return v === true || v === "true";
}

export interface ReverseData {
	version: 1;
	blocks: ReverseBlock[];
}

export interface ReverseDiff {
	kept: string[];
	removed: string[];
	added: string[];
	/** 句级重合度 0~1（2*重合句数 / (原句数+新句数)） */
	similarity: number;
}

export interface DuplicateGroup {
	primaryId: string;
	memberIds: string[];
	relation: "exact" | "near";
	/** 组内与主块的最低相似度（exact 为 1） */
	minSimilarity: number;
}

export function emptyReverseData(): ReverseData {
	return { version: 1, blocks: [] };
}

/** 规范化：NFKC 全半角统一、空白折叠、去尾部标点并小写（仅用于判重，不改原文） */
export function normalizeText(input: string): string {
	return input
		.normalize("NFKC")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[，。！？；：、,.!?;:]+$/g, "")
		.toLowerCase();
}

/** 轻量稳定内容 hash（djb2，32 位 hex）—— 足够做精确判重键，不承担密码学用途 */
export function contentHash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i += 1) {
		h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
	}
	return h.toString(16).padStart(8, "0");
}

export function sentenceSplit(text: string): string[] {
	return text
		.split(/[。！？!?；;\n]+/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

function bigrams(normalized: string): Set<string> {
	const set = new Set<string>();
	if (normalized.length <= 1) {
		if (normalized) set.add(normalized);
		return set;
	}
	for (let i = 0; i < normalized.length - 1; i += 1) set.add(normalized.slice(i, i + 2));
	return set;
}

/** 字面子序列重合（≤400 字启用）：处理中文单字增删/替换，避免二元组对短句改写过于苛刻 */
function lcsRatio(na: string, nb: string): number {
	const m = na.length;
	const n = nb.length;
	if (m === 0 || n === 0 || m > 400 || n > 400) return 0;
	let prev = new Uint16Array(n + 1);
	let cur = new Uint16Array(n + 1);
	for (let i = 1; i <= m; i += 1) {
		for (let j = 1; j <= n; j += 1) {
			cur[j] = na[i - 1] === nb[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
		}
		[prev, cur] = [cur, prev];
		cur.fill(0);
	}
	return prev[n] / Math.max(m, n);
}

/** 字面相似度：字符二元组 Jaccard 与子序列重合取较大者（0~1），规范化后相同直接 1 */
export function similarity(a: string, b: string): number {
	const na = normalizeText(a);
	const nb = normalizeText(b);
	if (!na || !nb) return 0;
	if (na === nb) return 1;
	const ba = bigrams(na);
	const bb = bigrams(nb);
	let inter = 0;
	for (const g of ba) if (bb.has(g)) inter += 1;
	const union = ba.size + bb.size - inter;
	const jaccard = union <= 0 ? 0 : inter / union;
	return Math.max(jaccard, lcsRatio(na, nb));
}

/** 句级 diff：保留 / 删除 / 新增 + 重合度（低相似句记为改写：原句进 removed，新句进 added） */
export function diffVersions(baseText: string, nextText: string, matchThreshold = 0.7): ReverseDiff {
	const base = sentenceSplit(baseText);
	const next = sentenceSplit(nextText);
	const usedBase = new Set<number>();
	const kept: string[] = [];
	const added: string[] = [];
	for (const s of next) {
		let hit = -1;
		for (let i = 0; i < base.length; i += 1) {
			if (usedBase.has(i)) continue;
			if (similarity(s, base[i]) >= matchThreshold) {
				hit = i;
				break;
			}
		}
		if (hit >= 0) {
			usedBase.add(hit);
			kept.push(s);
		} else {
			added.push(s);
		}
	}
	const removed: string[] = base.filter((_, i) => !usedBase.has(i));
	const total = base.length + next.length;
	const similarityScore = total <= 0 ? 0 : (2 * kept.length) / total;
	return { kept, removed, added, similarity: Math.round(similarityScore * 100) / 100 };
}

export function duplicateHash(block: Pick<ReverseBlock, "text">): string {
	return contentHash(normalizeText(block.text));
}

/** 精确相同（规范化 hash 一致）→ 同簇；近似（相似度 ≥ 阈值）→ 并查集聚合，不自动删任何块 */
export function groupDuplicateBlocks(blocks: ReverseBlock[], threshold = 0.72): DuplicateGroup[] {
	// 用户明确豁免的作品（如从库里素材反写的成稿）不参与重复簇，避免被误报为重复片段/大纲
	const scoped = blocks.filter((b) => !b.exemptFromDup);
	const n = scoped.length;
	if (n < 2) return [];
	const parent = Array.from({ length: n }, (_, i) => i);
	const find = (x: number): number => {
		let cur = x;
		while (parent[cur] !== cur) {
			parent[cur] = parent[parent[cur]];
			cur = parent[cur];
		}
		return cur;
	};
	const union = (a: number, b: number): void => {
		const ra = find(a);
		const rb = find(b);
		if (ra !== rb) parent[rb] = ra;
	};
	const hashes = scoped.map((b) => duplicateHash(b));
	const links: Array<{ a: number; b: number; sim: number; exact: boolean }> = [];
	for (let i = 0; i < n; i += 1) {
		for (let j = i + 1; j < n; j += 1) {
			if (hashes[i] === hashes[j]) {
				union(i, j);
				links.push({ a: i, b: j, sim: 1, exact: true });
				continue;
			}
			const sim = similarity(scoped[i].text, scoped[j].text);
			if (sim >= threshold) {
				union(i, j);
				links.push({ a: i, b: j, sim, exact: false });
			}
		}
	}
	const buckets = new Map<number, number[]>();
	for (let i = 0; i < n; i += 1) {
		const root = find(i);
		const list = buckets.get(root) ?? [];
		list.push(i);
		buckets.set(root, list);
	}
	const groups: DuplicateGroup[] = [];
	for (const list of buckets.values()) {
		if (list.length < 2) continue;
		// 主块选复用最多 / 最早创建的
		const sorted = [...list].sort((x, y) => {
			const bx = scoped[x];
			const by = scoped[y];
			if ((by.useCount ?? 0) !== (bx.useCount ?? 0)) return (by.useCount ?? 0) - (bx.useCount ?? 0);
			return bx.createdAt.localeCompare(by.createdAt);
		});
		const primaryIdx = sorted[0];
		let minSim = 1;
		let allExact = true;
		for (const link of links) {
			if (!list.includes(link.a) || !list.includes(link.b)) continue;
			if (!link.exact) allExact = false;
			const sim = link.a === primaryIdx || link.b === primaryIdx ? link.sim : link.sim;
			if (!link.exact && sim < minSim) minSim = sim;
		}
		groups.push({
			primaryId: scoped[primaryIdx].id,
			memberIds: sorted.slice(1).map((i) => scoped[i].id),
			relation: allExact ? "exact" : "near",
			minSimilarity: allExact ? 1 : Math.round(minSim * 100) / 100,
		});
	}
	return groups;
}

/** 合并重复簇成员到主块：复用次数累计为复用证据，移除副本（可逆操作由视图给撤销提示，不在这里做） */
export function mergeDuplicateGroup(data: ReverseData, group: DuplicateGroup): ReverseData {
	const primary = data.blocks.find((b) => b.id === group.primaryId);
	if (!primary) return data;
	const memberSet = new Set(group.memberIds);
	let useCount = primary.useCount;
	let templateUseCount = primary.templateUseCount ?? 0;
	for (const b of data.blocks) {
		if (!memberSet.has(b.id)) continue;
		useCount += b.useCount;
		templateUseCount += b.templateUseCount ?? 0;
	}
	const merged: ReverseBlock = {
		...primary,
		useCount,
		...(primary.templateUseCount !== undefined || templateUseCount > 0 ? { templateUseCount } : {}),
	};
	return {
		version: 1,
		blocks: data.blocks.filter((b) => b.id === primary.id || !memberSet.has(b.id)).map((b) => (b.id === primary.id ? merged : b)),
	};
}

/** 复用排序分：直接用 > 模板派生 > 仅采集 */
export function reuseScore(block: ReverseBlock): number {
	return (block.useCount ?? 0) * 3 + (block.templateUseCount ?? 0) * 2 + (block.isTemplate ? 1 : 0);
}

/** 按复用热度排序（同分取最近使用/创建时间较新者） */
export function rankByReuse(blocks: ReverseBlock[]): ReverseBlock[] {
	return [...blocks].sort((a, b) => {
		const diff = reuseScore(b) - reuseScore(a);
		if (diff !== 0) return diff;
		return (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt);
	});
}

/** 为产出找最相近的素材块（Top N 来源候选） */
export function findSourceCandidates(
	artifactText: string,
	clips: ReverseBlock[],
	limit = 3,
): Array<{ block: ReverseBlock; similarity: number; diff: ReverseDiff }> {
	return clips
		.map((block) => ({
			block,
			similarity: similarity(artifactText, block.text),
			diff: diffVersions(block.text, artifactText),
		}))
		.sort((a, b) => b.similarity - a.similarity)
		.slice(0, limit);
}