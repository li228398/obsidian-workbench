/**
 * 书籍分类（按 frontmatter 属性分组）——纯函数核心，不依赖 Obsidian，可在 tests 下直接跑。
 *
 * 设计要点（2026-10-10）：
 *  - **属性本身兼作「这是书」的标记**：笔记没有该属性 = 不是书 → 完全不收录
 *    （这样就不需要再额外加一个「是书籍」的属性）。
 *  - 属性值就是分类：`书籍: 联邦` → 归入「联邦」；`书籍: [欧盟, 联邦]` → 两个组各出现一次（多值）。
 *  - 有属性但值为空 → 归入「未分类」组。
 *  - 只做分组与排序，不读盘、不算字数（字数由视图层用 mtime 缓存补齐）。
 */

/** 「有属性但没值」的分组键（不参与真实分类名冲突，用不可见分隔符降低撞名概率）。 */
export const UNCATEGORIZED_KEY = "\x00uncategorized\x00";
export const UNCATEGORIZED_LABEL = "未分类";

/** 一本书（视图层从 vault + metadataCache 抽取后的精简视图）。 */
export interface BookRecord {
	path: string;
	/** 文件名（不含 .md），用于两行制的上行。 */
	name: string;
	/** 最近修改时间戳（ms），用于第二行的日期。 */
	mtime: number;
	/** 评分（0 = 无评分，第二行不显示）。 */
	rating: number;
	/** 归一后的分类值（去重、trim）；空数组 = 未分类。 */
	categories: string[];
	/** 该分类值在原笔记里是否多值（用于打「跨类」标记）。 */
	multi: boolean;
	/** 该书的整篇字数；undefined = 还没统计出来（视图显示 …）。 */
	words?: number;
	/** 正文预览文本（去 frontmatter / 开头标题行，取前几行拼接）；undefined = 还没统计出来。 */
	preview?: string;
}

export interface BookCategoryGroup {
	/** 分组键：真实分类值，或未分类的 UNCATEGORIZED_KEY。 */
	key: string;
	/** 展示名：真实分类值，或「未分类」。 */
	label: string;
	books: BookRecord[];
	uncategorized: boolean;
}

/**
 * 从 frontmatter 里取分类属性。
 * @returns hasProp：是否含有该属性（false = 不是书，不收录）
 *          values：分类值数组（已 trim / 去重 / 去空）
 */
export function readCategoryValues(
	frontmatter: unknown,
	propName: string,
): { hasProp: boolean; values: string[] } {
	if (!frontmatter || typeof frontmatter !== "object" || !propName) {
		return { hasProp: false, values: [] };
	}
	const fm = frontmatter as Record<string, unknown>;
	if (!(propName in fm)) return { hasProp: false, values: [] };
	const raw = fm[propName];
	if (raw === null || raw === undefined) return { hasProp: true, values: [] };
	const list = Array.isArray(raw) ? raw : [raw];
	const values: string[] = [];
	for (const v of list) {
		const s = typeof v === "string" ? v.trim() : String(v ?? "").trim();
		if (s && !values.includes(s)) values.push(s);
	}
	return { hasProp: true, values };
}

/** 「没写合集属性 / 值为空」的兜底桶标签（恒排最后）。 */
export const UNCOLLECTED_LABEL = "未归入合集";

/**
 * 取「合集」属性值（2026-10-30）。
 *
 * 与类别**语义不同**，必须分清：
 *  - 类别属性兼作"这是书"的标记（没有该属性 = 不收录）；
 *  - 合集只是聚合维度：没写合集的书仍然显示在书库里，只是归到「未归入合集」。
 * 所以这里**不看 hasProp**，只取值；值同样支持数组（一篇可属多个合集）。
 */
export function readCollectionValues(frontmatter: unknown, propName: string): string[] {
	if (!propName) return [];
	return readCategoryValues(frontmatter, propName).values;
}

/** 取评分：只认数字，>0 才有效；缺失/非数字/<=0 一律返回 0（第二行不显示）。 */
export function readRating(frontmatter: unknown): number {
	if (!frontmatter || typeof frontmatter !== "object") return 0;
	const fm = frontmatter as Record<string, unknown>;
	const raw = fm["评分"] ?? fm["rating"];
	const n = typeof raw === "number" ? raw : Number(raw);
	if (!Number.isFinite(n) || n <= 0) return 0;
	return n;
}

/**
 * 按分类分组：多值各归一组（同一本会出现在多个组里，符合「跨类」语义），
 * 有属性无值 → 未分类组。
 */
export function groupBooksByCategory(books: BookRecord[]): BookCategoryGroup[] {
	const map = new Map<string, BookRecord[]>();
	for (const b of books) {
		const cats = b.categories.length > 0 ? b.categories : [UNCATEGORIZED_KEY];
		for (const c of cats) {
			const arr = map.get(c) ?? [];
			arr.push(b);
			map.set(c, arr);
		}
	}
	const groups: BookCategoryGroup[] = [...map.entries()].map(([key, list]) => ({
		key,
		label: key === UNCATEGORIZED_KEY ? UNCATEGORIZED_LABEL : key,
		books: list,
		uncategorized: key === UNCATEGORIZED_KEY,
	}));
	// 未分类永远排在最后（它是兜底桶，不该抢占真实分类的注意力）
	groups.sort((a, b) => {
		if (a.uncategorized !== b.uncategorized) return a.uncategorized ? 1 : -1;
		const byCount = b.books.length - a.books.length;
		if (byCount !== 0) return byCount;
		return a.label.localeCompare(b.label, "zh");
	});
	return groups;
}

/** 组内排序：按最近修改时间降序（第二行显示的就是这个日期，排序与显示口径一致）。 */
export function sortBooksByMtimeDesc(books: BookRecord[]): BookRecord[] {
	return [...books].sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name, "zh"));
}

/** 日期显示：YYYY-MM-DD（本地时区）。 */
export function formatMtime(mtime: number): string {
	const d = new Date(mtime);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/**
 * 取正文预览文本：跳过开头的标题行（# …）与空行，取其后前 `maxLines` 个非空行拼成一段。
 * 用于「按分类」书籍列表的行2 预览；实际可见行数由视图层按设置用 CSS 截断（2–5 行）。
 * 入参是已去 frontmatter 的正文（调用方用 stripFrontmatter 处理）。
 * 与字数统计口径解耦：这里不数数，只取前几行，开销极小。
 */
export function extractBookPreview(body: string, maxLines = 8): string {
	const out: string[] = [];
	let started = false;
	for (const raw of body.split("\n")) {
		const line = raw.trim();
		if (!line) continue;
		// 开头连续的标题行不计入预览（书名已在行1 显示，避免重复）
		if (!started) {
			if (/^#{1,6}\s+/.test(line)) continue;
			started = true;
		}
		out.push(line);
		if (out.length >= maxLines) break;
	}
	return out.join(" ");
}
