/**
 * 备份路径的**纯逻辑**（不依赖 Obsidian，可直接跑单测）。
 *
 * M8 背景：合并 / 删段前的自动备份原先落在**笔记同目录**（`note.md.hdd-bak-<ts>`），
 * 污染笔记目录（文件树里多出一堆假笔记、同步盘会同步、用户误以为是自己的笔记），
 * 且每个文件只留 3 份，隔几天想撤销时备份早已被清掉。
 *
 * 这里的规则被 `backup-store.ts`（IO 层）与单测共用。
 */

/** 备份集中存放目录（库根隐藏目录：Obsidian 不索引、不显示在文件树 → 不污染笔记目录） */
export const BACKUP_DIR = ".hdd-backups";

/** 每个源文件保留的备份份数（M8：由 3 提到 10 —— 3 份等于"撤销窗口只有上一两次操作"） */
export const KEEP_BACKUPS = 10;

/** 备份文件名标记：`<原文件名>.hdd-bak-<时间戳>` */
export const BACKUP_MARK = ".hdd-bak-";

/**
 * 备份时间戳：14 位（YYYYMMDDHHMMSS）+ 3 位毫秒。
 * 精确到毫秒是为了同一秒内多次操作同一文件时备份不互相覆盖；
 * 固定长度 + 数字字典序 = 时间序，裁剪旧备份时无需解析时间。
 */
export function backupTimestamp(date: Date = new Date()): string {
    return date.toISOString().replace(/[-:T]/g, "").slice(0, 14)
        + String(date.getTime() % 1000).padStart(3, "0");
}

/** 取文件名（不含目录） */
export function baseNameOf(filePath: string): string {
    const i = filePath.lastIndexOf("/");
    return i >= 0 ? filePath.slice(i + 1) : filePath;
}

/** 取所在目录（库内相对路径；根目录返回 ""） */
export function dirOf(filePath: string): string {
    const i = filePath.lastIndexOf("/");
    return i >= 0 ? filePath.slice(0, i) : "";
}

/** 备份文件在库内的路径：`<备份目录>/<源文件路径>.hdd-bak-<时间戳>`（保留原目录层级，避免同名冲突） */
export function backupPathFor(filePath: string, ts: string): string {
    return `${BACKUP_DIR}/${filePath}${BACKUP_MARK}${ts}`;
}

/** 某个源文件的备份所在目录 */
export function backupDirFor(filePath: string): string {
    const d = dirOf(filePath);
    return d ? `${BACKUP_DIR}/${d}` : BACKUP_DIR;
}

/** 是否是备份文件名（含标记） */
export function isBackupName(name: string): boolean {
    return name.indexOf(BACKUP_MARK) >= 0;
}

/**
 * 解析备份文件名 → 源文件名与时间戳。
 * @returns 解析不出（不是备份名）返回 null
 */
export function parseBackupName(name: string): { sourceName: string; ts: string } | null {
    const i = name.indexOf(BACKUP_MARK);
    if (i < 0) return null;
    const sourceName = name.slice(0, i);
    const ts = name.slice(i + BACKUP_MARK.length);
    if (!sourceName || !ts) return null;
    return { sourceName, ts };
}

/**
 * 从备份文件路径反推**源文件路径**。
 * - 新版（集中目录）：`.hdd-backups/子目录/源文件.md.hdd-bak-<ts>` → `子目录/源文件.md`
 * - 旧版（与源文件同目录）：`子目录/源文件.md.hdd-bak-<ts>` → `子目录/源文件.md`
 */
export function sourcePathOfBackup(backupPath: string): string | null {
    const parsed = parseBackupName(baseNameOf(backupPath));
    if (!parsed) return null;
    const dir = dirOf(backupPath);
    if (dir === BACKUP_DIR) return parsed.sourceName;
    if (dir.startsWith(BACKUP_DIR + "/")) {
        const rest = dir.slice(BACKUP_DIR.length + 1);
        return rest ? `${rest}/${parsed.sourceName}` : parsed.sourceName;
    }
    return dir ? `${dir}/${parsed.sourceName}` : parsed.sourceName;
}

/** 取备份路径里的时间戳（非备份路径返回 ""） */
export function backupTsOf(backupPath: string): string {
    const parsed = parseBackupName(baseNameOf(backupPath));
    return parsed ? parsed.ts : "";
}

/** 按时间戳倒序（新的在前） */
export function sortBackupPathsDesc(paths: string[]): string[] {
    return [...paths].sort((a, b) => backupTsOf(b).localeCompare(backupTsOf(a)));
}
