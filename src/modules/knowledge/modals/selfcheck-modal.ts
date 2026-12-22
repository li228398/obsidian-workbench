// 全面自检弹窗（M3-66）
//
// 原实现在 `legacy/02-高亮块/src/main.tsx:4215` 的 `showSelfCheckModal`：
// ~70 行裸 DOM Modal，逐条渲染 `runSelfCheck()` 的结果，附「复制报告 / 重新检测 / 修复脏数据」。
//
// 与 legacy 的三处差异：
//   1. 不用内联 `cssText`：样式走 `selfcheck-modal.css` 的 `hb-selfcheck-*` 类，
//      状态只换 `data-status` 变体（组件纪律：不新增类名、不写碎值）。
//   2. 「修复脏数据」由 host 注入（`fixDirty`），因为 `cleanDirtyBlocks` 在合一里是宿主方法，
//      不在 plugin 实例上 —— 弹窗不该知道宿主长什么样。
//   3. 自检数据源（`SelfCheckPlugin` 那份形状）由 host 装配好后传入：
//      块列表、主题、错误日志、样式注入 id 在合一里各有出处，弹窗只负责渲染。

import { copyToClipboard } from "../../../core/ui/clipboard.ts";
import { Modal, Notice } from "obsidian";
import {
  runSelfCheck,
  buildSelfCheckReport,
  type CheckResult,
  type CheckStatus,
} from "../ports/02/services/selfCheck.ts";

/** `runSelfCheck` 的入参形状（`SelfCheckPlugin` 在 port 文件里未导出，用 Parameters 取）。 */
export type SelfCheckTarget = Parameters<typeof runSelfCheck>[0];

export interface SelfCheckModalHost {
  /** 自检数据源：app / blocks / manifest.dir / settings.themes / errorLog / calloutStyleId */
  target: SelfCheckTarget;
  /** 修复脏数据，返回修复条数（host 的 cleanDirtyBlocks） */
  fixDirty: () => Promise<number>;
  /** 留痕：跑过一次健康自检（legacy 写 memory service 的 health 流） */
  noteHealth: () => void;
}

const SYM: Record<CheckStatus, string> = { ok: "✅", warn: "⚠️", error: "❌" };

export function openSelfCheckModal(host: SelfCheckModalHost): void {
  const modal = new Modal(host.target.app as never);
  modal.titleEl.setText("高亮块全面自检");

  const root = modal.contentEl;
  root.addClass("hb-selfcheck");

  const summaryEl = root.createDiv({ cls: "hb-selfcheck-summary", text: "检测中…" });
  const listEl = root.createDiv({ cls: "hb-selfcheck-list" });
  const bar = root.createDiv({ cls: "hb-selfcheck-actions" });
  const copyBtn = bar.createEl("button", { text: "复制报告" });
  const rerunBtn = bar.createEl("button", { text: "重新检测" });
  const fixBtn = bar.createEl("button", { text: "修复脏数据" });

  let report = "";

  const render = async (): Promise<void> => {
    listEl.empty();
    summaryEl.setText("检测中…");
    let results: CheckResult[] = [];
    try {
      results = await runSelfCheck(host.target);
    } catch (e) {
      summaryEl.setText(`自检执行异常：${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    host.noteHealth();

    const ok = results.filter((r) => r.status === "ok").length;
    const warn = results.filter((r) => r.status === "warn").length;
    const err = results.filter((r) => r.status === "error").length;
    // 2026-12-18 数字分权：原来「✅ 15 通过　⚠️ 3 警告　❌ 0 错误」是一整句纯文本，
    // 三个数字和三个状态符号挤在同一字重里。现在每个状态一颗小格：符号 + 等宽数字 + 弱墨单位，
    // 有问题的状态（warn / error）数字直接吃该状态的语气色 —— 一眼是"哪一类有几条"。
    summaryEl.empty();
    const addSum = (status: "ok" | "warn" | "error", n: number, label: string): void => {
      const cell = summaryEl.createSpan({ cls: "hb-selfcheck-sumcell" });
      cell.dataset.status = status;
      cell.createSpan({ cls: "hb-selfcheck-sumcell-sym", text: SYM[status] });
      cell.createSpan({ cls: "hb-selfcheck-sumcell-num wb-num", text: String(n) });
      cell.createSpan({ cls: "hb-selfcheck-sumcell-label wb-num-unit", text: label });
      cell.setAttribute("aria-label", `${n} ${label}`);
    };
    addSum("ok", ok, "通过");
    addSum("warn", warn, "警告");
    addSum("error", err, "错误");

    // 按 group 首次出现顺序分组，组内保持自检结果的原始顺序（便于与报告文本对照）
    const groups: string[] = [];
    for (const r of results) if (!groups.includes(r.group)) groups.push(r.group);

    for (const g of groups) {
      const groupEl = listEl.createDiv({ cls: "hb-selfcheck-group" });
      groupEl.createDiv({ cls: "hb-selfcheck-group-name", text: g });
      for (const r of results.filter((x) => x.group === g)) {
        const row = groupEl.createDiv({ cls: "hb-selfcheck-row" });
        row.dataset.status = r.status;
        row.createSpan({ cls: "hb-selfcheck-dot", text: SYM[r.status] });
        row.createSpan({ cls: "hb-selfcheck-name", text: r.name });
        row.createSpan({ cls: "hb-selfcheck-detail", text: r.detail });
      }
    }

    report = buildSelfCheckReport(results, host.target);

    // 「修复脏数据」只在脏数据组有非 ok 项时可点：没有可修的东西还亮着按钮就是假按钮
    const hasDirty = results.some((r) => r.group === "脏数据" && r.status !== "ok");
    fixBtn.disabled = !hasDirty;
    fixBtn.dataset.active = hasDirty ? "true" : "false";
  };

  copyBtn.addEventListener("click", () => {
    void (async () => {
      try {
        await copyToClipboard(report);
        new Notice("已复制自检报告到剪贴板");
      } catch {
        new Notice("复制失败，请手动选择文本复制");
      }
    })();
  });

  rerunBtn.addEventListener("click", () => {
    void render();
  });

  fixBtn.addEventListener("click", () => {
    void (async () => {
      fixBtn.disabled = true;
      const n = await host.fixDirty();
      new Notice(n > 0 ? `已修复 ${n} 个脏数据块` : "未发现需要修复的脏数据");
      await render();
    })();
  });

  modal.open();
  void render();
}
