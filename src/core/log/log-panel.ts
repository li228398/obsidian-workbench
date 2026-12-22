/**
 * 统一日志面板（从 01 `ui/error-log-panel.ts` 摘过来的最全一套）。
 *
 * 为什么用 01 的：另外两家一个只有「复制一份诊断报告」（02），一个只有一张流水列表（03），
 * 只有 01 提供了排查真正需要的三件事——**按级别筛、按日期范围筛、按当前筛选一键复制**，
 * 外加未读数 badge 与单条截图。
 *
 * 与 01 原件的差异：
 *   - 不再继承 `ModalShell`（那是 01 自己的壳），改用 Obsidian 原生 `Modal`，
 *     于是本面板不依赖任何模块 ports，任何模块都能打开同一个它；
 *   - 数据源换成唯一 store `runtime-log`（含 02 采集来的未捕获异常与 03 的落盘历史）；
 *   - 类名沿用 01 的 `vc-error-log-*` / `vc-elog-*`，样式零新增。
 */
import { copyToClipboard } from "../ui/clipboard";
import { App, Modal, Notice, setIcon } from "obsidian";
import { applyModalLanguage } from "../ui/modal-language.ts";

import {
  EMPTY_RANGE,
  RANGE_PRESETS,
  inRange,
  parseLocaleTimestamp,
  rangeLabel,
  resolveRange,
  type DateRange,
  type DateRangePreset,
} from "../util/date-range.ts";
import { getRuntimeLog, type LogEntry, type LogLevel } from "./runtime-log.ts";

type LevelFilter = "all" | LogLevel;

const LEVEL_CHIPS: Array<{ key: LevelFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "error", label: "错误" },
  { key: "warn", label: "警告" },
  { key: "info", label: "信息" },
];

const LEVEL_TEXT: Record<LevelFilter, string> = { all: "全部", error: "错误", warn: "警告", info: "信息" };

const LEVEL_ICON: Record<LogLevel, string> = {
  // 线性图标跟随主题上色：❌ / ⚠️ / ℹ️ 是彩色 emoji，深色主题下发脏
  error: "circle-x",
  warn: "triangle-alert",
  info: "info",
};

export class LogPanelModal extends Modal {
  private unsubscribe?: () => void;
  private badgeEl?: HTMLElement;
  private listEl?: HTMLElement;
  private footEl?: HTMLElement;

  private range: DateRange = EMPTY_RANGE;
  private preset: DateRangePreset = "all";
  private level: LevelFilter = "all";
  private rangeChips = new Map<DateRangePreset, HTMLElement>();
  private levelChips = new Map<LevelFilter, HTMLElement>();
  private fromInput?: HTMLInputElement;
  private toInput?: HTMLInputElement;

  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vc-modal-wide");
    this.modalEl.addClass("vc-error-log-modal");
    applyModalLanguage(this, { size: "lg" });
    const content = this.contentEl;
    content.addClass("vc-error-log-panel");
    content.createEl("h2", { cls: "wb-log-title", text: "错误与运行日志" });

    const store = getRuntimeLog();
    if (!store) {
      content.createDiv({
        cls: "vc-error-log-empty",
        text: "日志存储尚未初始化（插件还没完成启动）。",
      });
      return;
    }

    this.badgeEl = content.createSpan({ cls: "vc-error-log-badge" });

    // 级别条：四档；与日期范围叠加
    const levelBar = content.createDiv({ cls: "vc-elog-datebar vc-elog-levelbar" });
    levelBar.createSpan({ cls: "vc-elog-datehint", text: "级别" });
    const levelRow = levelBar.createDiv({ cls: "vc-elog-datepresets" });
    for (const { key, label } of LEVEL_CHIPS) {
      const chip = levelRow.createEl("button", { cls: "vc-tool-btn vc-elog-chip", text: label });
      chip.addEventListener("click", () => {
        this.level = key;
        this.refresh();
      });
      this.levelChips.set(key, chip);
    }

    // 日期条：预设 + 自定义起止；两者叠加后作用于列表与复制
    const dateBar = content.createDiv({ cls: "vc-elog-datebar" });
    dateBar.createSpan({ cls: "vc-elog-datehint", text: "日期" });
    const presets = dateBar.createDiv({ cls: "vc-elog-datepresets" });
    for (const p of RANGE_PRESETS) {
      const chip = presets.createEl("button", { cls: "vc-tool-btn vc-elog-chip", text: p.label });
      chip.addEventListener("click", () => {
        if (this.fromInput) this.fromInput.value = "";
        if (this.toInput) this.toInput.value = "";
        this.range = resolveRange(p.key);
        this.preset = p.key;
        this.refresh();
      });
      this.rangeChips.set(p.key, chip);
    }
    const fromWrap = dateBar.createDiv({ cls: "vc-elog-datefield" });
    fromWrap.createSpan({ text: "从", cls: "vc-elog-datehint" });
    this.fromInput = fromWrap.createEl("input", { cls: "vc-elog-dateinput" });
    this.fromInput.type = "date";
    this.fromInput.addEventListener("change", () => this.applyCustomRange());
    const toWrap = dateBar.createDiv({ cls: "vc-elog-datefield" });
    toWrap.createSpan({ text: "到", cls: "vc-elog-datehint" });
    this.toInput = toWrap.createEl("input", { cls: "vc-elog-dateinput" });
    this.toInput.type = "date";
    this.toInput.addEventListener("change", () => this.applyCustomRange());

    this.listEl = content.createDiv({ cls: "vc-error-log-list" });

    // 底部操作：清空 / 复制筛选结果
    this.footEl = content.createDiv({ cls: "wb-log-foot" });
    const clearBtn = this.footEl.createEl("button", { cls: "ds-btn vc-tool-btn", text: "清空" });
    clearBtn.addEventListener("click", () => {
      store.clear();
      new Notice("日志已清空");
    });
    const copyBtn = this.footEl.createEl("button", {
      cls: "ds-btn vc-tool-btn",
      text: "复制筛选结果",
      attr: { title: "按当前级别与日期筛选复制；未筛选即复制全部" },
    });
    copyBtn.addEventListener("click", () => void this.copyVisible());

    this.refresh();
    this.unsubscribe = store.onChange(() => this.refresh());
  }

  private applyCustomRange(): void {
    this.preset = "custom";
    this.range = resolveRange("custom", this.fromInput?.value, this.toInput?.value);
    this.refresh();
  }

  /** 当前筛选命中的日志（筛选只影响展示与复制，不改存储）。 */
  private visible(): LogEntry[] {
    const store = getRuntimeLog();
    if (!store) return [];
    return store.getAll().filter((e) => {
      if (this.level !== "all" && e.level !== this.level) return false;
      const ts = typeof e.ts === "number" && e.ts > 0 ? e.ts : parseLocaleTimestamp(e.time);
      return inRange(ts ?? NaN, this.range);
    });
  }

  private updateBadge(): void {
    if (!this.badgeEl) return;
    const total = getRuntimeLog()?.getCount() ?? 0;
    const shown = this.visible().length;
    const rangeText = this.range.from == null && this.range.to == null ? "全部日期" : rangeLabel(this.range);
    this.badgeEl.textContent = total ? `共 ${total} 条 · 当前 ${shown} 条 · ${rangeText}` : "0 条";
  }

  private refresh(): void {
    this.updateBadge();
    for (const [key, chip] of this.rangeChips) chip.classList.toggle("vc-elog-chip-on", key === this.preset);
    for (const [key, chip] of this.levelChips) chip.classList.toggle("vc-elog-chip-on", key === this.level);
    if (this.listEl) this.renderList(this.listEl);
  }

  private renderList(container: HTMLElement): void {
    container.empty();
    const entries = this.visible();
    const total = getRuntimeLog()?.getCount() ?? 0;

    if (entries.length === 0) {
      container.createDiv({
        cls: "vc-error-log-empty",
        text: total === 0 ? "暂无日志，一切正常" : "当前筛选下没有日志，换个级别或日期看看",
      });
      return;
    }

    for (const e of entries) {
      const row = container.createDiv({
        cls: `vc-error-log-entry vc-error-level-${e.level}`,
        attr: { "data-id": e.id },
      });

      // 行首：级别图标 + 时间（+ 来源）
      const meta = row.createDiv({ cls: "vc-error-meta" });
      setIcon(meta.createSpan({ cls: `vc-error-icon vc-error-icon-${e.level}` }), LEVEL_ICON[e.level]);
      meta.createSpan({ cls: "vc-error-time", text: e.time });
      if (e.context) meta.createSpan({ cls: "vc-error-context", text: e.context });

      row.createDiv({ cls: "vc-error-msg", text: e.message });

      if (e.detail) {
        const toggle = row.createEl("details", { cls: "vc-error-detail-toggle" });
        toggle.createEl("summary", { text: "查看详情" });
        const pre = toggle.createEl("pre", { cls: "vc-error-detail-text", text: e.detail });
        pre.addEventListener("click", () => void this.copyText(e.detail ?? ""));
      }

      if (e.screenshot) {
        const wrap = row.createDiv({ cls: "vc-error-screenshot" });
        const img = wrap.createEl("img", { attr: { src: e.screenshot, alt: "错误截图" } });
        img.addEventListener("click", () => this.viewImage(e.screenshot!));
      }

      // 单条操作统一用图标按钮（与行首级别图标同一套 lucide），标题/读屏靠 aria-label 补
      const btns = row.createDiv({ cls: "vc-error-btns" });
      const copyBtn = btns.createEl("button", {
        cls: "ds-btn vc-tool-btn vc-tool-btn-sm vc-tool-btn-icon",
        attr: { "aria-label": "复制这条日志", title: "复制这条日志" },
      });
      setIcon(copyBtn, "clipboard");
      copyBtn.addEventListener("click", () =>
        void this.copyText(`${e.time} [${e.level.toUpperCase()}] ${e.message}${e.detail ? "\n" + e.detail : ""}`),
      );

      const pasteBtn = btns.createEl("button", {
        cls: "ds-btn vc-tool-btn vc-tool-btn-sm vc-tool-btn-icon",
        attr: { "aria-label": "粘贴剪贴板图片到此条日志", title: "粘贴剪贴板图片到此条日志" },
      });
      setIcon(pasteBtn, "image");
      pasteBtn.addEventListener("click", () => void this.pasteImage(e.id));
    }
  }

  private async copyText(text: string): Promise<void> {
    try {
      await copyToClipboard(text);
      new Notice("已复制到剪贴板");
    } catch {
      // 非安全上下文（非 https / localhost）的兜底
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      new Notice("已复制到剪贴板");
    }
  }

  private async copyVisible(): Promise<void> {
    const entries = this.visible();
    if (entries.length === 0) {
      new Notice("当前筛选下没有可复制的日志");
      return;
    }
    const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
    // 两行表头：贴到工单里不用再补「这是哪一段」
    const head = [
      "# 工作台 · 错误与运行日志",
      `# 级别 ${LEVEL_TEXT[this.level]} · 范围 ${rangeLabel(this.range)} · ${entries.length} 条 · 导出 ${stamp}`,
    ].join("\n");
    const body = entries
      .map((e) => `${e.time} [${e.level.toUpperCase()}]${e.context ? ` @${e.context}` : ""} ${e.message}${e.detail ? "\n" + e.detail : ""}`)
      .join("\n---\n");
    await this.copyText(`${head}\n\n${body}`);
    new Notice(`已复制 ${entries.length} 条（${rangeLabel(this.range)}）`);
  }

  private async pasteImage(entryId: string): Promise<void> {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = reader.result as string;
          getRuntimeLog()?.attachScreenshot(entryId, dataUrl);
          new Notice("截图已附加");
        };
        reader.readAsDataURL(blob);
        return;
      }
      new Notice("剪贴板中没有图片");
    } catch {
      new Notice("无法读取剪贴板（需要 HTTPS 或 localhost）");
    }
  }

  private viewImage(src: string): void {
    const w = window.open("", "_blank");
    if (w) w.document.write(`<img src="${src}" style="max-width:100vw;max-height:100vh;" />`);
  }

  onClose(): void {
    if (this.unsubscribe) this.unsubscribe();
    this.contentEl.empty();
  }
}

/** 打开统一日志面板（命令 / 设置面板 / 各处"查看日志"入口都走这个）。 */
export function openLogPanel(app: App): void {
  new LogPanelModal(app).open();
}
