// 01「更好的仓库」缓存根（M3-44）
// ------------------------------------------------------------------
// 背景：01 的历史缓存全堆在 vault 根的 `.repo-dashboard/`。测试库实测 20+ 文件约 11MB
// （search-cache 8.9MB / fragment-index 710KB / 事件与索引若干），和笔记平铺在同一层：
// 看不出哪些可删、库根永远不干净、卸载插件也带不走。02/03 在 B3 已迁进插件目录
// （`cache/knowledge` / `cache/outline`），01 是最后一块。
//
// 为什么用「模块级可变根」而不是给每个函数加参数：
//   01 是冻结镜像层（`ports/01` 与原仓逐字节对齐、有 ports.test 守门），20+ 处路径常量
//   散在 core / ui / views / 甚至 03 的桥里。逐处加 `configDir` 参数要同时改签名与全部调用点，
//   而缓存根在一次插件生命周期内只有一个值 —— 启动时由装配根写一次即可。
//   这是个显式取舍：见 `setChangelogCacheDir` 的注释，别处别再造第二份。
//
// 路径形态是 **vault 相对**（`<configDir>/plugins/<id>/cache/changelog`）。
// 01 全链路走 `app.vault.adapter`，相对路径是它唯一承认的形式。

import { PLUGIN_ID } from "../identity.ts";

/** 缓存子目录名：与 02 的 `knowledge`、03 的 `outline` 对齐，模块各占一节。 */
export const CHANGELOG_CACHE_MODULE = "changelog";

/** 旧缓存根（vault 根）。只留给「一次性搬迁」与搬迁前的兼容读取。 */
export const LEGACY_STORAGE_DIR = ".repo-dashboard";

/**
 * 旧根里**不搬**的顶层层级（实测 803 文件 / 12.15MB，其中 729 个不该跟过来）：
 *  - `snapshots/`（477 个）`files/`（252 个）—— 01 旧快照后端的数据。合一版 `changeSource = null`，
 *    这两处既不读也不写；跟迁只是把 1.6MB 死数据换个地方，且会让 onload 多跑 700 次 adapter IPC。
 *  - `exports/` —— 用户导出产物（可见结果），不是缓存，留在原处不动。
 * 其余（events / fragment-index / search-cache / chronicle / reading-sessions / 各 *-cache.json）
 * 都是当前代码真在读写的，必须跟迁，否则首启表现为「历史全空」。
 */
// · `usage.json` 是「笔记被打开」的用户状态（C-04），迁到 `data/changelog/`，不混进 cache。
export const CHANGELOG_CACHE_LEGACY_EXCLUDE = ["snapshots", "files", "exports", "usage.json"];

/**
 * 旧根里**要搬的子目录**（显式列举，不靠 `adapter.list().folders` 探测）。
 * 原因：`list()` 返回的 folders 在 Windows 上给的是绝对路径，按它递归会拿到不存在的路径、
 * 静默失败 —— 实测首轮只搬了根文件、三个目录一个没动。这里把答案写死，源结构本来就是已知的。
 * 三个目录都是单层（chronicle 按月、reading-sessions 按日、search-cache 单文件）。
 */
export const CHANGELOG_CACHE_LEGACY_DIRS = ["chronicle", "reading-sessions", "search-cache"];

const DEFAULT_CONFIG_DIR = ".obsidian";

let cacheDir: string | null = null;
let dataDir: string | null = null;

/** 当前缓存根（vault 相对，无尾斜杠）。装配根没写值时用默认 `.obsidian` 兜底。 */
export function changelogCacheDir(): string {
  return cacheDir ?? `${DEFAULT_CONFIG_DIR}/plugins/${PLUGIN_ID}/cache/${CHANGELOG_CACHE_MODULE}`;
}

/** 拼一个缓存文件路径。只吃文件名 / 相对子路径，别传绝对路径。 */
export function changelogCachePath(name: string): string {
  return `${changelogCacheDir()}/${name.replace(/^[\\/]+/, "")}`;
}

/** 旧根下的同名路径（搬迁未完成时的回退读取用）。 */
export function legacyChangelogPath(name: string): string {
  return `${LEGACY_STORAGE_DIR}/${name.replace(/^[\\/]+/, "")}`;
}

/** 01 用户状态根（2026-12-21 · C-04）：`<插件目录>/data/changelog`，与可重建 cache 分离。 */
export function changelogDataDir(): string {
  if (dataDir) return dataDir;
  const cache = changelogCacheDir();
  if (cache.endsWith("/cache/changelog")) return cache.slice(0, -"/cache/changelog".length) + "/data/changelog";
  return `${DEFAULT_CONFIG_DIR}/plugins/${PLUGIN_ID}/data/changelog`;
}

/** 拼一个用户状态文件路径（如 usage.json / saved-search.json）。 */
export function changelogDataPath(name: string): string {
  return `${changelogDataDir()}/${name.replace(/^[\\/]+/, "")}`;
}

/**
 * 由装配根（`main.ts` onload）写入真实 `configDir`。
 * 只该被调用一次；再调会覆盖，但不会清空旧数据（搬迁是另一件事，见 `migrate/changelog-cache.ts`）。
 */
export function setChangelogCacheDir(dir: string): void {
  const normalized = dir.trim().replace(/[\\/]+$/, "");
  if (normalized) {
    cacheDir = normalized;
    dataDir = normalized.endsWith("/cache/changelog")
      ? normalized.slice(0, -"/cache/changelog".length) + "/data/changelog"
      : null;
  }
}

/** 复位到默认根。给单测与热重载用，业务代码不该调。 */
export function resetChangelogCacheDir(): void {
  cacheDir = null;
  dataDir = null;
}
