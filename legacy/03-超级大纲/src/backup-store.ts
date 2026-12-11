import { App, TFile } from "obsidian";
import {
    BACKUP_DIR,
    BACKUP_MARK,
    KEEP_BACKUPS,
    backupDirFor,
    backupPathFor,
    backupTimestamp,
    baseNameOf,
    dirOf,
    isBackupName,
    parseBackupName,
    sortBackupPathsDesc,
} from "./backup-paths";
import { swallow } from './swallow'

/**
 * M8：合并 / 删段前的自动备份存储（IO 层）。
 *
 * 修复前的问题：
 * 1. 备份落在**笔记同目录**（`note.md.hdd-bak-<ts>`）→ 污染笔记目录：
 *    文件树里凭空多出一堆假笔记、同步盘会同步、用户误以为是自己的笔记。
 *    现在统一存到库根隐藏目录 `.hdd-backups/`（Obsidian 不索引、不显示在文件树）。
 * 2. 每个文件只留 3 份 → 隔几天想撤销时备份早被清掉。现在留 10 份（见 `backup-paths.ts`）。
 *
 * 兼容性：旧版「与源文件同目录」的备份仍然可读（撤销时会回退查找），
 * 也提供一次性迁移把它们收进集中目录。
 */

/** 逐级创建目录（adapter.mkdir 不保证递归，逐层建最稳） */
async function ensureDir(app: App, dir: string): Promise<void> {
    if (!dir) return;
    let cur = "";
    for (const part of dir.split("/").filter(Boolean)) {
        cur = cur ? `${cur}/${part}` : part;
        try {
            await app.vault.adapter.mkdir(cur);
        } catch (e) {
          /* 已存在或无权限 —— 后续写入会失败并被上层捕获（整单中止） */
          swallow('backup-store:silent', e)
        }
    }
}

/** 删除一份备份（优先走 Obsidian 回收站，可恢复） */
async function removeBackup(app: App, path: string): Promise<void> {
    try {
        const f = app.vault.getAbstractFileByPath(path);
        if (f instanceof TFile) {
            await app.vault.trash(f, false);
            return;
        }
    } catch (e) {
      /* 隐藏目录下的文件可能不在索引里 → 走硬删 */
      swallow('backup-store:silent', e)
    }
    try {
        await app.vault.adapter.remove(path);
    } catch (e) {
      /* 单个删除失败不影响其余 */
      swallow('backup-store:silent', e)
    }
}

/**
 * 给即将被改写 / 删段的文档做一份时间戳备份（存到集中备份目录）。
 * @returns 备份在库内的相对路径；失败返回 null（调用方必须放弃本次破坏性改写）
 */
export async function backupFile(app: App, file: TFile): Promise<string | null> {
    const ts = backupTimestamp();
    const dest = backupPathFor(file.path, ts);
    try {
        const content = await app.vault.read(file);
        await ensureDir(app, backupDirFor(file.path));
        await app.vault.adapter.write(dest, content);
    } catch {
        return null;
    }
    // 备份会不断累积（每次合并新增一份），只保留最近若干份，避免库体积无限膨胀
    await pruneBackups(app, file.path);
    return dest;
}

/**
 * 只保留最近 KEEP_BACKUPS 份备份，更早的移入回收站（可恢复）。
 */
export async function pruneBackups(app: App, filePath: string): Promise<void> {
    try {
        const listed = await app.vault.adapter.list(backupDirFor(filePath));
        const prefix = `${baseNameOf(filePath)}${BACKUP_MARK}`;
        const olds = (listed.files ?? [])
            .filter((p: string) => baseNameOf(p).startsWith(prefix))
            .sort();
        if (olds.length <= KEEP_BACKUPS) return;
        for (const p of olds.slice(0, olds.length - KEEP_BACKUPS)) {
            await removeBackup(app, p);
        }
    } catch (e) {
      /* 清理失败不阻断合并流程 */
      swallow('backup-store:silent', e)
    }
}

/** 读取一份备份内容（优先底层 adapter：隐藏目录下的文件可能不在 Obsidian 索引里） */
export async function readBackup(app: App, path: string): Promise<string | null> {
    try {
        const data = await app.vault.adapter.read(path);
        if (typeof data === "string") return data;
    } catch (e) {
      /* 落到下面的索引兜底 */
      swallow('backup-store:silent', e)
    }
    try {
        const f = app.vault.getAbstractFileByPath(path);
        if (f instanceof TFile) return await app.vault.read(f);
    } catch (e) {
      /* 读不到 */
      swallow('backup-store:silent', e)
    }
    return null;
}

/**
 * 列出某个源文件的所有可用备份（集中目录 + 旧目录），按时间倒序（新的在前）。
 */
export async function listBackupsFor(app: App, filePath: string): Promise<string[]> {
    const out: string[] = [];
    const prefix = `${baseNameOf(filePath)}${BACKUP_MARK}`;
    // 集中备份目录
    try {
        const listed = await app.vault.adapter.list(backupDirFor(filePath));
        for (const p of listed.files ?? []) {
            if (baseNameOf(p).startsWith(prefix)) out.push(p);
        }
    } catch (e) {
      /* 目录不存在 */
      swallow('backup-store:silent', e)
    }
    // 旧目录（与源文件同目录的历史备份）
    try {
        const listed = await app.vault.adapter.list(dirOf(filePath) || "/");
        for (const p of listed.files ?? []) {
            if (baseNameOf(p).startsWith(prefix)) out.push(p);
        }
    } catch (e) {
      /* 目录不存在 */
      swallow('backup-store:silent', e)
    }
    return sortBackupPathsDesc(out);
}

/** 递归遍历库内所有文件（用于查找旧备份） */
async function walkAll(app: App, dir: string, out: string[]): Promise<void> {
    const listed = await app.vault.adapter.list(dir);
    for (const f of listed.files ?? []) out.push(f);
    for (const d of listed.folders ?? []) await walkAll(app, d, out);
}

/**
 * 找出「旧版」备份：与源文件同目录的 `<源文件名>.hdd-bak-<时间戳>`。
 */
export async function listLegacyBackups(
    app: App
): Promise<{ path: string; sourcePath: string; ts: string }[]> {
    const all: string[] = [];
    try {
        await walkAll(app, "/", all);
    } catch {
        return [];
    }
    const out: { path: string; sourcePath: string; ts: string }[] = [];
    for (const p of all) {
        if (p.startsWith(BACKUP_DIR + "/")) continue;
        const name = baseNameOf(p);
        if (!isBackupName(name)) continue;
        const parsed = parseBackupName(name);
        if (!parsed) continue;
        const dir = dirOf(p);
        out.push({
            path: p,
            sourcePath: dir ? `${dir}/${parsed.sourceName}` : parsed.sourceName,
            ts: parsed.ts,
        });
    }
    return out;
}

/**
 * 把旧版备份迁移到集中备份目录（一次性整理，清掉笔记目录污染）。
 * @returns 迁移成功的份数
 */
export async function migrateLegacyBackups(app: App): Promise<number> {
    const legacy = await listLegacyBackups(app);
    let moved = 0;
    for (const item of legacy) {
        try {
            const content = await readBackup(app, item.path);
            if (content === null) continue;
            const dest = backupPathFor(item.sourcePath, item.ts);
            await ensureDir(app, backupDirFor(item.sourcePath));
            await app.vault.adapter.write(dest, content);
            await removeBackup(app, item.path);
            moved++;
        } catch (e) {
          /* 单份失败不影响其余 */
          swallow('backup-store:silent', e)
        }
    }
    return moved;
}
