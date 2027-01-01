// 「从旧插件一键导入」的发现与读取件（P6-4）。
// ------------------------------------------------------------------
// 旧三插件各自还在 `.obsidian/plugins/<dir>/data.json` 里存着用户配置与界面状态。
// 合一后这些不会自动搬进来——本件负责**发现**三份旧 data.json 并**读**成快照，
// 交给 `plan.ts` 的 buildPlan/compose 拼成新的 SettingsData，再由设置库并入当前配置。
//
// 只读：本件不写任何文件。发现按 manifest 的 `id` 匹配（旧插件目录名可能被改，
// 但 id 稳定），比写死目录名健壮。三插件 id 见 legacy/*/manifest.json。
// 边界：只读取旧 data.json 供设置/界面状态迁移；旧 02 高亮块的大块数据（高亮块缓存、
// 扫描记录等）仍留在旧插件目录，不自动导入、不复制成假缓存，只在大块数据计数与 _legacy 留档里记账。

import type { LegacyPlugin } from "./classify.ts";

/** 旧插件 id → 归属插件编号（01 更好的仓库 / 02 高亮块 / 03 超级大纲） */
export const LEGACY_PLUGIN_IDS: Readonly<Record<string, LegacyPlugin>> = {
  "vault-changelog": "01",
  "obsidian-highlight-blocks": "02",
  "heading-duplicate-detector": "03",
};

export const LEGACY_DIR_LABEL: Readonly<Record<LegacyPlugin, string>> = {
  "01": "更好的仓库",
  "02": "高亮块",
  "03": "超级大纲",
};

/** 读旧 data.json 只需要这几个 adapter 口子（保持窄面，方便单测替身） */
export interface LegacyFsPort {
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  read(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
}

export interface LegacyReadResult {
  /** 读到并解析成功的快照（key = 插件编号） */
  snapshots: Partial<Record<LegacyPlugin, Record<string, unknown>>>;
  /** 没读到 / 解析失败的（用于如实汇报，不静默） */
  missing: string[];
}

/**
 * 扫 `<pluginsDir>` 下每个插件目录里的 manifest.json，按 `LEGACY_PLUGIN_IDS` 的 id 归类，
 * 找到每个旧插件的 `data.json` 路径。目录名任意，只认 manifest id。
 */
export async function discoverLegacyDataFiles(
  fs: LegacyFsPort,
  pluginsDir: string,
): Promise<{ paths: Partial<Record<LegacyPlugin, string>>; missing: LegacyPlugin[] }> {
  const paths: Partial<Record<LegacyPlugin, string>> = {};
  let folders: string[] = [];
  try {
    const listing = await fs.list(pluginsDir);
    folders = listing.folders ?? [];
  } catch {
    /* 插件目录都列不出来，当作一份都没装 */
  }

  for (const folder of folders) {
    const manifestPath = `${folder}/manifest.json`;
    if (!(await fs.exists(manifestPath).catch(() => false))) continue;
    let id = "";
    try {
      const manifest = JSON.parse(await fs.read(manifestPath)) as { id?: string };
      id = typeof manifest?.id === "string" ? manifest.id : "";
    } catch {
      continue;
    }
    const plugin = LEGACY_PLUGIN_IDS[id];
    if (!plugin) continue;
    const dataPath = `${folder}/data.json`;
    if (await fs.exists(dataPath).catch(() => false)) paths[plugin] = dataPath;
  }

  const missing = (["01", "02", "03"] as LegacyPlugin[]).filter((p) => !paths[p]);
  return { paths, missing };
}

/** 读三份旧 data.json 成快照；缺失/解析失败进 missing，不抛错。 */
export async function readLegacySnapshots(fs: LegacyFsPort, pluginsDir: string): Promise<LegacyReadResult> {
  const { paths } = await discoverLegacyDataFiles(fs, pluginsDir);
  const snapshots: LegacyReadResult["snapshots"] = {};
  const missing: string[] = [];

  for (const plugin of ["01", "02", "03"] as LegacyPlugin[]) {
    const path = paths[plugin];
    if (!path) {
      missing.push(`${LEGACY_DIR_LABEL[plugin]}（未找到旧插件或 data.json）`);
      continue;
    }
    try {
      const raw = JSON.parse(await fs.read(path)) as Record<string, unknown>;
      if (raw && typeof raw === "object") snapshots[plugin] = raw;
      else missing.push(`${LEGACY_DIR_LABEL[plugin]}（data.json 不是对象）`);
    } catch (e) {
      missing.push(`${LEGACY_DIR_LABEL[plugin]}（解析失败：${e instanceof Error ? e.message : String(e)}）`);
    }
  }
  return { snapshots, missing };
}
