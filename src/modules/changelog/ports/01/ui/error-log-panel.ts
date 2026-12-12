/**
 * 更好的仓库：错误日志面板 —— 已并入统一日志面板，本文件只做兼容指路。
 *
 * 件内的 `ErrorLogPanel` 仍可 `new ErrorLogPanel(app).open()`（书本页的入口就是这么调的），
 * 实际打开的是 `core/log/log-panel.ts` 里那份唯一面板：级别 + 日期范围 + 复制 + 未读 badge + 截图，
 * 数据来自统一 store（含 02 采集的未捕获异常、03 的落盘历史）。
 */
import type { App } from "obsidian";

import { openLogPanel } from "../../../../../core/log/log-panel.ts";

// 数据层应直接从 core/log 导入；此处 re-export 只为保持既有 UI 侧 import 点兼容。
export { logError, logWarn, logInfo } from "../core/log";
export type { ErrorLogEntry } from "../core/log";

/** 兼容壳：01 的「错误日志面板」入口。 */
export class ErrorLogPanel {
  constructor(private readonly app: App) {}

  open(): void {
    openLogPanel(this.app);
  }
}
