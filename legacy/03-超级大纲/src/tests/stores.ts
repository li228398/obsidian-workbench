/**
 * 数据文件 store 的单元测试：错误日志（error-log.ts）与作者收藏（author-favorites.ts）。
 *
 * 这两个类都 import "obsidian"，故 run-tests.mjs 把 obsidian 别名到 tests/sim/_obsidian_stub.ts，
 * 用内存 adapter 跑真实代码路径。
 *
 * 覆盖的是 2026-10-25 第 2/3 轮机器审查的四条口径里属于"日志 / 收藏"的部分：
 *   · 条数上限与单条长度 clamp（日志不会把文件撑爆）
 *   · 脏数据逐条容错（坏一条不该整份报废）
 *   · 原子写：正常写完不残留 tmp；写盘中断留下的 tmp 下次启动必须被清掉
 *   · 主文件损坏 / 缺失时从 .bak 恢复（收藏是用户资产，不能静默变空）
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { ErrorLogStore } from "../error-log";
import { AuthorFavoriteStore } from "../author-favorites";

const DIR = "plugins/x";
const FAV = `${DIR}/author-favorites.json`;
const LOG = `${DIR}/error-log.json`;

/** 内存 adapter：支持 exists/read/write/remove/rename/mkdir/list */
function makeAdapter(seed: Record<string, string> = {}) {
	const files = new Map<string, string>(Object.entries(seed));
	const dirs = new Set<string>();
	const adapter = {
		async exists(p: string) {
			return files.has(p) || dirs.has(p) || [...files.keys()].some((k) => k.startsWith(p + "/"));
		},
		async read(p: string) {
			const v = files.get(p);
			if (v === undefined) throw new Error("ENOENT " + p);
			return v;
		},
		async write(p: string, content: string) {
			files.set(p, content);
		},
		async remove(p: string) {
			files.delete(p);
		},
		async rename(p: string, to: string) {
			const v = files.get(p);
			if (v !== undefined) {
				files.set(to, v);
				files.delete(p);
			}
		},
		async mkdir(p: string) {
			dirs.add(p);
		},
		async list(p: string) {
			return { files: [...files.keys()].filter((k) => k.startsWith(p + "/")), folders: [] };
		},
	};
	const app = { vault: { adapter, configDir: "/.obsidian" } } as any;
	const manifest = { id: "x", dir: DIR } as any;
	return { app, manifest, files };
}

// ===================== 作者收藏 =====================

test("收藏：新增保持先后顺序、可切换、写盘格式与版本正确", async () => {
	const { app, manifest, files } = makeAdapter();
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();

	store.add("甲");
	store.add("乙");
	store.add("甲"); // 重复添加不改变顺序
	assert.deepEqual(store.list(), ["甲", "乙"]);
	assert.equal(store.count, 2);

	assert.equal(store.toggle("甲"), false);
	assert.deepEqual(store.list(), ["乙"]);
	assert.equal(store.toggle("丙"), true);

	await store.saveNow();
	const disk = JSON.parse(files.get(FAV)!);
	assert.equal(disk.version, 1);
	assert.deepEqual(disk.authors, ["乙", "丙"]);
	assert.equal([...files.keys()].filter((k) => k.endsWith(".tmp")).length, 0, "正常写完不得残留 tmp");
});

test("收藏：兼容裸数组格式，脏项（非字符串/空串/重复）逐条丢弃", async () => {
	const { app, manifest } = makeAdapter({
		[FAV]: JSON.stringify([" 甲 ", "甲", "", 42, null, "乙"]),
	});
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();
	assert.deepEqual(store.list(), ["甲", "乙"]);
});

test("收藏：主文件损坏但 .bak 完好 → 从备份恢复，并把主文件重写成合法 JSON", async () => {
	const { app, manifest, files } = makeAdapter({
		[FAV]: "{ 这不是 JSON",
		[`${FAV}.bak`]: JSON.stringify({ version: 1, authors: ["甲", "乙"] }),
	});
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();

	assert.deepEqual(store.list(), ["甲", "乙"]);
	const main = JSON.parse(files.get(FAV)!);
	assert.deepEqual(main.authors, ["甲", "乙"], "恢复后必须把主文件顶回合法内容");
	assert.ok(
		[...files.keys()].some((k) => /\.corrupted-.*\.json$/.test(k)),
		"损坏的原文件要另存为 .corrupted-* 副本，便于人工找回",
	);
});

test("收藏：主文件缺失但 .bak 还在 → 恢复而不是当空收藏（原子写中断场景）", async () => {
	const { app, manifest, files } = makeAdapter({
		[`${FAV}.bak`]: JSON.stringify({ version: 1, authors: ["甲"] }),
	});
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();

	assert.deepEqual(store.list(), ["甲"]);
	assert.ok(files.has(FAV), "恢复后主文件应被重建");
});

test("收藏：主文件与 .bak 都不可用 → 空收藏且不抛错", async () => {
	const { app, manifest } = makeAdapter({ [FAV]: "坏", [`${FAV}.bak`]: "也坏" });
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();
	assert.deepEqual(store.list(), []);
});

test("收藏：启动时清理原子写中断残留的 tmp（只清自己的）", async () => {
	const { app, manifest, files } = makeAdapter({
		[FAV]: JSON.stringify({ version: 1, authors: [] }),
		[`${FAV}.ab12cd.tmp`]: "{}",
		[`${FAV}.zz99yy.tmp`]: "{}",
		[`${DIR}/error-log.json.keep.tmp`]: "别的文件的 tmp 不能动",
	});
	const store = new AuthorFavoriteStore(app, manifest);
	await store.load();

	assert.equal(files.has(`${FAV}.ab12cd.tmp`), false);
	assert.equal(files.has(`${FAV}.zz99yy.tmp`), false);
	assert.equal(files.has(`${DIR}/error-log.json.keep.tmp`), true);
	assert.deepEqual(store.list(), []);
});

// ===================== 错误日志 =====================

test("日志：新条目在前，超过上限 300 条裁最旧的", async () => {
	const { app, manifest } = makeAdapter();
	const log = new ErrorLogStore(app, manifest);
	await log.load();

	for (let i = 0; i < 305; i++) log.add("info", `第 ${i} 条`);
	assert.equal(log.getCount(), 300);
	assert.equal(log.getAll()[0].message, "第 304 条", "最新一条必须在最前");
	assert.equal(log.getAll()[299].message, "第 5 条", "被裁掉的是最旧的 5 条");
});

test("日志：单条 message / detail 超长必须 clamp（防一次异常撑爆文件）", async () => {
	const { app, manifest } = makeAdapter();
	const log = new ErrorLogStore(app, manifest);
	await log.load();

	log.add("error", "M".repeat(3000), "D".repeat(9000));
	const e = log.getAll()[0];
	assert.ok(e.message.length <= 2000 + "…（已截断）".length, "message 必须被截断");
	assert.ok(e.message.endsWith("…（已截断）"));
	assert.ok(e.detail!.length <= 4000 + "…（已截断）".length, "detail 必须被截断");
});

test("日志：脏数据逐条容错——非法 level 降级 info、缺 ts 记 0、非对象跳过", async () => {
	const { app, manifest } = makeAdapter({
		[LOG]: JSON.stringify({
			version: 1,
			entries: [
				{ id: "a", ts: 1000, time: "t", level: "fatal", message: "未知等级" },
				{ id: "", ts: "NaN", level: "warn", message: "缺 ts" },
				null,
				"字符串条目",
				{ level: "error", message: "无 id 无 ts" },
			],
		}),
	});
	const log = new ErrorLogStore(app, manifest);
	await log.load();

	const all = log.getAll();
	assert.equal(all.length, 3, "非对象条目应被丢弃");
	assert.equal(all[0].level, "info");
	assert.equal(all[1].level, "warn");
	assert.equal(all[1].ts, 0);
	assert.ok(all[1].id.length > 0, "缺 id 必须补一个");
	assert.equal(all[2].level, "error");
});

test("日志：整份文件损坏 → 回退为空日志，不抛错", async () => {
	const { app, manifest } = makeAdapter({ [LOG]: "{坏掉" });
	const log = new ErrorLogStore(app, manifest);
	await log.load();
	assert.equal(log.getCount(), 0);
});

test("日志：主文件损坏但 .bak 可用 → 用备份而不是清空", async () => {
	const { app, manifest } = makeAdapter({
		[LOG]: "{坏掉",
		[`${LOG}.bak`]: JSON.stringify({
			version: 1,
			entries: [{ id: "x", ts: 1, time: "t", level: "error", message: "备份里的错误" }],
		}),
	});
	const log = new ErrorLogStore(app, manifest);
	await log.load();
	assert.equal(log.getCount(), 1);
	assert.equal(log.getAll()[0].message, "备份里的错误");
});

test("日志：写盘原子且不残留 tmp；clear 后落盘为空", async () => {
	const { app, manifest, files } = makeAdapter();
	const log = new ErrorLogStore(app, manifest);
	await log.load();
	log.add("error", "一");
	log.add("warn", "二");
	await log.saveNow();

	const disk = JSON.parse(files.get(LOG)!);
	assert.equal(disk.version, 1);
	assert.deepEqual(
		disk.entries.map((e: any) => e.message),
		["二", "一"],
	);
	assert.equal([...files.keys()].filter((k) => k.endsWith(".tmp")).length, 0);

	log.clear();
	await log.saveNow();
	assert.deepEqual(JSON.parse(files.get(LOG)!).entries, []);
});

test("日志：启动时清理残留 tmp", async () => {
	const { app, manifest, files } = makeAdapter({
		[LOG]: JSON.stringify({ version: 1, entries: [] }),
		[`${LOG}.aa11bb.tmp`]: "{}",
	});
	const log = new ErrorLogStore(app, manifest);
	await log.load();
	assert.equal(files.has(`${LOG}.aa11bb.tmp`), false);
	assert.equal(log.getCount(), 0);
});
