// 诊断 / 错误日志弹窗（M3-65，v2.3 重做为结构化诊断中心）
//
// 三处入口都调 `p.showDiagnosticModal?.()`：功能中枢「查看诊断 · 错误日志」、02 视图头部菜单、
// 命令面板 `highlight-blocks-diagnostics`。
//
// v2.3 设计：
//   - 顶部先给「能不能用」的答案：错误 / 警告 / 信息计数 + 当前文档 DOM 渲染健康；
//   - 日志按卡片展示（级别、时间、来源、正文、可展开堆栈），支持日期 / 级别 / 关键词筛选；
//   - 清空日志改为两步确认，避免误点把故障现场清掉；
//   - 保留「复制完整报告」与折叠的纯文本报告，方便反馈给开发者。
// 样式走 `diagnostic-modal.css` 的 `hb-diag-*` 类，不写内联 cssText。

import { copyToClipboard } from "../../../core/ui/clipboard.ts";
import { Modal, Notice } from "obsidian";
import {
  buildDiagnosticReport,
  type DiagnosticEntry,
} from "../ports/02/services/diagnosticService.ts";
import {
  EMPTY_RANGE,
  RANGE_PRESETS,
  inRange,
  rangeLabel,
  resolveRange,
  type DateRange,
  type DateRangePreset,
} from "../ports/02/services/date-range.ts";
import { flushRuntimeLog, getRuntimeLog, type LogEntry, type LogLevel } from "../../../core/log/runtime-log.ts";

export interface DiagnosticModalHost {
  manifest: { id?: string; version?: string };
  blocks?: unknown[];
  app?: unknown;
  scanHealth?: unknown[];
}

type LevelFilter = "all" | LogLevel;

interface DomHealth {
  available: boolean;
  activeFile: string;
  callouts: number;
  missing: number;
  mismatched: number;
}

const LEVEL_LABEL: Record<LogLevel, string> = { error: "错误", warn: "警告", info: "信息" };

function getObsidianVersion(): string {
  try {
    const v = (window as any).electron?.remote?.app?.getVersion?.();
    return v || "未知";
  } catch {
    return "未知";
  }
}

function collectDomHealth(app: any): DomHealth {
  const empty: DomHealth = { available: false, activeFile: "", callouts: 0, missing: 0, mismatched: 0 };
  try {
    if (!app) return empty;
    const af = app.workspace?.getActiveFile?.();
    const ws = app.workspace;
    const container = (ws?.getMostRecentLeaf?.() ?? ws?.activeLeaf)?.view?.containerEl;
    if (!container) return { ...empty, activeFile: af?.path || af?.name || "" };
    const callouts = Array.from(
      container.querySelectorAll?.('.callout[data-callout^="highlight"]') ?? [],
    ) as HTMLElement[];
    let missing = 0;
    let mismatched = 0;
    for (const el of callouts) {
      const bid = (el as any).dataset?.blockId;
      if (!bid) {
        missing++;
        continue;
      }
      const txt = el.querySelector?.(".callout-content")?.textContent || "";
      const m = txt.match(/\^hl-([a-z0-9-]+)/);
      if (m && m[1] !== bid) mismatched++;
    }
    return {
      available: true,
      activeFile: af?.path || af?.name || "",
      callouts: callouts.length,
      missing,
      mismatched,
    };
  } catch {
    return empty;
  }
}

function normalizeLogs(host: DiagnosticModalHost): LogEntry[] {
  const store = getRuntimeLog()?.getAll() ?? [];
  if (store.length) return store.slice().sort((a, b) => b.ts - a.ts);
  const legacy = (host as any).errorLog as DiagnosticEntry[] | undefined;
  if (!Array.isArray(legacy)) return [];
  return legacy
    .map((e, i) => ({
      id: `legacy-${i}`,
      ts: e.t,
      time: new Date(e.t).toLocaleString("zh-CN", { hour12: false }),
      level: e.level,
      message: e.message,
      context: e.context,
    }))
    .sort((a, b) => b.ts - a.ts);
}

export function openDiagnosticModal(host: DiagnosticModalHost): void {
  const modal = new Modal(host.app as never);
  modal.titleEl.setText("诊断中心");
  modal.modalEl.addClass("hb-diag-modal");
  const root = modal.contentEl;
  root.addClass("hb-diag");

  const dhost = {
    manifest: host.manifest,
    blocks: host.blocks,
    scanHealth: Array.isArray(host.scanHealth) ? host.scanHealth : [],
    app: host.app,
  };

  let range: DateRange = EMPTY_RANGE;
  let currentPreset: DateRangePreset = "all";
  let levelFilter: LevelFilter = "all";
  let query = "";
  let clearArmed = false;
  let clearTimer: number | null = null;

  // ---- 首屏骨架：顶部结论 + 概览 + 日志面板 ----
  const hero = root.createDiv({ cls: "hb-diag-hero" });
  const heroMain = hero.createDiv({ cls: "hb-diag-hero-main" });
  heroMain.createSpan({ cls: "hb-diag-kicker", text: "工作台 · 诊断与错误日志" });
  heroMain.createEl("h2", { cls: "hb-diag-title", text: "先看结论，再查细节" });
  heroMain.createEl("p", {
    cls: "hb-diag-sub",
    text: "日志来自运行时记录（跨重启保留最近 300 条）；当前文档渲染健康实时读取活动视图。",
  });
  const heroPill = hero.createSpan({ cls: "hb-diag-pill" });
  const metaLine = root.createDiv({ cls: "hb-diag-meta" });

  const stats = root.createDiv({ cls: "hb-diag-stats" });
  const statEls: Record<string, { card: HTMLElement; value: HTMLElement; sub: HTMLElement }> = {};
  const makeStat = (key: string, label: string, cls: string) => {
    const card = stats.createDiv({ cls: `hb-diag-stat ${cls}` });
    card.createSpan({ cls: "hb-diag-stat-label", text: label });
    const value = card.createEl("b", { cls: "hb-diag-stat-value" });
    const sub = card.createEl("small", { cls: "hb-diag-stat-sub" });
    statEls[key] = { card, value, sub };
  };
  makeStat("error", "错误", "is-error");
  makeStat("warn", "警告", "is-warn");
  makeStat("info", "信息", "is-info");
  makeStat("dom", "当前文档", "is-ok");

  const panel = root.createDiv({ cls: "hb-diag-panel" });
  const panelHead = panel.createDiv({ cls: "hb-diag-panel-h" });
  const panelTitle = panelHead.createEl("h3", { cls: "hb-diag-panel-title", text: "日志明细" });
  const panelCount = panelHead.createSpan({ cls: "hb-diag-panel-count" });

  // ---- 筛选工具条 ----
  const toolbar = panel.createDiv({ cls: "hb-diag-toolbar" });
  const dateRow = toolbar.createDiv({ cls: "hb-diag-filter-row" });
  dateRow.createSpan({ cls: "hb-diag-label", text: "日期" });
  const presets = dateRow.createDiv({ cls: "hb-diag-presets" });
  const rangeChips = new Map<DateRangePreset, HTMLElement>();
  for (const p of RANGE_PRESETS) {
    const chip = presets.createEl("button", { cls: "hb-diag-chip", text: p.label, attr: { type: "button" } });
    chip.addEventListener("click", () => {
      fromInput.value = "";
      toInput.value = "";
      currentPreset = p.key;
      range = resolveRange(p.key);
      renderAll();
    });
    rangeChips.set(p.key, chip);
  }
  const fromInput = dateRow.createEl("input", { cls: "hb-diag-date", attr: { type: "date", "aria-label": "开始日期" } });
  const toInput = dateRow.createEl("input", { cls: "hb-diag-date", attr: { type: "date", "aria-label": "结束日期" } });
  const applyCustom = (): void => {
    if (!fromInput.value && !toInput.value) return;
    currentPreset = "custom";
    range = resolveRange("custom", fromInput.value, toInput.value);
    renderAll();
  };
  fromInput.addEventListener("change", applyCustom);
  toInput.addEventListener("change", applyCustom);

  const levelRow = toolbar.createDiv({ cls: "hb-diag-filter-row" });
  levelRow.createSpan({ cls: "hb-diag-label", text: "级别" });
  const levelChips = levelRow.createDiv({ cls: "hb-diag-presets" });
  const levelChipEls = new Map<LevelFilter, HTMLElement>();
  const levelDefs: Array<{ key: LevelFilter; label: string }> = [
    { key: "all", label: "全部" },
    { key: "error", label: "错误" },
    { key: "warn", label: "警告" },
    { key: "info", label: "信息" },
  ];
  for (const def of levelDefs) {
    const chip = levelChips.createEl("button", { cls: "hb-diag-chip", text: def.label, attr: { type: "button" } });
    chip.addEventListener("click", () => {
      levelFilter = def.key;
      renderAll();
    });
    levelChipEls.set(def.key, chip);
  }
  const searchInput = levelRow.createEl("input", {
    cls: "hb-diag-search",
    attr: { type: "search", placeholder: "搜日志内容 / 来源…", "aria-label": "搜索日志" },
  });
  searchInput.addEventListener("input", () => {
    query = searchInput.value.trim().toLowerCase();
    renderLogs();
  });

  const listEl = panel.createDiv({ cls: "hb-diag-list" });
  const rawDetails = root.createEl("details", { cls: "hb-diag-raw" });
  rawDetails.createEl("summary", { text: "查看完整文本报告（用于反馈）" });
  const pre = rawDetails.createEl("pre", { cls: "hb-diag-report", text: "" });

  // ---- 底部动作条 ----
  const bar = root.createDiv({ cls: "hb-diag-actions" });
  const copyBtn = bar.createEl("button", { cls: "hb-diag-btn is-primary", text: "复制当前报告", attr: { type: "button" } });
  copyBtn.title = "按当前日期范围复制完整文本报告";
  copyBtn.addEventListener("click", () => {
    void (async () => {
      try {
        await copyToClipboard(buildDiagnosticReport(dhost as never, range));
        new Notice(`已复制诊断报告（${rangeLabel(range)}）`);
      } catch {
        new Notice("复制失败，请展开下方文本报告手动选择复制");
      }
    })();
  });
  const clearBtn = bar.createEl("button", { cls: "hb-diag-btn is-danger", text: "清空日志", attr: { type: "button" } });
  const disarmClear = (): void => {
    clearArmed = false;
    if (clearTimer !== null) window.clearTimeout(clearTimer);
    clearTimer = null;
    clearBtn.setText("清空日志");
    clearBtn.removeClass("is-armed");
  };
  clearBtn.addEventListener("click", () => {
    void (async () => {
      if (!clearArmed) {
        clearArmed = true;
        clearBtn.setText("再点一次确认清空");
        clearBtn.addClass("is-armed");
        if (clearTimer !== null) window.clearTimeout(clearTimer);
        clearTimer = window.setTimeout(disarmClear, 3000);
        return;
      }
      disarmClear();
      getRuntimeLog()?.clear();
      await flushRuntimeLog();
      new Notice("已清空错误日志（含已保存的历史）");
      renderAll();
    })();
  });

  function renderLogs(): void {
    const all = normalizeLogs(host);
    const scoped = all.filter((e) => inRange(e.ts, range));
    const shown = scoped.filter((e) => {
      if (levelFilter !== "all" && e.level !== levelFilter) return false;
      if (!query) return true;
      const hay = `${e.message} ${e.detail ?? ""} ${e.context ?? ""}`.toLowerCase();
      return hay.includes(query);
    });

    listEl.empty();
    panelCount.setText(
      `${shown.length} 条 · ${levelFilter === "all" ? "全部级别" : LEVEL_LABEL[levelFilter]} · ${rangeLabel(range)}` +
        (query ? " · 已搜索" : ""),
    );
    if (shown.length === 0) {
      const empty = listEl.createDiv({ cls: "hb-diag-empty" });
      empty.createEl("b", {
        text: scoped.length === 0 && !query && levelFilter === "all" ? "这个日期范围内没有日志" : "当前筛选下没有匹配的日志",
      });
      empty.createEl("span", {
        text: scoped.length === 0 && !query && levelFilter === "all"
          ? "运行正常时这里会保持安静；出现报错或警告后会自动记录。"
          : "试试放宽日期范围、切换级别，或清空搜索关键词。",
      });
      return;
    }
    for (const e of shown.slice(0, 100)) {
      const item = listEl.createEl("article", { cls: "hb-diag-entry" });
      item.dataset.level = e.level;
      const top = item.createDiv({ cls: "hb-diag-entry-top" });
      top.createSpan({ cls: "hb-diag-badge", text: LEVEL_LABEL[e.level] || e.level });
      top.createSpan({ cls: "hb-diag-time", text: e.time || new Date(e.ts).toLocaleString("zh-CN", { hour12: false }) });
      if (e.context) top.createSpan({ cls: "hb-diag-ctx", text: e.context });
      item.createDiv({ cls: "hb-diag-msg", text: e.message });
      if (e.detail) {
        const det = item.createEl("details", { cls: "hb-diag-detail" });
        det.createEl("summary", { text: "查看堆栈 / 上下文" });
        det.createEl("pre", { text: e.detail });
      }
    }
    if (shown.length > 100) {
      listEl.createDiv({ cls: "hb-diag-more", text: `只显示最近 100 条；完整内容见下方文本报告或使用筛选缩小范围。` });
    }
  }

  function renderAll(): void {
    const all = normalizeLogs(host);
    const scoped = all.filter((e) => inRange(e.ts, range));
    const errN = scoped.filter((e) => e.level === "error").length;
    const warnN = scoped.filter((e) => e.level === "warn").length;
    const infoN = scoped.filter((e) => e.level === "info").length;
    const dom = collectDomHealth(host.app);
    for (const [key, chip] of rangeChips) chip.toggleClass("is-active", key === currentPreset);
    for (const [key, chip] of levelChipEls) chip.toggleClass("is-active", key === levelFilter);

    heroPill.setText(errN > 0 ? `${errN} 个错误待看` : warnN > 0 ? `${warnN} 个警告` : "运行正常");
    heroPill.dataset.state = errN > 0 ? "error" : warnN > 0 ? "warn" : "ok";
    heroPill.title = errN > 0 ? "优先展开下方错误日志并复制完整报告" : "当前日期范围内没有错误";

    metaLine.setText(
      `插件 ${host.manifest.version || "未知"} · Obsidian ${getObsidianVersion()} · 缓存块 ${host.blocks?.length ?? 0} · 日志总数 ${all.length}`,
    );

    statEls.error.value.setText(String(errN));
    statEls.error.sub.setText(errN ? "需要优先处理" : "没有错误");
    statEls.warn.value.setText(String(warnN));
    statEls.warn.sub.setText(warnN ? "可稍后查看" : "没有警告");
    statEls.info.value.setText(String(infoN));
    statEls.info.sub.setText(infoN ? "运行记录" : "没有信息");
    statEls.dom.value.setText(dom.available ? `${dom.callouts} 个高亮块` : "未打开文档");
    statEls.dom.sub.setText(
      dom.available
        ? (dom.missing || dom.mismatched
            ? `缺失 blockId ${dom.missing} · 错位 ${dom.mismatched}`
            : `${dom.activeFile || "当前文档"} · 渲染正常`)
        : "打开一篇笔记后可实时检查",
    );
    statEls.dom.card.dataset.state = dom.available && (dom.missing > 0 || dom.mismatched > 0) ? "warn" : "ok";

    const text = buildDiagnosticReport(dhost as never, range);
    pre.textContent = text;
    renderLogs();
  }

  renderAll();
  modal.open();
}

/** 供冒烟/单测断言用：当前内核日志条数。 */
export function diagnosticLogCount(): number {
  return getRuntimeLog()?.getCount() ?? 0;
}

export type { DiagnosticEntry };