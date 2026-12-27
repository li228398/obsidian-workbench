import { changelogCachePath } from "../../../../../core/paths/changelog-cache.ts";

// 「库内概况」（全库逐篇判重）的落盘缓存 —— 纯函数，不依赖 obsidian，可单测。
// ------------------------------------------------------------------
// 为什么要有它（用户 2026-10-14 拍板）：
//   这个页签以前只有**会话内缓存**。重启 Obsidian 后第一次点进「本文档 › 库内概况」，
//   仍然要把全库正文逐篇过一遍（800 篇约 2–4 秒，还会一直刷进度文字）。
//   改成照 `fragment-index.json` 的样子落盘后：**重启后第一次也是秒开**。
//
// 体积纪律：**只存「哪些文档内部有重复」的计数**（路径 + 组数 + 处数），不存正文、不存指纹。
//   一个命中篇目 ≈ 80 字节，1000 篇也就 80KB —— 和 fragment-index 那种存全部片段的不是一个量级。
//
// 失效判定（sig）：**逐篇路径 + mtime + size 的 64 位指纹** + 判重口径（阈值 / 双链 / 忽略清单）。
//   · 任一文件被编辑 / 改名 / 增删 → 文件表指纹变 → 命中失效 → 老实重扫（不会因总和抵消而误命中）；
//   · 改「最小长度」「双链是否参与」「忽略清单」→ 后几项变。
//   全部来自内存里的 TFile.path/stat，**零额外 IO**（不 stat、不读正文）。

/** 落盘位置：插件目录 `cache/changelog/`（M3-44；旧 `.repo-dashboard/` 存量由 onload 搬入）。 */
export const vaultDupCachePath = (): string => changelogCachePath("doc-dup-cache.json");

/**
 * 落盘格式版本：结构一变就作废旧缓存，避免读到错位数据。
 * v1 = 首版（2026-10-14）；v2 = 签名加入路径清单 + 逐文件指纹（2026-12-27）。
 */
export const VAULT_DUP_CACHE_VERSION = 2;

/** 一个「内部有重复」的文档（只存计数，正文由视图现读）。 */
export interface VaultDupCacheEntry {
	path: string;
	/** 重复组数 */
	groups: number;
	/** 重复处数（各组 occurrences 数之和） */
	occ: number;
}

/** 落盘形态。 */
export interface VaultDupCache {
	version: number;
	/** 失效签名，见文件头说明 */
	sig: string;
	/** 本次参与扫描的文件数（展示「全库 N 篇」） */
	total: number;
	hits: VaultDupCacheEntry[];
}

/** 命中篇目数上限：防病态库把内存 / 磁盘吃满（真有 5000 篇内部重复的库，保留组数最多的那些）。 */
export const VAULT_DUP_CACHE_MAX_HITS = 5000;

export interface VaultDupSignatureInput {
	/** 参与扫描的文件（按路径 + mtime + size 逐篇入指纹；path 缺省时退回旧求和口径，便于旧调用兼容） */
	files: ReadonlyArray<{ path?: string; mtime: number; size: number }>;
	minLength: number;
	ignoreLinks: boolean;
	/** 标题行是否不参与判重（默认 true）；口径必须进签名，否则开关一翻会命中过期缓存 */
	ignoreHeadings?: boolean;
	/** 已忽略的片段指纹（顺序无关：内部会先排序） */
	ignored: readonly string[];
}

/** FNV-1a 32 位：把任意短串压成指纹（用于忽略清单与文件表，合并成 64 位抗碰撞）。 */
function fnv32(s: string, seed = 0x811c9dc5): number {
	let h = seed >>> 0;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h >>> 0;
}

function fingerprintIgnored(list: readonly string[]): string {
	if (!list.length) return "0";
	const sorted = [...list].sort();
	const s = sorted.join("\u0001");
	return `${sorted.length}.${fnv32(s).toString(16)}.${fnv32(s, 0x9e3779b9).toString(16)}`;
}

/**
 * 逐篇文件指纹：路径 + mtime + size 排序后入双 32 位哈希。
 * 相比「只求 mtime / size 总和」可防止：文件改名（路径变、和不变）、以及两篇改动量互相抵消。
 */
function fingerprintFiles(files: VaultDupSignatureInput["files"]): string {
	const rows = files
		.map((f) => {
			const p = typeof f.path === "string" ? f.path : "";
			return `${p}\u0000${Math.round(Number(f.mtime) || 0)}\u0000${Math.round(Number(f.size) || 0)}`;
		})
		.sort();
	const s = rows.join("\u0002");
	return `${rows.length}.${fnv32(s).toString(16)}.${fnv32(s, 0x9e3779b9).toString(16)}`;
}

/** 算失效签名。纯内存计算，可放心每次渲染都调。 */
export function vaultDupSignature(input: VaultDupSignatureInput): string {
	return [
		input.files.length,
		fingerprintFiles(input.files),
		Math.floor(input.minLength),
		input.ignoreLinks ? "ignore-links" : "keep-links",
		input.ignoreHeadings === false ? "keep-headings" : "ignore-headings",
		fingerprintIgnored(input.ignored),
	].join("|");
}

/** 上限裁剪：按组数 / 处数保留最严重的那些（排序与视图列表一致，保证「留下来的就是用户最想看的」）。 */
export function trimVaultDupHits(hits: VaultDupCacheEntry[]): VaultDupCacheEntry[] {
	if (hits.length <= VAULT_DUP_CACHE_MAX_HITS) return hits;
	return [...hits]
		.sort((a, b) => b.groups - a.groups || b.occ - a.occ || a.path.localeCompare(b.path))
		.slice(0, VAULT_DUP_CACHE_MAX_HITS);
}

export function encodeVaultDupCache(cache: VaultDupCache): string {
	const out: VaultDupCache = { ...cache, version: VAULT_DUP_CACHE_VERSION };
	return JSON.stringify(out);
}

/**
 * 解析落盘缓存。**任何不对劲都返回 null**（版本不符 / JSON 坏 / 结构缺项），
 * 调用方一律退回「老老实实全量扫描」——缓存只是加速，绝不能因为坏缓存显示错结果。
 */
export function parseVaultDupCache(raw: string | null | undefined): VaultDupCache | null {
	if (!raw) return null;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!data || typeof data !== "object") return null;
	const d = data as Record<string, unknown>;
	if (d.version !== VAULT_DUP_CACHE_VERSION) return null;
	if (typeof d.sig !== "string" || !d.sig) return null;
	if (typeof d.total !== "number" || !Number.isFinite(d.total)) return null;
	if (!Array.isArray(d.hits)) return null;
	const hits: VaultDupCacheEntry[] = [];
	for (const item of d.hits) {
		if (!item || typeof item !== "object") continue;
		const h = item as Record<string, unknown>;
		if (typeof h.path !== "string" || !h.path) continue;
		if (typeof h.groups !== "number" || typeof h.occ !== "number") continue;
		hits.push({ path: h.path, groups: h.groups, occ: h.occ });
	}
	return { version: VAULT_DUP_CACHE_VERSION, sig: d.sig, total: d.total, hits };
}

/** 缓存是否仍适用于当前库状态（签名一致即可复用；dirty 由调用方另行把关）。 */
export function vaultDupCacheMatches(cache: VaultDupCache | null, sig: string): boolean {
	return !!cache && cache.sig === sig;
}
