// 「一键清缓存」的清单与执行件（P1）。
// ------------------------------------------------------------------
// 关键口径：**缓存目录里既有可重建的索引，也有用户数据**。
// 02 的 dynamic-data.json（评分 / 日记 / 复制次数）、01 的 domains.json（领域词表）、
// outline-capture-*（大纲收录台账）、reading-sessions（阅读进度）、time-travel（时间旅行备份）
// 都住在缓存根里，但它们是用户资产，清掉就回不来。
//
// 所以这里不用「删目录」的粗暴做法，而是**白名单 + 逐条删除**：
// 只列「删了能靠重扫/重建恢复」的文件与目录，其余文件一个都不碰。
// 新增缓存件时，要么进白名单，要么明确写进 PROTECTED_NOTE —— 不留第三种状态。

export interface CacheFsPort {
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  stat?(path: string): Promise<{ size: number; mtime: number } | null>;
  rmdir?(path: string, recursive: boolean): Promise<void>;
}

export interface CacheClearTarget {
  /** 模块名（用于汇报分组） */
  module: "changelog" | "knowledge" | "outline";
  label: string;
  /** 模块缓存子目录：`<插件目录>/cache/<subdir>` */
  subdir: string;
  /** 相对缓存根的可重建文件 */
  files: string[];
  /** 相对缓存根的可重建目录（整棵清） */
  folders: string[];
}

export const CACHE_CLEAR_TARGETS: readonly CacheClearTarget[] = [
  {
    module: "changelog",
    label: "01 仓库变动",
    subdir: "changelog",
    // 全是「重扫 git / 重解析笔记」能重建的索引；事件台账 events.json 由快照+git 重算
    files: [
      "events.json",
      "fragment-index.json",
      "doc-dup-cache.json",
      "explorer-wordcount.json",
      "explorer-wordcount.v2.json",
      "waypoint-cache.json",
    ],
    folders: ["search-cache"],
  },
  {
    module: "knowledge",
    label: "02 高亮块",
    subdir: "knowledge",
    // 块缓存（单体 + 分片）：删了下次打开会全量重扫；评分/日记在 dynamic-data.json，不在白名单里
    files: ["blocks-cache.json", "blocks-cache.json.bak"],
    folders: ["block-store"],
  },
  {
    module: "outline",
    label: "03 超级大纲",
    subdir: "outline",
    // 03 目前没有文件缓存（收藏/折叠/排序都在统一设置库里），清单留空不是漏，是事实
    files: [],
    folders: [],
  },
];

/** 明确保留的用户数据（汇报文案用；也是「为什么不全删」的书面口径）。 */
export const CACHE_CLEAR_PROTECTED_NOTE =
  "保留：01 的领域词表、大纲收录台账、阅读进度、时间旅行备份、审计与导出记录；02 的评分/日记/收藏（dynamic-data.json）、回收站、数据键文件、镜像快照。";

export interface CacheClearGroup {
  label: string;
  files: string[];
  bytes: number;
}

export interface CacheClearPlan {
  baseDir: string;
  groups: CacheClearGroup[];
  /** 整棵清掉的目录（文件删完后处理） */
  folders: string[];
  totalFiles: number;
  totalBytes: number;
}

async function walkFiles(fs: CacheFsPort, path: string, out: string[]): Promise<void> {
  let listing: { files: string[]; folders: string[] };
  try {
    listing = await fs.list(path);
  } catch {
    return;
  }
  for (const file of listing.files ?? []) out.push(file);
  for (const folder of listing.folders ?? []) await walkFiles(fs, folder, out);
}

/**
 * 只读扫描：算出「会删哪些文件、多大」。没东西可删时 totalFiles = 0。
 */
export async function planCacheClear(fs: CacheFsPort, baseDir: string): Promise<CacheClearPlan> {
  const groups: CacheClearGroup[] = [];
  const folders: string[] = [];
  let totalFiles = 0;
  let totalBytes = 0;

  for (const target of CACHE_CLEAR_TARGETS) {
    const dir = `${baseDir}/cache/${target.subdir}`;
    const files: string[] = [];

    for (const name of target.files) {
      const path = `${dir}/${name}`;
      if (await fs.exists(path)) files.push(path);
    }
    for (const name of target.folders) {
      const path = `${dir}/${name}`;
      if (!(await fs.exists(path))) continue;
      await walkFiles(fs, path, files);
      folders.push(path);
    }

    let bytes = 0;
    for (const path of files) {
      try {
        bytes += (await fs.stat?.(path))?.size ?? 0;
      } catch {
        /* 统计失败不影响删除 */
      }
    }

    totalFiles += files.length;
    totalBytes += bytes;
    groups.push({ label: target.label, files, bytes });
  }

  return { baseDir, groups, folders, totalFiles, totalBytes };
}

export interface CacheClearResult {
  removed: number;
  failed: string[];
  bytes: number;
}

/**
 * 执行删除。返回「删掉了多少、失败几项」——失败不抛错，交给调用方如实汇报。
 */
export async function runCacheClear(fs: CacheFsPort, plan: CacheClearPlan): Promise<CacheClearResult> {
  let removed = 0;
  let bytes = 0;
  const failed: string[] = [];

  for (const group of plan.groups) {
    for (const path of group.files) {
      let size = 0;
      try {
        size = (await fs.stat?.(path))?.size ?? 0;
      } catch {
        /* 统计失败不影响删除 */
      }
      try {
        await fs.remove(path);
      } catch (e) {
        failed.push(`${path}（${e instanceof Error ? e.message : String(e)}）`);
        continue;
      }
      removed += 1;
      bytes += size;
    }
  }

  // 目录在文件删完后整棵移除；adapter 没有 rmdir 的替身（单测/冒烟）就跳过，空目录无害
  for (const folder of plan.folders) {
    if (typeof fs.rmdir !== "function") continue;
    try {
      await fs.rmdir(folder, true);
    } catch (e) {
      failed.push(`${folder}（${e instanceof Error ? e.message : String(e)}）`);
    }
  }

  return { removed, failed, bytes };
}
