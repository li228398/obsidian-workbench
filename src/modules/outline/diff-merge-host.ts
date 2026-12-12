// diff / merge 串接层（M2-11）
//
// 这一层**不是**搬迁件，而是旧 `main.ts` 里那六个"宿主动作"的等价实现：
//   openDirectContentDiff / ignoreHeading / unignoreHeading / showAllDuplicates /
//   exportHtmlReport / rebuildIndex / onMergeCompleted
//
// 为什么不能搬：它们全长在旧插件主类上，旧主类同时是 Plugin 生命周期、设置系统、
// 命令注册、编辑器装饰的宿主 —— 整类搬过来等于把旧插件再建一遍。
// 所以这里只按旧实现**逐句照抄语义**（连注释里的坑一起抄），换掉的只有"拿东西的方式"：
//   `this.app`   → 装配根给的 App 门面
//   `this.settings` → 桥的设置对象（键名仍是旧名）
//   `this.highlighter` / 状态栏 / 字数视图刷新 → 新世界没有这些装饰层，明确省略并记档
//
// 纪律：这个文件里出现的每个动作都必须能在旧 main.ts 里指到行号；不许"顺手优化"。

import { Notice, TFile } from "obsidian";
import type { App, PluginManifest } from "obsidian";
import { MergeExporter } from "./ports/03/merge-exporter.ts";
import { TaskManager } from "./ports/03/task-manager.ts";
import { DiffModal } from "./ports/03/diff-modal.ts";
import { DiffEngine } from "./ports/03/diff-engine.ts";
import type { DiffTarget } from "./ports/03/diff-modal.ts";
import type { HeadingIndex } from "./ports/03/heading-index.ts";
import type { HeadingInfo, IgnoredHeading } from "./ports/03/types.ts";
import type { LegacyAppPort } from "./legacy-bridge.ts";
import { PLUGIN_ID } from "../../core/identity.ts";

export interface DiffMergeHostDeps {
  /** 装配根造的 App 门面（读 + 合并必需的写面） */
  readonly app: LegacyAppPort;
  readonly headingIndex: HeadingIndex;
  /** 桥的设置对象：键名是旧插件的字段名 */
  readonly settings: Record<string, any>;
  readonly saveSettings: () => Promise<void>;
  readonly jumpToHeading: (path: string, line: number) => Promise<void>;
  /** 任务表落在插件目录里，得知道插件 id 与目录 */
  readonly manifest: PluginManifest;
}

export class DiffMergeHost {
  /** 搬迁件签名写死 `App`，门面在运行期就是 App 的子集，这里按类型对齐一次 */
  readonly app: App;
  readonly headingIndex: HeadingIndex;
  readonly mergeExporter: MergeExporter;
  readonly taskManager: TaskManager;

  private readonly settings: Record<string, any>;
  private readonly saveSettings: () => Promise<void>;
  private readonly jump: (path: string, line: number) => Promise<void>;

  constructor(deps: DiffMergeHostDeps) {
    this.app = deps.app as unknown as App;
    this.headingIndex = deps.headingIndex;
    this.settings = deps.settings;
    this.saveSettings = deps.saveSettings;
    this.jump = deps.jumpToHeading;
    this.mergeExporter = new MergeExporter(this as unknown as ConstructorParameters<typeof MergeExporter>[0]);
    this.taskManager = new TaskManager(this.app, deps.manifest);
    // 任务表也是"读盘不发通知"的类型，晚读会永久空着 —— 起来就读
    void this.taskManager.load().catch(() => undefined);
  }

  saveNow(): Promise<void> {
    return this.taskManager.saveNow().catch(() => undefined);
  }

  // ===== 索引 =====

  /**
   * 旧 main.ts:2337 `rebuildIndex(reason)`。
   * 旧实现的三道闸（单例合并 / auto 5s 节流 / 单条进度 Notice）都属于"满屏 Notice"那类
   * 编辑器侧体验，新插件没有进度提示层；这里保留最要紧的一条：**并发只跑一次**。
   */
  private rebuilding: Promise<void> | null = null;

  rebuildIndex(): Promise<void> {
    if (this.rebuilding) return this.rebuilding;
    this.rebuilding = this.headingIndex
      .buildFull()
      .then(() => {
        const ignored = (this.settings.ignoredHeadings ?? []) as IgnoredHeading[];
        this.headingIndex.setIgnoredTitlesFromHeadings(ignored);
      })
      .finally(() => {
        this.rebuilding = null;
      });
    return this.rebuilding;
  }

  // ===== 跳转 =====

  /** 旧 main.ts:2606 `jumpToHeading`：复用的那套 workspace/editor 逻辑由核心 navigate 顶替 */
  jumpToHeading(filePath: string, line: number): Promise<void> {
    return this.jump(filePath, line);
  }

  // ===== 合并后联动 =====

  /** 旧 main.ts:4199 `onMergeCompleted`：合并完成后自动关闭相关待办 */
  onMergeCompleted(coreTitle: string): void {
    const closed = this.taskManager.autoResolveByCore(coreTitle);
    if (closed) new Notice(`已自动关闭「${coreTitle}」相关待办任务`);
    // 旧插件这里还要刷新状态栏、文档横幅、重定位收藏（bookmarkResolver 本批未接）；
    // 前两个在新插件不存在，第三个记缺口。
  }

  // ===== 忽略清单 =====

  /** 旧 main.ts:4605 `ignoreHeading` */
  async ignoreHeading(headingInfo: HeadingInfo): Promise<void> {
    const coreTitle = headingInfo.coreTitle;
    if (this.headingIndex.isIgnored(coreTitle)) {
      new Notice("此标题已经被忽略了。");
      return;
    }

    const entry: IgnoredHeading = {
      target: coreTitle,
      original: headingInfo.original,
      coreTitle,
      filePath: headingInfo.filePath,
      scope: "global",
      ignoredAt: Date.now(),
    };
    // 桥里 `ignoredHeadings` 是稳定数组（push 就地生效），`ignoredTitles` 是它的派生视图
    this.settings.ignoredHeadings.push(entry);
    this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
    await this.saveSettings();

    // 旧版这里有"撤销"按钮的 Notice；新插件没有撤销条，改为普通提示 ——
    // 取消忽略的入口仍在重复浏览器里（同一张清单），功能没丢，只是少了一步快捷撤销。
    new Notice(`已忽略标题："${headingInfo.original}"`);
  }

  /** 旧 main.ts:4640 `unignoreHeading` */
  async unignoreHeading(coreTitle: string): Promise<void> {
    const list = this.settings.ignoredHeadings as IgnoredHeading[];
    const kept = list.filter((h) => h.coreTitle !== coreTitle);
    list.splice(0, list.length, ...kept);
    this.headingIndex.setIgnoredTitlesFromHeadings(list);
    await this.saveSettings();
    new Notice("已取消忽略标题");
  }

  // ===== 报告 =====

  /** 旧 main.ts:4670 `showAllDuplicates`：整库重复摊成一份 Markdown 报告 */
  showAllDuplicates(): void {
    const exactGroups = this.headingIndex.getExactGroups();
    const similarGroups = this.headingIndex.getSimilarGroups();

    const lines: string[] = [];

    lines.push(`# 重复大纲检测报告`);
    lines.push(`_生成时间: ${new Date().toLocaleString("zh-CN")}_`);
    lines.push("");

    const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
    lines.push(`## 📊 统计摘要`);
    lines.push(`- 完全重复组: ${exactGroups.size} 组，共 ${totalExactHeadings} 个标题`);
    lines.push(`- 相似标题组: ${similarGroups.length} 组`);
    lines.push(`- 全库标题总数: ${this.headingIndex.getAllHeadings().length}`);
    lines.push("");

    lines.push(`---`);
    lines.push("");
    lines.push(`## 🔴 完全重复 (${exactGroups.size} 组)`);
    lines.push("");

    for (const [title, infos] of exactGroups) {
      lines.push(`### "${title}" (出现 ${infos.length} 次)`);
      for (const info of infos) {
        lines.push(`- [[${info.filePath}]] (第 ${info.position.startLine + 1} 行)`);
      }
      lines.push("");
    }

    if (similarGroups.length > 0) {
      lines.push(`---`);
      lines.push("");
      lines.push(`## 🟠 相似标题组 (${similarGroups.length} 组)`);
      lines.push("");

      for (const group of similarGroups) {
        const titles = Array.from(group);
        lines.push(`### 相似组 (${titles.length} 个相似标题)`);
        for (const title of titles) {
          lines.push(`- "${title}"`);
        }
        lines.push("");
      }
    }

    const content = lines.join("\n");

    const fileName = `重复大纲报告-${Date.now()}.md`;
    this.app.vault
      .create(fileName, content)
      .then((newFile) => {
        (this.app.workspace.getLeaf("tab") as { openFile(file: unknown): Promise<void> }).openFile(newFile);
        new Notice("重复报告已生成！");
      })
      .catch((e) => {
        console.error("[HDD] 生成重复报告失败:", e);
        new Notice("生成重复报告失败，详情见控制台。");
      });
  }

  /** 旧 main.ts:4728 `exportHtmlReport`：同一份数据导出成独立 HTML */
  async exportHtmlReport(): Promise<void> {
    const exactGroups = this.headingIndex.getExactGroups();
    const similarGroups = this.headingIndex.getSimilarGroups();
    const totalHeadings = this.headingIndex.getAllHeadings().length;
    const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
    const totalSimilarTitles = similarGroups.reduce((s, g) => s + g.size, 0);

    let html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>重复大纲检测报告</title>
<style>
body { font-family: -apple-system, "Microsoft YaHei", sans-serif; max-width: 900px; margin: 2em auto; padding: 0 1em; color: #333; background: #fafafa; }
h1 { color: #c0392b; border-bottom: 2px solid #e74c3c; padding-bottom: 0.3em; }
h2 { color: #e67e22; margin-top: 1.5em; }
h3 { color: #555; font-size: 1.1em; }
.stat-box { background: #fff; border-radius: 8px; padding: 16px; margin: 12px 0; box-shadow: 0 1px 3px rgba(0,0,0,0.1); display: flex; gap: 24px; flex-wrap: wrap; }
.stat-item { text-align: center; min-width: 100px; }
.stat-num { font-size: 2em; font-weight: bold; }
.stat-num.exact { color: #e74c3c; }
.stat-num.similar { color: #f39c12; }
.stat-label { font-size: 0.85em; color: #888; }
.group-box { background: #fff; border-radius: 8px; padding: 12px 16px; margin: 8px 0; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
.file-link { color: #2980b9; }
.similar-group { border-left: 3px solid #f39c12; padding-left: 12px; margin: 8px 0; }
.meta { color: #999; font-size: 0.85em; border-bottom: 1px dotted #ddd; padding-bottom: 0.5em; margin-bottom: 1em; }
</style>
</head>
<body>
<h1>📋 重复大纲检测报告</h1>
<p class="meta">生成时间: ${new Date().toLocaleString("zh-CN")} | 全库标题总数: ${totalHeadings}</p>

<div class="stat-box">
<div class="stat-item"><div class="stat-num exact">${exactGroups.size}</div><div class="stat-label">完全重复组</div></div>
<div class="stat-item"><div class="stat-num exact">${totalExactHeadings}</div><div class="stat-label">重复标题数</div></div>
<div class="stat-item"><div class="stat-num similar">${similarGroups.length}</div><div class="stat-label">相似标题组</div></div>
<div class="stat-item"><div class="stat-num similar">${totalSimilarTitles}</div><div class="stat-label">相似标题数</div></div>
</div>

<h2>🔴 完全重复 (${exactGroups.size} 组)</h2>
`;

    for (const [title, infos] of exactGroups) {
      html += `<div class="group-box"><h3>"${escapeHtml(title)}" — ${infos.length} 次出现</h3><ul>`;
      for (const info of infos) {
        html += `<li><span class="file-link">${escapeHtml(info.filePath)}</span> (第 ${info.position.startLine + 1} 行)</li>`;
      }
      html += `</ul></div>\n`;
    }

    if (similarGroups.length > 0) {
      html += `<h2>🟠 相似标题组 (${similarGroups.length} 组)</h2>\n`;
      for (const group of similarGroups) {
        const titles = Array.from(group);
        html += `<div class="group-box similar-group"><h3>${titles.length} 个相似标题</h3><ul>`;
        for (const title of titles) {
          html += `<li>"${escapeHtml(title)}"</li>`;
        }
        html += `</ul></div>\n`;
      }
    }

    html += `</body></html>`;

    const fileName = `重复大纲报告-${Date.now()}.html`;
    const file = await this.app.vault.create(fileName, html);
    (this.app.workspace.getLeaf("tab") as { openFile(f: unknown): Promise<void> }).openFile(file);
    new Notice("HTML 报告已导出！");
  }

  // ===== 内容对比 =====

  /** 旧 main.ts:4066 `openDirectContentDiff` */
  async openDirectContentDiff(headingInfos: HeadingInfo[]): Promise<void> {
    // H10 修复（照抄）：frontmatter 来源的 HeadingInfo 没有 contentRange 且 position 全为 0，
    // extractHeadingContent 会回退成"第 1 行到文末"，把整篇文档当成该标题的正文。
    const infos = headingInfos.filter((i) => i.from !== "frontmatter");
    if (infos.length < 2) {
      new Notice("至少需要 2 个有正文的标题才能对比内容（frontmatter 标题无正文，已排除）。");
      return;
    }

    try {
      const localInfo = infos[0]!;
      const localFile = this.app.vault.getAbstractFileByPath(localInfo.filePath);
      if (!(localFile instanceof TFile)) {
        new Notice(`找不到文件: ${localInfo.filePath}`);
        return;
      }

      const localContent = await this.app.vault.read(localFile);
      const localText = DiffEngine.extractHeadingContent(localContent, localInfo);

      const targets: DiffTarget[] = [];
      for (let i = 1; i < infos.length; i++) {
        const other = infos[i]!;
        const otherFile = this.app.vault.getAbstractFileByPath(other.filePath);
        if (!(otherFile instanceof TFile)) continue;

        const similarity = this.headingIndex.getSimilarity(localInfo.coreTitle, other.coreTitle);
        targets.push({ file: otherFile, headingInfo: other, similarity });
      }

      if (targets.length === 0) {
        new Notice("无法读取任何对比目标文件。");
        return;
      }

      const firstTarget = targets[0]!;
      const remoteContent = await this.app.vault.read(firstTarget.file);
      const remoteText = DiffEngine.extractHeadingContent(remoteContent, firstTarget.headingInfo);

      const { result: diffResult, summary } = DiffEngine.computeDiff(
        localText,
        remoteText,
        localInfo.filePath,
        firstTarget.file.path,
        localInfo.original,
        firstTarget.headingInfo.original,
        firstTarget.similarity,
        { ignoreWhitespace: Boolean(this.settings.flatIgnoreWhitespace) },
        contentStartOffset(localInfo),
        contentStartOffset(firstTarget.headingInfo),
      );

      const modal = new DiffModal(
        this.app,
        this,
        diffResult,
        summary,
        targets,
        () => {
          void this.mergeExporter.previewAndMerge(localInfo, infos);
        },
        localInfo,
        localFile,
        infos,
      );
      modal.open();
    } catch (e) {
      console.error("Direct content diff error:", e);
      const errMsg = e instanceof Error ? e.message : String(e);
      new Notice(`内容对比失败: ${errMsg}`);
    }
  }
}

/** 旧 main.ts:2322 `contentStartOffset`：正文首行在文件中的 0-based 行号 */
function contentStartOffset(info: HeadingInfo): number {
  return info.contentRange?.startLine ?? info.position.startLine + 1;
}

/** 旧 main.ts:4799 `escapeHtml` */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** 新插件里"插件"这个概念只剩 id 与目录：任务表按它定位 `<插件目录>/duplicate-tasks.json` */
export function workbenchManifest(configDir: string): PluginManifest {
  return {
    id: PLUGIN_ID,
    name: "工作台",
    version: "0.0.0",
    minAppVersion: "1.5.0",
    description: "",
    author: "",
    dir: `${configDir}/plugins/${PLUGIN_ID}`,
  } as PluginManifest;
}
