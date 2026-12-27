/**
 * 复盘模态（2026-12-24 · 豆包工作）
 *
 * 首页顶栏「复盘」按钮与命令面板（workbench-open-retro-modal）共用同一入口。
 * 只读全库 Markdown 的 mtime / metadataCache（标题、标签），不写库、不新增视图。
 */
import { Modal, Notice, TFile, setIcon, type App } from "obsidian";
import {
  buildRetroSummary,
  formatRetroCardText,
  formatRetroMarkdown,
  normalizeRetroTag,
  weekStartOf,
  type RetroFileInput,
  type RetroSummary,
} from "../core/retro-model";

function fmtDay(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export class RetroModal extends Modal {
  private appRef: App;

  constructor(app: App) {
    super(app);
    this.appRef = app;
  }

  onOpen(): void {
    this.modalEl.addClass("wb-retro-modal");
    const { contentEl } = this;
    contentEl.empty();
    let cardMode = false;
    const head = contentEl.createDiv({ cls: "wb-retro-head" });
    head.createSpan({ cls: "wb-retro-title", text: "本周复盘" });
    const acts = head.createDiv({ cls: "wb-retro-acts" });
    const refresh = acts.createEl("button", { cls: "wb-retro-btn", attr: { type: "button" } });
    setIcon(refresh.createSpan({ cls: "wb-retro-ico" }), "refresh-cw");
    refresh.createSpan({ text: "刷新" });
    const copy = acts.createEl("button", { cls: "wb-retro-btn", attr: { type: "button" } });
    setIcon(copy.createSpan({ cls: "wb-retro-ico" }), "clipboard-copy" );
    copy.createSpan({ text: "复制摘要" });
    const cardBtn = acts.createEl("button", { cls: "wb-retro-btn", attr: { type: "button", "aria-pressed": "false" } });
    const paintCardBtn = (): void => {
      cardBtn.empty();
      setIcon(cardBtn.createSpan({ cls: "wb-retro-ico" }), cardMode ? "list" : "layout-template");
      cardBtn.createSpan({ text: cardMode ? "返回详情" : "成品卡" });
    };
    paintCardBtn();
    const save = acts.createEl("button", { cls: "wb-retro-btn", attr: { type: "button" } });
    setIcon(save.createSpan({ cls: "wb-retro-ico" }), "save");
    save.createSpan({ text: "存为笔记" });
    const body = contentEl.createDiv({ cls: "wb-retro-body" });
    body.createDiv({ cls: "wb-retro-loading", text: "正在读取本周改动…" });

    let current: RetroSummary | null = null;
    let excerpt7d: number | null = null;
    let loadSeq = 0;
    let saving = false;
    const drawDetail = (s: RetroSummary): void => {
      current = s;
      body.empty();
      const cards = body.createDiv({ cls: "wb-retro-stats" });
      const stat = (label: string, value: string, sub: string): void => {
        const c = cards.createDiv({ cls: "wb-retro-stat" });
        c.createSpan({ cls: "wb-retro-stat-v", text: value });
        c.createSpan({ cls: "wb-retro-stat-l", text: label });
        c.createSpan({ cls: "wb-retro-stat-s", text: sub });
      };
      stat("本周改动", String(s.changedCount), `篇 / 全库 ${s.totalFiles} 篇`);
      stat("涉及标题", String(s.headings), "个标题");
      stat("本周任务", `${s.doneTasks}/${s.doneTasks + s.openTasks}`, "已完成 / 全部");
      stat("近 7 天摘录", excerpt7d === null ? "—" : String(excerpt7d), excerpt7d === null ? "高亮模块未就绪" : "高亮块新增");
      body.createDiv({
        cls: "wb-retro-period",
        text: `统计区间：${new Date(s.start).toLocaleDateString()}（周一）~ ${new Date(s.end).toLocaleDateString()}（今天）`,
      });
      if (s.topTags.length > 0) {
        const tagBox = body.createDiv({ cls: "wb-retro-section" });
        tagBox.createDiv({ cls: "wb-retro-h", text: `高频标签（${s.topTags.length}）` });
        const row = tagBox.createDiv({ cls: "wb-retro-tags" });
        for (const t of s.topTags) {
          const pill = row.createSpan({ cls: "wb-retro-tag" });
          pill.createSpan({ text: `#${t.name}` });
          pill.createSpan({ cls: "wb-retro-tag-n", text: String(t.count) });
        }
      }
      const listBox = body.createDiv({ cls: "wb-retro-section" });
      listBox.createDiv({ cls: "wb-retro-h", text: `最近改动（${s.recent.length}）` });
      if (s.recent.length === 0) {
        listBox.createDiv({ cls: "wb-retro-empty", text: "本周还没有改动记录，去写一条摘录或灵感吧。" });
      } else {
        for (const f of s.recent) {
          const row = listBox.createDiv({ cls: "wb-retro-row" });
          row.setAttribute("role", "button");
          row.setAttribute("tabindex", "0");
          const ico = row.createSpan({ cls: "wb-retro-row-ico" });
          setIcon(ico, "file-text");
          row.createSpan({ cls: "wb-retro-row-path", text: f.path.replace(/\.md$/i, "") });
          row.createSpan({ cls: "wb-retro-row-meta", text: `${fmtDay(f.mtime)} · ${f.headings} 个标题` });
          const open = (): void => {
            const file = this.appRef.vault.getAbstractFileByPath(f.path);
            if (file instanceof TFile) {
              this.close();
              void this.appRef.workspace.getLeaf(false).openFile(file);
            }
          };
          row.addEventListener("click", open);
          row.addEventListener("keydown", (ev: KeyboardEvent) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              open();
            }
          });
        }
      }
    };

    const copyText = (text: string, ok: string): void => {
      if (!text) {
        new Notice("还没有可复制的复盘摘要");
        return;
      }
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).then(() => new Notice(ok)).catch(() => {
          new Notice("复制失败，请手动选择文本");
        });
      } else {
        new Notice("当前环境不支持剪贴板复制");
      }
    };

    const drawCard = (s: RetroSummary): void => {
      current = s;
      body.empty();
      const card = body.createEl("article", { cls: "wb-retro-card", attr: { "aria-label": "本周复盘成品卡" } });
      const top = card.createDiv({ cls: "wb-retro-card-top" });
      top.createSpan({ cls: "wb-retro-card-kicker", text: "WEEKLY · 本周复盘" });
      top.createSpan({ cls: "wb-retro-card-range", text: `${fmtDay(s.start)} — ${fmtDay(s.end)}` });
      card.createDiv({ cls: "wb-retro-card-title", text: `${s.changedCount} 篇笔记，${s.headings} 个标题，是这一周留下的。` });
      const stats = card.createDiv({ cls: "wb-retro-card-stats" });
      const stat = (value: string, label: string, sub: string): void => {
        const cell = stats.createDiv({ cls: "wb-retro-card-stat" });
        cell.createSpan({ cls: "wb-retro-card-stat-v", text: value });
        cell.createSpan({ cls: "wb-retro-card-stat-l", text: label });
        cell.createSpan({ cls: "wb-retro-card-stat-s", text: sub });
      };
      stat(String(s.changedCount), "改动笔记", `全库 ${s.totalFiles} 篇`);
      stat(String(s.headings), "涉及标题", "个标题");
      stat(`${s.doneTasks}/${s.doneTasks + s.openTasks}`, "本周任务", s.openTasks ? `未完成 ${s.openTasks} 条` : "全部完成");
      stat(excerpt7d === null ? "—" : String(excerpt7d), "近 7 天摘录", excerpt7d === null ? "高亮模块未就绪" : "高亮块新增");
      if (s.topTags.length > 0) {
        const tags = card.createDiv({ cls: "wb-retro-card-tags" });
        for (const t of s.topTags.slice(0, 5)) {
          const pill = tags.createSpan({ cls: "wb-retro-tag" });
          pill.createSpan({ text: `#${t.name}` });
          pill.createSpan({ cls: "wb-retro-tag-n", text: `×${t.count}` });
        }
      }
      const list = card.createDiv({ cls: "wb-retro-card-list" });
      if (s.recent.length === 0) {
        list.createDiv({ cls: "wb-retro-card-empty", text: "本周还没有改动记录" });
      } else {
        for (const f of s.recent.slice(0, 4)) {
          const row = list.createDiv({ cls: "wb-retro-card-row" });
          row.createSpan({ cls: "wb-retro-card-dot", text: "·" });
          row.createSpan({ cls: "wb-retro-card-name", text: f.path.replace(/\.md$/i, "").split("/").pop() || f.path });
          row.createSpan({ cls: "wb-retro-card-meta", text: `${fmtDay(f.mtime)} · ${f.headings} 个标题` });
        }
      }
      const foot = card.createDiv({ cls: "wb-retro-card-foot" });
      foot.createSpan({ text: "工作台 · 本周复盘" });
      foot.createSpan({ text: new Date(s.end).toLocaleDateString() });
      const cardActs = body.createDiv({ cls: "wb-retro-card-acts" });
      const copyCard = cardActs.createEl("button", { cls: "wb-retro-card-copy", attr: { type: "button" } });
      setIcon(copyCard.createSpan({ cls: "wb-retro-ico" }), "clipboard-copy");
      copyCard.createSpan({ text: "复制卡片文案" });
      copyCard.addEventListener("click", () => copyText(formatRetroCardText(s, excerpt7d), "成品卡文案已复制，可直接粘贴分享"));
    };

    const draw = (s: RetroSummary): void => {
      if (cardMode) drawCard(s);
      else drawDetail(s);
    };

    const load = async (): Promise<void> => {
      const seq = ++loadSeq;
      body.empty();
      body.createDiv({ cls: "wb-retro-loading", text: "正在读取本周改动…" });
      try {
        const now = Date.now();
        const weekStart = weekStartOf(now);
        const files = this.appRef.vault.getMarkdownFiles().filter((f) => !f.path.startsWith(".obsidian/"));
        const stats = await Promise.all(
          files.map(async (f) => {
            let mtime = f.stat?.mtime ?? 0;
            // 性能：TFile.stat 是 Obsidian 常驻内存索引，万篇库不必逐篇 adapter.stat 走 IO；
            // 个别文件 stat 缺失时才回退一次磁盘读取。
            if (!mtime) {
              try {
                mtime = (await this.appRef.vault.adapter.stat(f.path))?.mtime ?? 0;
              } catch {
                mtime = 0;
              }
            }
            let doneTasks = 0;
            let openTasks = 0;
            if (mtime >= weekStart) {
              try {
                const text = await this.appRef.vault.cachedRead(f);
                for (const line of text.split("\n")) {
                  if (/^\s*[-*+]\s+\[[xX]\]\s+/.test(line)) doneTasks++;
                  else if (/^\s*[-*+]\s+\[\s\]\s+/.test(line)) openTasks++;
                }
              } catch {
                /* 单文件读取失败不影响整体 */
              }
            }
            const cache = this.appRef.metadataCache.getFileCache(f);
            const tags: string[] = [];
            for (const t of cache?.tags ?? []) {
              const n = normalizeRetroTag(t.tag);
              if (n) tags.push(n);
            }
            const fmTags = (cache?.frontmatter as any)?.tags;
            if (Array.isArray(fmTags)) for (const t of fmTags) tags.push(normalizeRetroTag(String(t)));
            else if (typeof fmTags === "string") for (const t of fmTags.split(/[,\s]+/)) tags.push(normalizeRetroTag(t));
            return { path: f.path, mtime, tags, headings: cache?.headings?.length ?? 0, doneTasks, openTasks } as RetroFileInput;
          })
        );
        if (seq !== loadSeq || !this.modalEl.isConnected) return;
        draw(buildRetroSummary(stats, now));
        try {
          const { readHighlight } = await import("../ui/hub-overview");
          const hl = await readHighlight(this.appRef);
          if (seq !== loadSeq || !this.modalEl.isConnected) return;
          excerpt7d = hl.installed ? (hl.excerpts7d || []).reduce((a, b) => a + (b || 0), 0) : null;
          draw(buildRetroSummary(stats, now));
        } catch {
          excerpt7d = null;
        }
      } catch (e) {
        console.error("[workbench] 复盘读取失败", e);
        body.empty();
        body.createDiv({ cls: "wb-retro-empty", text: "读取失败，请稍后重试。" });
      }
    };

    refresh.addEventListener("click", () => void load());
    cardBtn.addEventListener("click", () => {
      cardMode = !cardMode;
      cardBtn.setAttribute("aria-pressed", String(cardMode));
      paintCardBtn();
      if (current) draw(current);
    });
    copy.addEventListener("click", () => {
      copyText(current ? formatRetroMarkdown(current) : "", "复盘摘要已复制，可直接粘贴到日记");
    });
    save.addEventListener("click", () => {
      const s = current;
      if (!s) {
        new Notice("还没有可保存的复盘摘要");
        return;
      }
      if (saving) return; // 防连点生成多份重复复盘
      saving = true;
      save.disabled = true;
      void (async () => {
        try {
          const dir = "复盘";
          const adapter = this.appRef.vault.adapter;
          if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
          const day = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
          const base = `${dir}/复盘-${day}`;
          let path = `${base}.md`;
          let i = 2;
          while (await adapter.exists(path)) path = `${base}-${i++}.md`;
          const body = `<!-- 豆包工作 · 复盘模态自动生成 -->\n\n${formatRetroMarkdown(s)}\n`;
          const file = await this.appRef.vault.create(path, body);
          new Notice(`已存为笔记：${path}`);
          this.close();
          void this.appRef.workspace.getLeaf(false).openFile(file);
        } catch (e) {
          console.error("[workbench] 复盘保存失败", e);
          new Notice("保存复盘失败，可先用「复制摘要」手动粘贴");
        } finally {
          saving = false;
          if (save.isConnected) save.disabled = false;
        }
      })();
    });
    void load();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}