/**
 * 全量体检（只读 + 逐个打开视图）——2026-12-13 事故后新增的运行期诊断。
 *
 * 目的：不再靠「产物冒烟/视图数」冒充验收。逐个打开已注册视图，采样真实 DOM：
 *   · contentEl 是否有子节点、首屏文字是否为空
 *   · 根节点关键 class 是否命中 styles.css 规则
 *   · 打开期间新增的错误日志
 * 同时盘点命令注册表，检查「创建高亮块」「变动长卷」等关键入口是否真的存在。
 *
 * 报告一律先写盘，再弹可复制文本框；不靠一次性 Notice 传递长文本。
 */

import { copyToClipboard } from "../ui/clipboard";
import { App, Modal, Notice, WorkspaceLeaf } from "obsidian";
import { applyModalLanguage } from "../ui/modal-language.ts";
import { getRuntimeLog } from "../log/runtime-log.ts";
import type { LogEntry } from "../log/runtime-log.ts";
import { navIndex } from "../views/nav.ts";

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** 关键命令：少一条就说明对应功能入口真的没了，不是「换个名字」 */
const EXPECTED_COMMANDS: Array<{ id: string; label: string }> = [
  { id: "workbench-open-continuous-scroll", label: "打开：变动长卷" },
  { id: "workbench-open-search-console", label: "打开：检索台" },
  { id: "workbench-create-highlight", label: "创建高亮块（合一别名）" },
  { id: "highlight-blocks-add", label: "采集 · 新建高亮块（02 原名）" },
  { id: "workbench-open-log", label: "打开：错误与运行日志" },
  { id: "diagnose-view-switcher", label: "诊断视图切换条" },
  { id: "workbench-self-check", label: "状态自检" },
  { id: "workbench-view-nav", label: "视图导航" },
];

/** 模态抽查：只选只读 / 可取消的面板；执行后点关闭按钮，不留下弹窗。 */
const MODAL_PROBES: Array<{ id: string; label: string }> = [
  { id: "highlight-blocks-diagnostics", label: "02 诊断报告" },
  { id: "highlight-blocks-selfcheck", label: "02 全面自检" },
  { id: "highlight-blocks-open-topography", label: "02 用户画像" },
  { id: "highlight-blocks-open-frontline", label: "02 今日战线" },
  { id: "highlight-blocks-open-inbox", label: "02 收件箱" },
  { id: "highlight-blocks-export", label: "02 导出面板" },
  { id: "highlight-blocks-open-stream-strata", label: "02 溪流与地层" },
];

interface StyleStats {
  sheets: number;
  rules: number;
  runtimeStyle: boolean;
  cssLength: number;
}

/** 读样式表的真实规模：整份 CSS 被解析器吞掉时，rules 会显著低于 5000。 */
function styleStats(): StyleStats {
  let sheets = 0;
  let rules = 0;
  const count = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      rules++;
      const nested = (rule as CSSRule & { cssRules?: CSSRuleList }).cssRules;
      if (nested) count(nested);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      sheets++;
      count(sheet.cssRules);
    } catch {
      /* 跨域表读不到就跳过 */
    }
  }
  const runtime = document.getElementById("workbench-runtime-styles-obsidian-workbench");
  return {
    sheets,
    rules,
    runtimeStyle: !!runtime,
    cssLength: runtime instanceof HTMLStyleElement ? runtime.textContent?.length ?? 0 : 0,
  };
}

function classesOf(el: HTMLElement | null, limit = 80): string[] {
  if (!el) return [];
  const out: string[] = [];
  const walk = (node: HTMLElement, depth: number) => {
    if (out.length >= limit || depth > 6) return;
    for (const c of node.classList) if (!out.includes(c)) out.push(c);
    for (const child of Array.from(node.children)) {
      if (child instanceof HTMLElement) walk(child, depth + 1);
    }
  };
  walk(el, 0);
  return out;
}

/** 统计 document.styleSheets 里包含这些 class 的规则数（含 @media 内层）。排除全局壳，只算本视图自己的规则。 */
function countCssRules(classes: string[]): { hits: number; matched: string[] } {
  const common = /^(wb-view($|__)|wb-switcher-bar|wb-hcard|wb-stats|wb-btn|wb-view__)/;
  const interesting = classes.filter((c) => /^(hb|wb|vc|wk|ol|km|out|p02|hdd|wg|rc|was|gov|ob|hd)-/.test(c) && !common.test(c));
  if (!interesting.length) return { hits: 0, matched: [] };
  const matched = new Set<string>();
  let hits = 0;
  const scan = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      const anyRule = rule as CSSRule & { selectorText?: string; cssRules?: CSSRuleList };
      if (anyRule.selectorText) {
        for (const c of interesting) {
          if (anyRule.selectorText.includes(`.${c}`)) {
            hits++;
            matched.add(c);
            break;
          }
        }
      }
      if (anyRule.cssRules) scan(anyRule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      scan(sheet.cssRules);
    } catch {
      // 跨域样式表读不到，跳过；本插件自有样式一定可读
    }
  }
  return { hits, matched: Array.from(matched) };
}

function newEntries(since: Set<string>, startTs: number): LogEntry[] {
  const log = getRuntimeLog();
  if (!log) return [];
  return log.getAll().filter((e) => !since.has(e.id) && e.ts >= startTs && e.level !== "info");
}

interface ViewRow {
  id: string;
  label: string;
  module: string;
  result: string;
  children: number;
  height: number;
  cssHits: number;
  text: string;
  note: string;
}

async function inspectView(app: App, id: string, label: string, module: string): Promise<ViewRow> {
  const since = new Set((getRuntimeLog()?.getAll() ?? []).map((e) => e.id));
  const startTs = Date.now();
  let leaf: WorkspaceLeaf | null = null;
  try {
    leaf = app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: id, active: false });
    await sleep(900);
    const view = leaf.view as unknown as { contentEl?: HTMLElement };
    const el = view.contentEl;
    if (!el) {
      return { id, label, module, result: "无 contentEl", children: 0, height: 0, cssHits: 0, text: "", note: "" };
    }
    // 重视图（标签树按需拉历史等）首帧可能仍在加载：等加载文案消失再判定，最多多等 3s
    for (let i = 0; i < 12; i++) {
      const probe = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!/正在统计|正在加载|载入中/.test(probe) && probe.length > 8) break;
      await sleep(250);
    }
    const children = el.children.length;
    const text = (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 90);
    const height = Math.max(el.scrollHeight, Math.round(el.getBoundingClientRect().height));
    const classes = classesOf(el);
    const css = countCssRules(classes);
    const errs = newEntries(since, startTs);
    let result = "正常";
    if (children === 0) result = "空白（无子节点）";
    else if (css.hits === 0) result = "样式未命中";
    else if (height < 120) result = "内容区为空";
    else if (!text) result = "无文字";
    return {
      id,
      label,
      module,
      result,
      children,
      height,
      cssHits: css.hits,
      text,
      note: errs[0] ? `${errs[0].level}: ${errs[0].message}`.slice(0, 160) : "",
    };
  } catch (e) {
    return {
      id,
      label,
      module,
      result: "打开失败",
      children: 0,
      height: 0,
      cssHits: 0,
      text: "",
      note: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    };
  } finally {
    try {
      leaf?.detach();
    } catch {
      /* 诊断叶卸载失败不阻断 */
    }
  }
}

interface ModalRow {
  id: string;
  label: string;
  result: string;
  text: string;
  note: string;
}

async function inspectModal(app: App, commandId: string, label: string): Promise<ModalRow> {
  const since = new Set((getRuntimeLog()?.getAll() ?? []).map((e) => e.id));
  const startTs = Date.now();
  const before = new Set(
    Array.from(document.querySelectorAll<HTMLElement>(".modal-container, [id$='modal-container'], .hb-modal")).map(
      (el) => el,
    ),
  );
  try {
    const executed = (
      app as unknown as { commands: { executeCommandById: (id: string) => unknown } }
    ).commands.executeCommandById(`obsidian-workbench:${commandId}`);
    await sleep(900);
    const containers = Array.from(
      document.querySelectorAll<HTMLElement>(".modal-container, [id$='modal-container'], .hb-modal"),
    );
    const opened = containers.filter((el) => !before.has(el));
    const modal = opened[opened.length - 1];
    const errs = newEntries(since, startTs);
    if (!modal) {
      return {
        id: commandId,
        label,
        result: executed === false ? "命令不存在" : "未打开",
        text: "",
        note: errs[0] ? `${errs[0].level}: ${errs[0].message}`.slice(0, 160) : "",
      };
    }
    const text = (modal.innerText || "").replace(/\s+/g, " ").trim().slice(0, 100);
    const styled = countCssRules(classesOf(modal));
    let result = "正常";
    if (!text) result = "空白";
    else if (styled.hits === 0) result = "样式未命中";
    const closeBtn = modal.querySelector<HTMLElement>(
      ".modal-close-button, .wb-modal-close, button[aria-label='Close'], button[aria-label='关闭']",
    );
    if (closeBtn) closeBtn.click();
    else modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
    await sleep(120);
    return {
      id: commandId,
      label,
      result,
      text,
      note: errs[0] ? `${errs[0].level}: ${errs[0].message}`.slice(0, 160) : "",
    };
  } catch (e) {
    return {
      id: commandId,
      label,
      result: "执行失败",
      text: "",
      note: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    };
  }
}

export interface FullDiagnosticResult {
  report: string;
  rows: ViewRow[];
  modals: ModalRow[];
  file: string;
}

export async function runFullDiagnostic(app: App): Promise<FullDiagnosticResult> {
  const startedAt = new Date();
  const beforeActive = app.workspace.getActiveFile();
  const nav = navIndex();
  const ids = Array.from(nav.keys());
  const styles = styleStats();

  const rows: ViewRow[] = [];
  const progressDir = `${app.vault.configDir}/workbench-diagnostics`;
  const progressPath = `${progressDir}/progress.json`;
  const writeProgress = async (done: number, last: string, phase: string) => {
    try {
      if (!(await app.vault.adapter.exists(progressDir))) await app.vault.adapter.mkdir(progressDir);
      await app.vault.adapter.write(
        progressPath,
        JSON.stringify({ startedAt: startedAt.toISOString(), phase, done, total: ids.length, last }, null, 2),
      );
    } catch {
      /* 进度写盘失败不影响体检 */
    }
  };
  await writeProgress(0, "开始", "views");
  for (const id of ids) {
    const info = nav.get(id);
    if (!info) continue;
    rows.push(await inspectView(app, id, info.view.label, info.module));
    await writeProgress(rows.length, info.view.label, "views");
    // 每开一个都让 UI 呼吸一下，避免 52 个连续 setViewState 把主线程压死
    await sleep(120);
  }

  await writeProgress(rows.length, "视图完成", "modals");
  const modals: ModalRow[] = [];
  for (const probe of MODAL_PROBES) {
    modals.push(await inspectModal(app, probe.id, probe.label));
    await writeProgress(modals.length, probe.label, "modals");
    await sleep(150);
  }
  await writeProgress(modals.length, "完成", "report");

  if (beforeActive) {
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => {
      const v = l.view as unknown as { file?: { path?: string } };
      return v.file?.path === beforeActive.path;
    });
    if (leaf) app.workspace.setActiveLeaf(leaf, { focus: true });
  }

  const commandKeys = Object.keys(
    (app as unknown as { commands: { commands: Record<string, unknown> } }).commands.commands,
  );
  const wbCommands = commandKeys.filter((k) => k.startsWith("obsidian-workbench:"));
  const commandRows = EXPECTED_COMMANDS.map((c) => {
    const hit = commandKeys.some((k) => k === c.id || k.endsWith(`:${c.id}`));
    return `| ${c.label} | \`${c.id}\` | ${hit ? "有" : "**缺失**"} |`;
  });

  const bad = rows.filter((r) => r.result !== "正常");
  const badModals = modals.filter((r) => r.result !== "正常");
  const lines: string[] = [
    "# 工作台 · 全量体检报告",
    "",
    `- 生成时间：${startedAt.toLocaleString()}`,
    `- 插件：obsidian-workbench @ 0.1.0`,
    `- 样式表：${styles.sheets} 张 · ${styles.rules} 条规则 · 运行期注入 ${styles.runtimeStyle ? "有" : "无"}（${styles.cssLength} 字符）`,
    `- 视图：${rows.length} 个（正常 ${rows.length - bad.length} / 异常 ${bad.length}）`,
    `- 模态抽查：${modals.length} 个（正常 ${modals.length - badModals.length} / 异常 ${badModals.length}）`,
    `- 命令：本插件注册 ${wbCommands.length} 条`,
    `- 关键入口缺失：${commandRows.filter((l) => l.includes("缺失")).length} 条`,
    "",
    "## 一、视图逐项",
    "",
    "| 视图 | id | 模块 | 结果 | 子节点 | 首屏高度 | CSS 命中规则 | 首屏文字 | 备注 |",
    "|---|---|---|---|---:|---:|---:|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.label} | \`${r.id}\` | ${r.module} | ${r.result} | ${r.children} | ${r.height} | ${r.cssHits} | ${r.text.replace(/\|/g, "\\|")} | ${r.note.replace(/\|/g, "\\|")} |`,
    ),
    "",
    "## 二、模态抽查",
    "",
    "| 面板 | 命令 id | 结果 | 首屏文字 | 备注 |",
    "|---|---|---|---|---|",
    ...modals.map(
      (r) =>
        `| ${r.label} | \`${r.id}\` | ${r.result} | ${r.text.replace(/\|/g, "\\|")} | ${r.note.replace(/\|/g, "\\|")} |`,
    ),
    "",
    "## 三、关键命令入口",
    "",
    "| 功能 | 命令 id | 状态 |",
    "|---|---|---|",
    ...commandRows,
    "",
    "## 四、结论",
    "",
    bad.length
      ? `有 ${bad.length} 个视图未通过：\n` +
        bad.map((r) => `- **${r.label}**（\`${r.id}\`）：${r.result}${r.note ? ` —— ${r.note}` : ""}`).join("\n")
      : `全部 ${rows.length} 个视图通过本轮采样（有子节点、样式命中、首屏有文字）。`,
    "",
    badModals.length
      ? `有 ${badModals.length} 个模态未通过：\n` +
        badModals.map((r) => `- **${r.label}**（\`${r.id}\`）：${r.result}${r.note ? ` —— ${r.note}` : ""}`).join("\n")
      : `全部 ${modals.length} 个抽查模态打开后有文字、样式命中。`,
    "",
    "> 说明：本报告证明「打开后首屏 DOM / 样式 / 命令入口 / 指定模态可开」四件事；复杂交互（拖拽、右键菜单、提交写入）仍需逐项手测。",
  ];
  const report = lines.join("\n");

  const dir = `${app.vault.configDir}/workbench-diagnostics`;
  const file = `${dir}/full-pass-${startedAt.toISOString().replace(/[:.]/g, "-")}.md`;
  try {
    if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
    await app.vault.adapter.write(file, report);
  } catch (e) {
    new Notice(`体检报告写盘失败：${e instanceof Error ? e.message : String(e)}`);
  }

  return { report, rows, modals, file };
}

export class FullDiagnosticModal extends Modal {
  constructor(
    app: App,
    private readonly result: FullDiagnosticResult,
  ) {
    super(app);
  }

  onOpen(): void {
    applyModalLanguage(this, { size: "lg" });
    const { contentEl } = this;
    contentEl.createEl("h2", { text: "工作台 · 全量体检报告" });
    const summary = contentEl.createEl("p");
    const bad = this.result.rows.filter((r) => r.result !== "正常").length;
    const badModals = this.result.modals.filter((r) => r.result !== "正常").length;
    summary.setText(
      `视图 ${this.result.rows.length} 个，异常 ${bad} 个；模态 ${this.result.modals.length} 个，异常 ${badModals} 个。报告已写入 ${this.result.file}`,
    );
    const ta = contentEl.createEl("textarea");
    ta.value = this.result.report;
    ta.readOnly = true;
    ta.style.width = "100%";
    ta.style.height = "52vh";
    ta.style.fontFamily = "var(--font-monospace)";
    ta.style.fontSize = "12px";
    const bar = contentEl.createDiv({ cls: "wb-diagnostic-actions" });
    const copy = bar.createEl("button", { text: "复制报告" });
    copy.addEventListener("click", async () => {
      try {
        await copyToClipboard(this.result.report);
        new Notice("报告已复制到剪贴板");
      } catch {
        ta.select();
        document.execCommand("copy");
        new Notice("已选中并复制");
      }
    });
    const openFile = bar.createEl("button", { text: "打开报告文件" });
    openFile.addEventListener("click", () => {
      const adapter = this.app.vault.adapter as unknown as { getFullPath?: (p: string) => string };
      const full = adapter.getFullPath?.(this.result.file);
      if (full) window.open(`file:///${full.replace(/\\/g, "/")}`);
      else new Notice(this.result.file);
    });
    bar.createEl("button", { text: "关闭" }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
