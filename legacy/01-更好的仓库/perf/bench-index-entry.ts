/**
 * 01 P1 大库性能 · 读取层基线（先量后改）
 *
 * 测三段，都不碰 DOM：
 *   ① 真库（vault 的 .repo-dashboard）：读 + 解析 + normalizeIndex 的耗时拆分；
 *   ② 合成 10k 文件（每个 6 个版本）：同一套读取，看线性放大后的量级；
 *   ③ IO 模型：给每次 adapter.read 加固定延迟（模拟移动端 / 网络库的每次读盘代价），
 *      对比「分片串行读」与「并发读」的墙钟——这是 P1 分片并发的收益来源。
 *
 * 用法（仓库根目录）：
 *   node perf/bundle-index.mjs
 *   node perf/out/index-bench.cjs --vault="D:\...\obsidian 笔记和高亮块测试库" --synth=10000 --latency=0.8
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { SnapshotStore } from "../src/backends/snapshot-store";
import {
	normalizeIndex,
	rebuildDailyStats,
	rebuildMonthIndex,
	type SnapshotIndex,
} from "../src/backends/snapshot-index";

export interface BenchLine {
	label: string;
	ms: number;
	detail: string;
}

function now(): number {
	return Number(process.hrtime.bigint()) / 1e6;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let READ_LATENCY = 0;

/** 只实现 loadIndex 用到的 exists / read / list，其余不实现，避免掩盖真实依赖 */
export function makeFsAdapter(root: string, latencyMs = 0): any {
	const abs = (p: string) => path.join(root, p);
	return {
		async exists(p: string) {
			return fs.existsSync(abs(p));
		},
		async read(p: string) {
			if (latencyMs > 0) await sleep(latencyMs);
			return fs.readFileSync(abs(p), "utf8");
		},
		async list(dir: string) {
			const full = abs(dir);
			if (!fs.existsSync(full)) return { files: [], folders: [] };
			const entries = fs.readdirSync(full, { withFileTypes: true });
			const files = entries
				.filter((e) => e.isFile())
				.map((e) => `${dir.replace(/\/$/, "")}/${e.name}`);
			const folders = entries
				.filter((e) => e.isDirectory())
				.map((e) => `${dir.replace(/\/$/, "")}/${e.name}`);
			return { files, folders };
		},
		async write(p: string, content: string) {
			fs.mkdirSync(path.dirname(abs(p)), { recursive: true });
			fs.writeFileSync(abs(p), content, "utf8");
		},
		async remove(p: string) {
			fs.rmSync(abs(p), { force: true });
		},
		async mkdir(p: string) {
			fs.mkdirSync(abs(p), { recursive: true });
		},
		async stat(p: string) {
			const s = fs.statSync(abs(p));
			return { size: s.size, ctime: s.ctimeMs, mtime: s.mtimeMs, type: "file" };
		},
		async rename(from: string, to: string) {
			fs.renameSync(abs(from), abs(to));
		},
	};
}

/** 分别计时：主索引 / 分片 / normalizeIndex / 派生索引 */
export async function measureRawRead(root: string, storageDir: string): Promise<BenchLine[]> {
	const lines: BenchLine[] = [];
	const adapter = makeFsAdapter(root, READ_LATENCY);

	const t0 = now();
	const mainRaw = await adapter.read(`${storageDir}/_index.json`);
	const main = JSON.parse(mainRaw);
	const tMain = now() - t0;

	const t1 = now();
	const merged: any = { ...main, files: {} };
	let buckets = 0;
	let bytes = Buffer.byteLength(mainRaw, "utf8");
	const listing = await adapter.list(`${storageDir}/files`);
	for (const full of listing.files) {
		if (!full.endsWith(".json")) continue;
		buckets++;
		const raw = await adapter.read(full);
		bytes += Buffer.byteLength(raw, "utf8");
		const bucket = JSON.parse(raw);
		if (bucket?.files) Object.assign(merged.files, bucket.files);
	}
	const tShardsSerial = now() - t1;

	const t2 = now();
	const normIndex = normalizeIndex(merged);
	const tNorm = now() - t2;

	const t3 = now();
	rebuildDailyStats(normIndex);
	const tStats = now() - t3;

	const t4 = now();
	rebuildMonthIndex(normIndex);
	const tMonth = now() - t4;

	const fileCount = Object.keys(normIndex.files).length;
	const verCount = Object.values(normIndex.files).reduce((n, e) => n + e.versions.length, 0);

	lines.push({ label: "主索引读+解析", ms: tMain, detail: `${(bytes / 1024).toFixed(0)}KB 总计` });
	lines.push({ label: "分片串行读+解析", ms: tShardsSerial, detail: `${buckets} 个桶` });
	lines.push({ label: "normalizeIndex", ms: tNorm, detail: `${fileCount} 文件 / ${verCount} 版本` });
	lines.push({ label: "rebuildDailyStats", ms: tStats, detail: `${Object.keys(normIndex.dailyStats).length} 天` });
	lines.push({ label: "rebuildMonthIndex", ms: tMonth, detail: `${Object.keys(normIndex.monthIndex).length} 个月` });

	// 并发读：同一批分片，Promise.all 墙钟
	const adapter2 = makeFsAdapter(root, READ_LATENCY);
	const t5 = now();
	const results = await Promise.all(
		listing.files
			.filter((f) => f.endsWith(".json"))
			.map((f) => adapter2.read(f).then((raw) => JSON.parse(raw))),
	);
	const tShardsParallel = now() - t5;
	void results;
	lines.push({ label: "分片并发读+解析", ms: tShardsParallel, detail: `${buckets} 个桶（Promise.all）` });

	// 真实入口（整段 loadIndex：含 normalizeIndex）
	const adapter3 = makeFsAdapter(root, READ_LATENCY);
	const t6 = now();
	const loaded = await new SnapshotStore(adapter3, storageDir, false).loadIndex();
	const tLoad = now() - t6;
	lines.push({
		label: "**loadIndex 实测**",
		ms: tLoad,
		detail: `${Object.keys(loaded.files).length} 文件`,
	});

	// 切日口径：从按月索引取一天，模拟「切日期」的读取路径
	const months = Object.keys(normIndex.monthIndex);
	const month = months[months.length - 1] ?? "";
	const bucket = normIndex.monthIndex[month] ?? [];
	const sampleDay = bucket[0]?.timestamp.slice(0, 10) ?? "";
	const t7 = now();
	let dayCount = 0;
	for (let i = 0; i < bucket.length; i++) {
		if (bucket[i].timestamp.slice(0, 10) === sampleDay) dayCount++;
	}
	const tDay = now() - t7;
	lines.push({ label: "切日读一天（月桶扫描）", ms: tDay, detail: `${month} · ${bucket.length} 条 → ${dayCount} 条` });

	return lines;
}

/** 合成 count 个文件 × versionsPer 个版本，写成一套分片到目录 */
export function synthStore(root: string, storageDir: string, count: number, versionsPer: number): SnapshotIndex {
	const index: SnapshotIndex = normalizeIndex({});
	const days = ["2026-11-01", "2026-11-15", "2026-11-30", "2026-12-01", "2026-12-05", "2026-12-07"];
	for (let i = 0; i < count; i++) {
		const p = `note-${String(i % 40).padStart(2, "0")}/笔记-${i}.md`;
		const versions = [];
		for (let v = 0; v < versionsPer; v++) {
			const day = days[v % days.length];
			versions.push({
				ref: `r${i}-${v}`,
				timestamp: `${day}T10:${String(v * 7).padStart(2, "0")}:00.000Z`,
				addedLines: v === 0 ? 10 : 1,
				removedLines: v === 0 ? 0 : 1,
				words: 300 + v,
				status: v === 0 ? "added" : "modified",
				netWords: v === 0 ? 300 : 1,
				blob: `snap-${i}-${v}.txt`,
				versionNo: v + 1,
			});
		}
		index.files[p] = {
			path: p,
			createdAt: `${days[0]}T10:00:00.000Z`,
			currentStatus: "modified",
			deleted: false,
			versions: versions as any,
			maxVersionNo: versionsPer,
		};
	}
	rebuildDailyStats(index);
	rebuildMonthIndex(index);

	const dir = path.join(root, storageDir);
	fs.mkdirSync(path.join(dir, "files"), { recursive: true });
	const buckets: Record<string, Record<string, unknown>> = {};
	for (const [p, entry] of Object.entries(index.files)) {
		let h = 0;
		for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) >>> 0;
		const name = `f${String(h % 256).padStart(3, "0")}`;
		(buckets[name] ??= {})[p] = entry;
	}
	for (const [name, files] of Object.entries(buckets)) {
		fs.writeFileSync(path.join(dir, "files", `${name}.json`), JSON.stringify({ files }), "utf8");
	}
	const mainOnly: any = { ...index };
	delete mainOnly.files;
	fs.writeFileSync(path.join(dir, "_index.json"), JSON.stringify(mainOnly), "utf8");
	return index;
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const vault = args.find((a) => a.startsWith("--vault="))?.slice(8);
	const storage = args.find((a) => a.startsWith("--storage="))?.slice(10) || ".repo-dashboard";
	const synthCount = Number(args.find((a) => a.startsWith("--synth="))?.slice(8) || 10000);
	const blobCount = Number(args.find((a) => a.startsWith("--blob="))?.slice(7) || 0);
	READ_LATENCY = Number(args.find((a) => a.startsWith("--latency="))?.slice(10) || 0);

	const print = (title: string, lines: BenchLine[]) => {
		console.log(`\n=== ${title} ===`);
		for (const l of lines) {
			console.log(`${l.label.padEnd(22, " ")} ${l.ms.toFixed(1).padStart(8)} ms   ${l.detail}`);
		}
	};

	console.log(`每次 adapter.read 追加延迟：${READ_LATENCY} ms`);
	if (vault && fs.existsSync(path.join(vault, storage))) {
		print(`真库：${vault}`, await measureRawRead(vault, storage));
	}

	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vc-bench-"));
	const dataDir = path.join(tmp, "data");
	synthStore(dataDir, storage, synthCount, 6);
	print(`合成 ${synthCount} 文件 × 6 版本`, await measureRawRead(dataDir, storage));

	// 首次全量基线：每个文件写一个 blob，扫描结束又整批回收 —— 量一下这笔 IO 的真实代价
	if (blobCount > 0) {
		const blobRoot = path.join(tmp, "blob");
		const store = new SnapshotStore(makeFsAdapter(blobRoot), storage, false);
		const content = "基线正文示例\n".repeat(220); // ≈4KB，接近真实笔记
		const tWrite = now();
		for (let i = 0; i < blobCount; i++) await store.writeBlob(`b${i}`, content);
		const tWriteDone = now() - tWrite;
		const tRemove = now();
		for (let i = 0; i < blobCount; i++) await store.removeBlob(`b${i}.txt`);
		const tRemoveDone = now() - tRemove;
		print(`blob 写/删 ${blobCount} 个（每个 ≈4KB，无并发）`, [
			{ label: "writeBlob 串行", ms: tWriteDone, detail: `${(tWriteDone / blobCount).toFixed(2)} ms/个` },
			{ label: "removeBlob 串行", ms: tRemoveDone, detail: `${(tRemoveDone / blobCount).toFixed(2)} ms/个` },
			{
				label: "合计（写+删）",
				ms: tWriteDone + tRemoveDone,
				detail: `按 10k 文件外推 ≈ ${((tWriteDone + tRemoveDone) / blobCount * 10000 / 1000).toFixed(1)}s`,
			},
		]);
	}

	fs.rmSync(tmp, { recursive: true, force: true });
}

if (require.main === module) void main();
