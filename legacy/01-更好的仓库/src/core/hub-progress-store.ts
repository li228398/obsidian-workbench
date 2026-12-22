/**
 * 整理进度快照存储（与 hub-progress-trend.ts 配套）
 * ------------------------------------------------------------------
 * 单文件 JSON：`{ "points": ProgressPoint[] }`，同日覆盖，最多保留 180 天。
 * 只写本插件目录（manifest.dir 优先，回落 configDir/plugins/<id>），绝不碰其它插件。
 * 所有 IO 失败都吞掉并返回空/不写——中枢是锦上添花，不能因快照把界面带崩。
 */
import { normalizePath } from "obsidian";
import { swallow } from "./swallow";
import { pluginDir, WORKBENCH_PLUGIN_ID } from "./plugin-links";
import type { ProgressPoint } from "./hub-progress-trend";

const STORE_FILE = "hub-progress-history.json";
const MAX_POINTS = 180;

interface AdapterLike {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<string>;
	write(path: string, data: string): Promise<void>;
	mkdir(path: string): Promise<void>;
}

/**
 * 快照落在**本插件**目录：`<插件目录>/hub-progress-history.json`。
 * 2026-12-22 P0：合一后 `plugins.plugins["vault-changelog"]` 点是别名 facade（无 manifest），
 * `app.manifest` 在 Obsidian App 上也不存在 —— 旧写法必落到不存在的
 * `plugins/vault-changelog/` 目录，write 抛错被吞，趋势永远只有今天。
 * 改走 01 既有唯一权威 `pluginDir(app, WORKBENCH_PLUGIN_ID)`（优先 manifests.dir，移动端也准）。
 */
function storePath(app: any): string | null {
	const configDir = app?.vault?.configDir;
	if (typeof configDir !== "string" || !configDir) return null;
	const base = pluginDir(
		{ vault: { configDir }, plugins: { manifests: app?.plugins?.manifests } },
		WORKBENCH_PLUGIN_ID,
	);
	return normalizePath(`${base}/${STORE_FILE}`);
}

/** 读历史快照；任何失败返回 []（不伪造数据） */
export async function loadProgressHistory(app: any): Promise<ProgressPoint[]> {
	const adapter = app?.vault?.adapter as AdapterLike | undefined;
	const fp = storePath(app);
	if (!adapter || !fp) return [];
	try {
		if (!(await adapter.exists(fp))) return [];
		const raw = JSON.parse(await adapter.read(fp)) as any;
		const points = Array.isArray(raw?.points) ? raw.points : [];
		return points.filter((p: any) =>
			p && typeof p.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.day)
			&& typeof p.ratio === "number" && Number.isFinite(p.ratio),
		);
	} catch (e) {
		swallow("core/hub-progress-store:load", e);
		return [];
	}
}

/**
 * 写入今日快照（同日覆盖 + 裁剪到 180 天）。写失败静默，不影响调用方。
 * @returns 是否成功写入
 */
export async function saveTodaySnapshot(app: any, point: ProgressPoint): Promise<boolean> {
	const adapter = app?.vault?.adapter as AdapterLike | undefined;
	const fp = storePath(app);
	if (!adapter || !fp) return false;
	try {
		const existing = await loadProgressHistory(app);
		const filtered = existing.filter((p) => p.day !== point.day);
		filtered.push(point);
		filtered.sort((a, b) => a.day.localeCompare(b.day));
		const kept = filtered.slice(-MAX_POINTS);
		await adapter.write(fp, JSON.stringify({ points: kept }, null, 2));
		return true;
	} catch (e) {
		swallow("core/hub-progress-store:save", e);
		return false;
	}
}
