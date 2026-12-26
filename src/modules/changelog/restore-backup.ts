// 豆包工作 · 恢复前自动备份（历史整版恢复与正文单处恢复共用）
import { normalizePath, TFile, type App } from "obsidian";

export const RESTORE_BACKUP_DIR = "_恢复备份";

/** 把当前文件写入 `_恢复备份/`；成功返回 true，失败/文件不存在返回 false。 */
export async function writeRestoreBackup(app: App, path: string): Promise<boolean> {
	try {
		const abs = normalizePath(path);
		const file = app.vault.getAbstractFileByPath(abs);
		if (!(file instanceof TFile)) return false;
		const content = await app.vault.adapter.read(abs);
		const safeName = path.replace(/[\\/]/g, "·");
		const ts = new Date().toISOString().replace(/[:.]/g, "-");
		const backupPath = normalizePath(`${RESTORE_BACKUP_DIR}/${safeName}-${ts}.md`);
		if (!(await app.vault.adapter.exists(RESTORE_BACKUP_DIR))) {
			try {
				await app.vault.adapter.mkdir(RESTORE_BACKUP_DIR);
			} catch {
				/* 并发已创建 */
			}
		}
		await app.vault.adapter.write(
			backupPath,
			`> 自动备份（恢复前生成） · 原文件：\`${path}\` · 时间：${new Date().toLocaleString()}\n\n---\n\n${content}`,
		);
		return true;
	} catch {
		return false;
	}
}