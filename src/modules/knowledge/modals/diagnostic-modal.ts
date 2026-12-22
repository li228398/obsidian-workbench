// 诊断 / 错误日志弹窗（M3-65）
//
// 原实现在 `legacy/02-高亮块/src/main.tsx:4128`，是 `HighlightBlocksPlugin` 上的一个
// ~80 行裸 DOM Modal（不依赖 React，所以能整段搬出来，不用拖整棵组件树）。
//
// 三处入口都调 `p.showDiagnosticModal?.()`：功能中枢「查看诊断 · 错误日志」(FunctionHubModal)、
// 02 视图头部菜单 (ShellHeader)、以及命令面板 `highlight-blocks-diagnostics`。
// 之前 host 上没有这个方法 → 前两处点了静默无反应。
//
// 与原件的两处差异（都是合一口径导致，不是取舍）：
//   1. 日志存储已统一到 `core/log/runtime-log.ts`（diagnosticService 头部注释写明），
//      所以「清空日志」改成 store.clear() + flush，不再写 `diagnostic-log.json`。
//   2. 扫描健康快照（`pushScanHealth`）在合一里还没有调用方，传空数组；
//      报告里对应段落会显示为无数据，不影响其余部分。
//
// 样式走 `diagnostic-modal.css` 的 `hb-diag-*` 类，不用内联 cssText（组件纪律：不写碎值）。

import { copyToClipboard } from "../../../core/ui/clipboard.ts";
import { Modal, Notice } from "obsidian";
import {
  buildDiagnosticReport,
  type DiagnosticEntry,
} from "../ports/02/services/diagnosticService.ts";
import {
  EMPTY_RANGE,
  RANGE_PRESETS,
  rangeLabel,
  resolveRange,
  type DateRange,
  type DateRangePreset,
} from "../ports/02/services/date-range.ts";
import { flushRuntimeLog, getRuntimeLog } from "../../../core/log/runtime-log.ts";

export interface DiagnosticModalHost {
  manifest: { id?: string; version?: string };
  blocks?: unknown[];
  app?: unknown;
}

/**
 * 打开诊断弹窗。`host` 只需 manifest / blocks / app 三样（见 DiagnosticModalHost）。
 */
export function openDiagnosticModal(host: DiagnosticModalHost): void {
  const modal = new Modal(host.app as never);
  modal.titleEl.setText("HighlightBlocks 诊断 / 错误日志");
  const root = modal.contentEl;
  root.addClass("hb-diag");

  let range: DateRange = EMPTY_RANGE;
  let currentPreset: DateRangePreset = "all";
  const rangeChips = new Map<DateRangePreset, HTMLElement>();

  // ---- 日期条：预设胶囊 + 自定义起止（只影响报告里的「最近错误」段与复制内容）----
  const dateBar = root.createDiv({ cls: "hb-diag-datebar" });
  dateBar.createSpan({ cls: "hb-diag-label", text: "日期" });
  const presets = dateBar.createDiv({ cls: "hb-diag-presets" });

  const dhost = {
    manifest: host.manifest,
    blocks: host.blocks,
    // 合一里 02 的扫描健康快照还没接（pushScanHealth 无调用方），传空
    scanHealth: [] as never[],
    app: host.app,
  };

  const report = (): string => buildDiagnosticReport(dhost as never, range);

  const pre = root.createEl("pre", { cls: "hb-diag-report", text: "" });
  const renderReport = (): string => {
    const text = report();
    pre.textContent = text;
    for (const [key, chip] of rangeChips) {
      const on = key === currentPreset;
      chip.toggleClass("is-active", on);
    }
    return text;
  };

  const fromInput = dateBar.createEl("input", { cls: "hb-diag-date", attr: { type: "date" } });
  const toInput = dateBar.createEl("input", { cls: "hb-diag-date", attr: { type: "date" } });
  const applyCustom = (): void => {
    currentPreset = "custom";
    range = resolveRange("custom", fromInput.value, toInput.value);
    renderReport();
  };
  fromInput.addEventListener("change", applyCustom);
  toInput.addEventListener("change", applyCustom);

  for (const p of RANGE_PRESETS) {
    const chip = presets.createEl("button", { cls: "hb-diag-chip", text: p.label });
    chip.type = "button";
    chip.addEventListener("click", () => {
      fromInput.value = "";
      toInput.value = "";
      range = resolveRange(p.key);
      currentPreset = p.key;
      renderReport();
    });
    rangeChips.set(p.key, chip);
  }

  const bar = root.createDiv({ cls: "hb-diag-actions" });
  const copyBtn = bar.createEl("button", { text: "复制筛选结果" });
  copyBtn.title = "按当前日期筛选复制；未筛选即复制全部";
  copyBtn.addEventListener("click", () => {
    void (async () => {
      try {
        await copyToClipboard(report());
        new Notice(`已复制（${rangeLabel(range)}）`);
      } catch {
        new Notice("复制失败，请手动选择文本复制");
      }
    })();
  });

  const clearBtn = bar.createEl("button", { text: "清空日志" });
  clearBtn.addEventListener("click", () => {
    void (async () => {
      // 内存与磁盘一起清：store.clear() 清内存与持久层，再 flush 一次把空快照落盘，
      // 否则重启后旧错误又会回来（legacy 在同一处也是这个顺序）。
      getRuntimeLog()?.clear();
      await flushRuntimeLog();
      new Notice("已清空错误日志（含已保存的历史）");
      modal.close();
    })();
  });

  renderReport();
  modal.open();
}

/** 供冒烟/单测断言用：当前内核日志条数。 */
export function diagnosticLogCount(): number {
  return getRuntimeLog()?.getCount() ?? 0;
}

export type { DiagnosticEntry };
