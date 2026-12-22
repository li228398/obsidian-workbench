// 切换条体检 · 样式实测与报告模态（豆包工作 2026-12-14 批一反馈）
// 背景：实机取证发现「导航弹窗面板透明叠字、切换条观感不对」，但仓内 styles.css 经
// scripts/css-integrity-scan.mjs 逐条体检干净（0 未闭合注释/字符串/括号）。
// 先量后改：与其猜根因，不如把实机的事实一次测出来——
//   ① :root 关键令牌是否解析；② 挂载到 body 的金丝雀实测 computed（不受截图分辨率糊弄）；
//   ③ document.styleSheets 里有没有我们的规则（判定 styles.css 是否被 Obsidian 真正加载）；
//   ④ 模态壳探针（临时开一个空 Modal，读 modalEl/modal-bg 的类名与 computed）。
// 报告以模态页展示，带「复制全文」按钮（用户点名：这种弹窗加复制）。
// 只做测量与展示：不碰业务逻辑、缓存、数据层、视图注册与命令入口。

import { copyToClipboard } from "../ui/clipboard";
import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import { applyModalLanguage } from "../ui/modal-language.ts";

export interface LeafFact {
  readonly ctor: string;
  readonly type: string;
  readonly connected: boolean;
  readonly childCount: number;
  readonly barInContent: boolean;
  readonly barInContainer: boolean;
}

export interface SwitcherFacts {
  readonly pluginId: string;
  readonly version: string;
  readonly totalViews: number;
  readonly openViews: number;
  readonly withBar: number;
  readonly moduleOff: readonly string[];
  readonly missing: ReadonlyArray<{ id: string; leaves: readonly LeafFact[] }>;
}

export interface StyleFacts {
  readonly vars: ReadonlyArray<readonly [string, string]>;
  readonly modalCanary: Record<string, string>;
  readonly barCanary: Record<string, string>;
  readonly btnCanary: Record<string, string>;
  readonly sheetTotal: number;
  readonly sheetHitToken: number;
  readonly sheetHitNav: number;
  readonly sheetHitBar: number;
  /** 日报风底材探针（批一反馈七）：纸纹 ::before 与模态内令牌解析 */
  readonly grainProbe: Record<string, string>;
  readonly modalShell: Record<string, string>;
}

/** 纯函数：把事实拼成报告文本（可单测；不在这里碰 DOM） */
export function buildAuditText(sw: SwitcherFacts, st: StyleFacts | null, nowIso: string): string {
  const lines: string[] = [];
  lines.push("=== 工作台 · 视图切换条 + 样式体检 ===");
  lines.push(`插件 ${sw.pluginId} · ${sw.version}`);
  lines.push(`全部视图 ${sw.totalViews} 个 · 已开 ${sw.openViews} 个 · 挂条 ${sw.withBar}/${sw.openViews}`);
  lines.push(`模块开关：${sw.moduleOff.length ? `关闭 ${sw.moduleOff.join(" / ")}` : "三个全开"}`);
  lines.push(sw.missing.length ? `缺条：${sw.missing.map((m) => m.id).join(", ")}` : "缺条：无");
  for (const m of sw.missing) {
    for (const lf of m.leaves) {
      const hint = !lf.connected ? "（contentEl 未挂入文档，疑似延迟视图/未真正渲染）" : lf.barInContainer ? "（条在容器但不在 contentEl）" : "";
      lines.push(
        `  └ ${m.id} | 类 ${lf.ctor} | 子元素 ${lf.childCount} | 在文档 ${lf.connected ? "是" : "否"} | contentEl 有条 ${lf.barInContent ? "是" : "否"} | 容器有条 ${lf.barInContainer ? "是" : "否"}${hint}`,
      );
    }
  }
  if (!st) {
    lines.push("--- 样式体检 ---");
    lines.push("（当前环境不支持 DOM 实测，跳过）");
    lines.push(`时间：${nowIso}`);
    return lines.join("\n");
  }
  lines.push("--- 样式体检（金丝雀挂 body 后读 computed）---");
  lines.push(":root 令牌解析：");
  for (const [k, v] of st.vars) lines.push(`  ${k} = ${v}`);
  lines.push(".wb-nav-modal 金丝雀：");
  for (const [k, v] of Object.entries(st.modalCanary)) lines.push(`  ${k} = ${v}`);
  lines.push("日报风底材探针（纸纹 ::before + 模态内令牌）：");
  for (const [k, v] of Object.entries(st.grainProbe ?? { note: "(无)" })) lines.push(`  ${k} = ${v}`);
  lines.push(".wb-switcher-bar 金丝雀：");
  for (const [k, v] of Object.entries(st.barCanary)) lines.push(`  ${k} = ${v}`);
  lines.push(".wb-switcher-bar__btn 金丝雀：");
  for (const [k, v] of Object.entries(st.btnCanary)) lines.push(`  ${k} = ${v}`);
  lines.push(`样式表：共 ${st.sheetTotal} 张；含 --wb-c-paper-warm 定义 ${st.sheetHitToken} 张，含 .wb-nav-modal 规则 ${st.sheetHitNav} 张，含 .wb-switcher-bar 规则 ${st.sheetHitBar} 张`);
  lines.push("（计数 0 = styles.css 没被 Obsidian 加载/解析；≥1 = 已加载，根因在别处）");
  lines.push("模态壳探针（临时空 Modal）：");
  for (const [k, v] of Object.entries(st.modalShell)) lines.push(`  ${k} = ${v}`);
  lines.push(`时间：${nowIso}`);
  return lines.join("\n");
}

const VAR_NAMES = [
  "--wb-c-paper-warm",
  "--wb-c-surface",
  "--wb-sp-2",
  "--wb-fs-13",
  "--wb-r-10",
  "--wb-elev-line",
] as const;

const SHEET_MARKERS = ["--wb-c-paper-warm:", ".wb-nav-modal", ".wb-switcher-bar"] as const;

function computedRecord(el: HTMLElement, props: readonly string[]): Record<string, string> {
  const cs = getComputedStyle(el);
  const out: Record<string, string> = {};
  for (const p of props) out[p] = (cs as unknown as Record<string, string>)[p] ?? "";
  return out;
}

/** DOM 实测：金丝雀 + 样式表扫描 + 模态壳探针；任何一步失败都降级为占位值 */
export function collectStyleFacts(app: App): StyleFacts {
  const fallback: StyleFacts = {
    vars: VAR_NAMES.map((n) => [n, "(测量失败)"] as const),
    modalCanary: { note: "(测量失败)" },
    barCanary: { note: "(测量失败)" },
    btnCanary: { note: "(测量失败)" },
    sheetTotal: -1,
    sheetHitToken: -1,
    sheetHitNav: -1,
    sheetHitBar: -1,
    grainProbe: { note: "(测量失败)" },
    modalShell: { note: "(测量失败)" },
  };
  try {
    const rootStyle = getComputedStyle(document.documentElement);
    const vars = VAR_NAMES.map(
      (n) => [n, rootStyle.getPropertyValue(n).trim() || "(空)"] as const,
    );

    // 金丝雀：挂到 body 才能继承 :root 令牌并命中插件规则；visibility:hidden 不影响 computed
    const mk = (cls: string): HTMLElement => {
      const el = document.createElement("div");
      el.className = cls;
      el.style.position = "absolute";
      el.style.top = "0";
      el.style.left = "0";
      el.style.visibility = "hidden";
      document.body.appendChild(el);
      return el;
    };
    const modalCanaryEl = mk("modal wb-nav-modal");
    const barCanaryEl = mk("wb-switcher-bar");
    const btnCanaryEl = document.createElement("button");
    btnCanaryEl.type = "button";
    btnCanaryEl.className = "wb-switcher-bar__btn";
    barCanaryEl.appendChild(btnCanaryEl);

    const modalCanary = computedRecord(modalCanaryEl, [
      "backgroundColor",
      "backgroundImage",
      "color",
      "width",
      "borderRadius",
      "boxShadow",
    ]);
    const barCanary = computedRecord(barCanaryEl, ["backgroundColor", "borderRadius", "margin", "padding", "gap", "boxShadow"]);
    const btnCanary = computedRecord(btnCanaryEl, ["borderTopWidth", "borderTopStyle", "backgroundColor", "width", "height"]);
    // 日报风底材探针（批一反馈七）：纸纹 ::before 是否真叠上、令牌在模态内解析成什么
    const grainCs = getComputedStyle(modalCanaryEl, "::before");
    const grainImg = grainCs.backgroundImage ?? "";
    const grainProbe: Record<string, string> = {
      beforeBackgroundImage: grainImg.includes("feTurbulence")
        ? `feTurbulence 已叠印（${grainImg.length} 字符）`
        : grainImg
          ? `其它图层：${grainImg.slice(0, 80)}`
          : "(无 ::before 图层)",
      beforeOpacity: grainCs.opacity ?? "",
      paperWarmInModal: getComputedStyle(modalCanaryEl).getPropertyValue("--wb-c-paper-warm").trim() || "(空)",
    };

    modalCanaryEl.remove();
    barCanaryEl.remove();

    // 样式表扫描：统计我们关心的规则真的进了浏览器没有
    let sheetTotal = 0;
    let hitToken = 0;
    let hitNav = 0;
    let hitBar = 0;
    for (const s of Array.from(document.styleSheets)) {
      sheetTotal += 1;
      let text = "";
      try {
        text = Array.from(s.cssRules)
          .map((r) => r.cssText)
          .join("\n");
      } catch {
        continue;
      }
      if (text.indexOf(SHEET_MARKERS[0]) >= 0) hitToken += 1;
      if (text.indexOf(SHEET_MARKERS[1]) >= 0) hitNav += 1;
      if (text.indexOf(SHEET_MARKERS[2]) >= 0) hitBar += 1;
    }

    // 模态壳探针：临时开一个空 Modal，读壳层事实后立刻关掉（同帧，不会闪到用户）
    const modalShell: Record<string, string> = {};
    try {
      const probe = new Modal(app);
      probe.onOpen = () => undefined;
      probe.onClose = () => undefined;
      probe.open();
      const shell = probe.modalEl as unknown as HTMLElement;
      const wrap = shell.parentElement;
      modalShell["modalEl.className"] = shell.className || "(空)";
      modalShell["modalEl.backgroundColor"] = getComputedStyle(shell).backgroundColor;
      modalShell["wrap.className"] = wrap?.className || "(无)";
      modalShell["wrap.backgroundColor"] = wrap ? getComputedStyle(wrap).backgroundColor : "(无)";
      modalShell["wrap.children"] = wrap ? Array.from(wrap.children).map((c) => c.className || c.tagName).join(" | ") : "(无)";
      probe.close();
    } catch (e) {
      modalShell["error"] = e instanceof Error ? e.message : String(e);
    }

    return {
      vars,
      modalCanary,
      barCanary,
      btnCanary,
      sheetTotal,
      sheetHitToken: hitToken,
      sheetHitNav: hitNav,
      sheetHitBar: hitBar,
      grainProbe,
      modalShell,
    };
  } catch {
    return fallback;
  }
}

/** 报告模态：文本可整段复制（用户点名「这种弹窗可以加上复制」） */
export class DiagnosticReportModal extends Modal {
  constructor(
    app: App,
    private readonly titleText: string,
    private readonly report: string,
    private readonly file?: string,
  ) {
    super(app);
  }

  onOpen(): void {
    applyModalLanguage(this, { size: "lg" });
    const { contentEl } = this;
    contentEl.createEl("h2", { text: this.titleText });
    const ta = contentEl.createEl("textarea");
    ta.value = this.report;
    ta.readOnly = true;
    ta.style.width = "100%";
    ta.style.height = "52vh";
    ta.style.fontFamily = "var(--font-monospace)";
    ta.style.fontSize = "12px";
    const bar = contentEl.createDiv({ cls: "wb-diagnostic-actions" });
    const copy = bar.createEl("button", { text: "复制全文" });
    copy.addEventListener("click", async () => {
      try {
        await copyToClipboard(this.report);
        new Notice("诊断已复制到剪贴板");
      } catch {
        ta.select();
        document.execCommand("copy");
        new Notice("已选中并复制");
      }
    });
    if (this.file) {
      bar.createEl("button", { text: "打开报告文件" }).addEventListener("click", () => {
        const adapter = this.app.vault.adapter as unknown as { getFullPath?: (p: string) => string };
        const full = adapter.getFullPath?.(this.file ?? "");
        if (full) window.open(`file:///${full.replace(/\\/g, "/")}`);
        else new Notice(this.file ?? "");
      });
    }
    bar.createEl("button", { text: "关闭" }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
