/**
 * P1（2026-12-07）：首次全量基线的 blob 不落盘。
 *
 * 背景：旧行为给每个文件写一份基线 blob，扫描结束 pruneRedundantBaselines 又整批回收；
 * 实测 10k 库纯 IO 约 35s，写的是一个马上被删的文件。
 * 这里锁三件事：
 *  ① autoPruneBaselines 开启时，基线版本 blob 为空（没写盘）；
 *  ② 扫描结束后 prune 把条目标记 recovered、当日统计回退到 0（与旧行为终态一致）；
 *  ③ 关闭自动回收时仍照旧写 blob（不改变用户选择）。
 */
import { SnapshotBackend } from "../backends/snapshot-backend";
import { TFile } from "obsidian";

function memAdapter(files: Map<string, string>) {
	/** 目录存在性：文件 Map 里只有文件，目录要靠「有没有以它开头的子路径」推断 */
	const isDir = (p: string) => {
		const prefix = p.endsWith("/") ? p : p + "/";
		for (const k of files.keys()) if (k.startsWith(prefix)) return true;
		return false;
	};
	return {
		exists: async (p: string) => files.has(p) || isDir(p),
		read: async (p: string) => {
			const v = files.get(p);
			if (v === undefined) throw new Error("not found: " + p);
			return v;
		},
		write: async (p: string, c: string) => {
			files.set(p, c);
		},
		writeBinary: async (p: string) => {
			files.set(p, "BIN");
		},
		readBinary: async () => new ArrayBuffer(0),
		remove: async (p: string) => {
			files.delete(p);
		},
		mkdir: async () => {},
		rmdir: async () => {},
		list: async (dir: string) => {
			const prefix = dir.endsWith("/") ? dir : dir + "/";
			const out: string[] = [];
			for (const k of files.keys()) {
				if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) out.push(k);
			}
			return { files: out, folders: [] };
		},
		stat: async (p: string) => {
			const v = files.get(p);
			if (v === undefined) throw new Error("not found: " + p);
			return { size: v.length, ctime: 0, mtime: 1000, type: "file" };
		},
		copy: async () => {},
		rename: async (from: string, to: string) => {
			const v = files.get(from);
			if (v !== undefined) {
				files.delete(from);
				files.set(to, v);
			}
		},
		getFullPath: async () => "",
		getPath: () => "",
		append: async () => {},
		basePath: "",
		vaultext: null,
	} as any;
}

function makeApp(store: Map<string, string>) {
	const adapter = memAdapter(store);
	const mdPaths = [...store.keys()].filter((p) => p.endsWith(".md"));
	return {
		vault: {
			adapter,
			getFiles: () =>
				mdPaths.map((p) => Object.assign(new TFile(), { path: p, extension: "md" })),
			getAbstractFileByPath: () => null,
			modify: async () => {},
		},
		metadataCache: { getFileCache: () => null },
	} as any;
}

function makeSettings(overrides: Record<string, unknown> = {}) {
	return {
		storageDir: ".repo-dashboard",
		compressSnapshots: false,
		ignoreFolders: [],
		trackExtensions: ["md"],
		excludedTags: [],
		baselineMode: "scan",
		autoPruneBaselines: true,
		maxSnapshots: 50,
		recentKeepDays: 30,
		dailyVersionSoftCap: 50,
		...overrides,
	} as any;
}

describe("P1 首次基线不写 blob", () => {
	it("autoPruneBaselines 开启：基线 blob 为空，prune 后 recovered + 当日统计回退为 0", async () => {
		const store = new Map<string, string>([
			["a.md", "# 甲"],
			["b.md", "# 乙"],
			["c.md", "# 丙"],
		]);
		const backend = new SnapshotBackend(makeApp(store), makeSettings());
		await backend.ensureBaseline();

		// 没有任何快照 blob 落盘（.txt / .gz 都不该出现）
		const blobs = [...store.keys()].filter((k) => k.includes("/snapshots/"));
		expect(blobs.filter((k) => !k.includes("_orphans"))).toEqual([]);

		const idx = await (backend as any).store.loadIndex();
		expect(Object.keys(idx.files).length).toBe(3);
		for (const entry of Object.values(idx.files) as any[]) {
			expect(entry.versions.length).toBe(1);
			expect(entry.versions[0].status).toBe("added");
			expect(entry.versions[0].blob).toBe("");
			// prune 之后与旧行为终态一致：已回收，不再尝试还原
			expect(entry.versions[0].recovered).toBe(true);
		}
		// 基线导入不计入「当日新增」（旧行为写完再回收也是这个终态）
		const stat = Object.values(idx.dailyStats)[0] as any;
		expect(stat.added).toBe(0);
		expect(stat.totalChanges).toBe(0);
		// 元数据仍在：历史起点、字数可用于后续 diff
		expect(idx.files["a.md"].versions[0].words).toBeGreaterThan(0);
	});

	it("autoPruneBaselines 关闭：仍照旧写 blob（尊重用户选择）", async () => {
		const store = new Map<string, string>([["a.md", "# 甲"]]);
		const backend = new SnapshotBackend(
			makeApp(store),
			makeSettings({ autoPruneBaselines: false }),
		);
		await backend.ensureBaseline();

		const blobs = [...store.keys()].filter(
			(k) => k.includes("/snapshots/") && !k.includes("_orphans"),
		);
		expect(blobs.length).toBe(1);
		const idx = await (backend as any).store.loadIndex();
		expect(idx.files["a.md"].versions[0].blob).not.toBe("");
		expect(idx.files["a.md"].versions[0].recovered).toBeUndefined();
	});
});
