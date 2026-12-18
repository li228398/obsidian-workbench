/**
 * 字数口径的**唯一实现**（合一仓 · 2026-12-15 字数口径统一）
 * ------------------------------------------------------------------
 * 历史沿革：三插件时代每仓一份 `word-count-core`（原样复制三处、算法一字不动），
 * 合一后三份拷贝 + core/data/headings 各自为政。本文件收编为唯一实现：
 *   - `modules/changelog/ports/01/utils/word-count-core.ts`      → 薄壳 re-export（调用点不动）
 *   - `modules/knowledge/ports/02/utils/wordCountCore.ts`        → 薄壳 re-export
 *   - `modules/outline/ports/03/word-count-core.ts`              → 薄壳 re-export
 *   - `core/data/headings.ts` 的 countWords                       → 委托本文件
 * 等值由 `src/tests/word-count-unity.test.ts` 机检（含与 ui/components fmtCount 的实现比对）。
 *
 * 口径定义（2026-12-15 拍板，一处定义）：
 *   1. 计数算法：中文 `[\u4e00-\u9fa5]` 字符数 + 英文 `\b\w+\b` 词数（含数字串），
 *      混合 = 两者相加（避免全英文笔记显示 0 字）。算法一字不动，沿用 2026-11-16 定稿。
 *   2. 预处理（笔记字数场景）：剥 YAML frontmatter 再数（属性面板元数据不是文章内容）；
 *      代码块保留计数。场景特例（写作台剥代码块/链接语法、callout 剥元信息、inbox 剥标记）
 *      是各适配层 2026-11-16 既定约定，计数仍走本文件，不算口径分裂。
 *   3. 数据源（笔记/文件夹/全库字数）：唯一真值 = ExplorerWordScanner 扫描缓存，
 *      经本文件的 registry 同步口子（true-words）供同步调用面读取；
 *      未扫描命中不到时各调用面按自己的兜底降级（估算/0），扫描完自动归真值。
 *   4. 显示格式：short 档 = fmtWordCount（与 ui/components.ts 的 fmtCount 同款：
 *      <1000 原样 / <1w X.XXk / ≥1w X.XXw，小数去尾零）；full 档 = toLocaleString 全量。
 */

// ── 计数算法（唯一实现） ──────────────────────────────────────────

/** 中文字符数 */
export function countChineseChars(text: string): number {
	const matches = text.match(/[一-龥]/g);
	return matches ? matches.length : 0;
}

/** 英文单词数 */
export function countEnglishWords(text: string): number {
	const matches = text.match(/\b\w+\b/g);
	return matches ? matches.length : 0;
}

/**
 * 按口径取字数。`mode` 只有两档，与设置项 `wordCountMode` 一致。
 *
 * 不做混合口径：那是 `countTextWords` 的职责（用于「量级」展示，不用于分节统计）。
 */
export function countWords(text: string, mode: "chinese" | "english"): number {
	return mode === "english" ? countEnglishWords(text) : countChineseChars(text);
}

/**
 * 估算一段正文的「篇幅」：中文字符数 + 英文单词数。
 *
 * 为什么不直接用 countWords：中英混排时只算一种会严重低估（一篇几乎全英文的笔记
 * 在「中文」口径下会显示 0 字，用户会以为插件坏了）。
 */
export function countTextWords(text: string): number {
	return countChineseChars(text) + countEnglishWords(text);
}

/**
 * 字数显示唯一口径（2026-12-18 用户统一要求）：
 *  - 不足 1000：完整数字（如 999 / 0）
 *  - [1000, 10000)：k 单位，最多两位小数（向上折算，1523 → 1.53k）
 *  - >= 10000：w 单位，最多两位小数（1503500 → 150.35w）
 * 尾零去掉，不留 "1.20k" 这类冗余。
 */
export function formatWordCount(n: number): string {
	return fmtWordCount(n);
}

// ── 预处理（笔记字数场景唯一口径） ────────────────────────────────

/** 剥 YAML frontmatter（只认文件开头的 --- 块）。笔记字数 = 正文字数。 */
export function stripFrontmatter(text: string): string {
	if (!text.startsWith("---")) return text;
	const end = text.indexOf("\n---", 3);
	if (end < 0) return text;
	return text.slice(text.indexOf("\n", end + 1) + 1);
}

// ── 显示格式（与 ui/components.ts fmtCount 同款，等值机检） ──────

/**
 * 字数自适应缩写：
 *  - < 1000：原样（如 999）
 *  - [1000, 1w)：X.XXk（两位小数，去尾零），如 2560 → 2.56k
 *  - >= 1w：X.XXw（两位小数，去尾零），如 10000 → 1w
 * 负数保留负号。
 */
export function fmtWordCount(n: number): string {
	const sign = n < 0 ? "-" : "";
	const abs = Math.abs(Number.isFinite(n) ? n : 0);
	if (abs < 1000) return sign + String(Math.round(abs));
	if (abs < 10000) {
		const v = Math.ceil(abs / 10) / 100;
		return sign + v.toFixed(2).replace(/\.?0+$/, "") + "k";
	}
	const v = Math.ceil(abs / 100) / 100;
	return sign + v.toFixed(2).replace(/\.?0+$/, "") + "w";
}

// ── 真字数 registry（数据源唯一口子） ────────────────────────────
// 由 changelog/host/explorer.ts 在扫描器 loadCache / scanAll / 增量更新后同步；
// 同步调用面（如 reading-status.getNoteWordCount）在这里拿真字数，
// 未命中返回 null 交给调用方降级，不在这儿伪造数字。

const trueWords = new Map<string, number>();

/** 全量同步（loadCache / scanAll 后调用）。 */
export function syncTrueWords(all: ReadonlyMap<string, number>): void {
	trueWords.clear();
	for (const [k, v] of all) trueWords.set(k, v);
}

/** 单文件更新（编辑增量后调用）。 */
export function setTrueWords(path: string, words: number): void {
	trueWords.set(path, words);
}

/** 单文件移除（删除/重命名旧路径后调用）。 */
export function removeTrueWords(path: string): void {
	trueWords.delete(path);
}

/** 取真字数：已扫描 → 数字；未扫描 → null（调用方自行降级）。 */
export function getTrueWords(path: string): number | null {
	const v = trueWords.get(path);
	return v === undefined ? null : v;
}
