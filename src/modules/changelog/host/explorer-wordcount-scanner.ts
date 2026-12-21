import { normalizePath, type App, type TFile } from "obsidian";
import { countTextWords, stripFrontmatter } from "../../../core/util/word-count.ts";
import { changelogCachePath, legacyChangelogPath } from "../../../core/paths/changelog-cache.ts";
import { swallow } from "../ports/01/core/swallow";

/**
 * 真字数扫描器（对标 novel-word-count 的做法）。
 * - 首次全库扫一遍数真字数；之后只重算 mtime 变化的文件（增量）。
 * - 结果缓存到 `cache/changelog/explorer-wordcount.v2.json`（兼容读旧 `.repo-dashboard` 路径），重启只读盘。
 * - 只读不改文件，报错静默跳过。
 * - 写盘走 tmp→rename 原子写 + 1s 去抖；空结果绝不覆盖已有缓存（vault 未就绪时防清空）。
 */

const CACHE_FILE = "explorer-wordcount.v2.json";
const SAVE_DEBOUNCE_MS = 1000;

interface CacheEntry {
	w: number;
	m: number;
}

export class ExplorerWordScanner {
	private entries = new Map<string, CacheEntry>();
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private dirty = false;
	private saveChain: Promise<void> = Promise.resolve();

	constructor(private app: App) {}

	private cachePaths(): string[] {
		return [
			normalizePath(changelogCachePath(CACHE_FILE)),
			normalizePath(legacyChangelogPath(CACHE_FILE)),
			normalizePath(changelogCachePath("explorer-wordcount.json")),
			normalizePath(legacyChangelogPath("explorer-wordcount.json")),
		];
	}

	private ingest(raw: string): number {
		const obj = JSON.parse(raw) as Record<string, CacheEntry>;
		let n = 0;
		for (const [k, v] of Object.entries(obj ?? {})) {
			if (!v || typeof v.w !== "number" || typeof v.m !== "number") continue;
			this.entries.set(k, { w: v.w, m: v.m });
			n++;
		}
		return n;
	}

	async loadCache(): Promise<void> {
		for (const path of this.cachePaths()) {
			try {
				const raw = await this.app.vault.adapter.read(path);
				if (!raw || raw.trim() === "{}") continue;
				if (this.ingest(raw) > 0) return;
			} catch (e) {
				/* 无此缓存，继续尝试兼容路径 / 首次全量扫 */
				swallow('core/explorer-wordcount:silent', e)
			}
		}
	}

	getMap(): Map<string, number> {
		const out = new Map<string, number>();
		for (const [k, v] of this.entries) out.set(k, v.w);
		return out;
	}

	get(path: string): number {
		return this.entries.get(path)?.w ?? 0;
	}

	async scanAll(onProgress?: (done: number, total: number) => void): Promise<number> {
		const files = this.app.vault.getFiles().filter((f): f is TFile => f.extension === "md");
		const total = files.length;
		// vault 尚未就绪（0 篇）：绝不能拿空结果覆盖磁盘缓存
		if (total === 0) return 0;
		let i = 0;
		let done = 0;
		let changed = false;
		const worker = async (): Promise<void> => {
			for (;;) {
				const idx = i++;
				if (idx >= files.length) return;
				const f = files[idx];
				const cached = this.entries.get(f.path);
				if (cached && cached.m === f.stat.mtime) {
					done++;
					onProgress?.(done, total);
					continue;
				}
				try {
					const content = await this.app.vault.cachedRead(f);
					this.entries.set(f.path, { w: countTextWords(stripFrontmatter(content)), m: f.stat.mtime });
					changed = true;
				} catch (e) {
					/* 读取失败：跳过，不写缓存 */
					swallow('core/explorer-wordcount:silent', e)
				}
				done++;
				onProgress?.(done, total);
			}
		};
		await Promise.all(Array.from({ length: 8 }, () => worker()));
		// 清理已从 vault 删除的条目（只在拿到有效文件列表后）
		for (const key of [...this.entries.keys()]) {
			if (!files.some((f) => f.path === key)) {
				this.entries.delete(key);
				changed = true;
			}
		}
		if (changed) await this.flush();
		return total;
	}

	async updateOne(path: string, content: string, mtime: number): Promise<void> {
		this.entries.set(path, { w: countTextWords(stripFrontmatter(content)), m: mtime });
		this.scheduleSave();
	}

	remove(path: string): void {
		if (this.entries.delete(path)) this.scheduleSave();
	}

	/** 去抖写盘（1s）：编辑期间不反复整份写缓存。 */
	private scheduleSave(): void {
		this.dirty = true;
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			this.saveTimer = null;
			void this.flush();
		}, SAVE_DEBOUNCE_MS);
	}

	/** 立即落盘：串行 + 原子写；空表不覆盖已有磁盘缓存。 */
	async flush(): Promise<void> {
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (!this.dirty) return;
		if (this.entries.size === 0) {
			this.dirty = false;
			return;
		}
		this.dirty = false;
		const obj: Record<string, CacheEntry> = {};
		for (const [k, v] of this.entries) obj[k] = v;
		const data = JSON.stringify(obj);
		this.saveChain = this.saveChain
			.then(async () => {
				const path = normalizePath(changelogCachePath(CACHE_FILE));
				const tmp = `${path}.tmp`;
				try {
					await this.app.vault.adapter.write(tmp, data);
					try {
						if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
					} catch (e) {
						swallow('core/explorer-wordcount:silent', e)
					}
					await this.app.vault.adapter.rename(tmp, path);
				} catch (e) {
					/* 缓存写失败不致命，回退直接写 */
					try {
						await this.app.vault.adapter.write(path, data);
					} catch (e2) {
						swallow('core/explorer-wordcount:silent', e2)
					}
					swallow('core/explorer-wordcount:silent', e)
				}
			})
			.catch((e) => {
				swallow('core/explorer-wordcount:silent', e)
			});
		await this.saveChain;
	}
}