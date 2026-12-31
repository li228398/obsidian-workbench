// 编年史独立视图（v6 设计系统首个产品级样板 · P1-1b 加厚）
//
// 定位：把「事实账本 chronicle → 纯函数 chronicle-story/chronicle-view-core → 叙事面板」
// 这条能力，做成可读、可点、可回溯的知识生长史，而不是只有一排圆点的 demo。
//
// 工程纪律（样板即标尺）：
//   - 骨架复用 .wb-view，本视图私有样式统一在 .wb-chronicle 命名空间；
//   - 颜色/状态一律走 data-* 变体，0 内联样式色值、0 !important；
//   - 数据驱动的动态位置/比例通过 CSS 变量（--p / --pct）传入；
//   - 工具行收敛为单行：搜索框占满 + 单个漏斗筛选，移动端不换行。

import { ItemView, Notice, setIcon, TFile, type WorkspaceLeaf } from "obsidian";
import { chronicle, type ChronicleRecord } from "./ports/01/core/chronicle";
import { markSeason } from "../../core/tokens/season";
import {
  computeConcentration,
  computeFreshness,
  dayKeyOf,
  detectBeats,
  type Beat,
  type BeatKind,
  type Concentration,
  type Freshness,
} from "./ports/01/core/chronicle-story";
import {
  beatMonth,
  beatRecords,
  describeRecord,
  monthPulses,
  peakHour,
  recentRecords,
  recordIcon,
  relativeTime,
  shortPath,
  topFiles,
} from "./chronicle-view-core";
import { openMoreMenu, type MoreMenuItem } from "./ports/01/ui/more-menu";
import { buildEmptyState } from "./ports/01/ui/empty-state";
import { headCollapseStore, mountHeadCard } from "../../core/ui/head-card.ts";
import { distinctCount, summarizeTimes } from "../../core/stats/time-stats.ts";

export const CHRONICLE_VIEW_TYPE = "workbench-changelog-chronicle";

const BEAT_KIND_META: Readonly<Record<BeatKind, { label: string; icon: string }>> = {
  burst: { label: "集中爆发", icon: "flame" },
  bigday: { label: "大日子", icon: "star" },
  silent: { label: "静默月", icon: "moon" },
};

const FRESH_TONE_META: Readonly<Record<string, { label: string }>> = {
  fresh: { label: "新鲜" },
  revisit: { label: "重温" },
  dormant: { label: "沉睡" },
};

const TREND_META: Readonly<Record<Freshness["trend"], string>> = {
  thicker: "休眠带变厚",
  thinner: "休眠带收窄",
  flat: "大体持平",
};

/** 稳定标识一个节拍：日键优先，其次月键，最后退回时间戳。 */
function beatKey(beat: Beat): string {
  return beat.dayKey ?? beat.monthKey ?? String(beat.at);
}

/** 视图内交互状态：搜索词 + 节拍类型筛选（空集合 = 全部）+ 月份聚焦。 */
interface ChronicleState {
  query: string;
  beatKinds: ReadonlySet<BeatKind>;
  focusMonth: string | null;
}

export default class ChronicleView extends ItemView {
  private searchTimer: number | null = null;
  private searchComposing = false;
  private searchCaret: { s: number; e: number } | null = null;
  private state: ChronicleState = { query: "", beatKinds: new Set(), focusMonth: null };
  private readonly headCollapse = headCollapseStore("chronicle");
  private refreshTimer: number | null = null;
  /** 当前展开详情的节拍标识，用于再次点击收起。 */
  private expandedKey: string | null = null;
  /** 渲染序号：异步取数回来时，过期的渲染直接丢弃，避免竞态覆盖。 */
  private renderSeq = 0;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  getViewType(): string {
    return CHRONICLE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "编年史";
  }

  getIcon(): string {
    return "history";
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    this.contentEl.addClass("wb-view");
    this.contentEl.setAttr("data-wb-view", CHRONICLE_VIEW_TYPE);
    markSeason(this.contentEl);

    // 账本在文件增删改、重命名后追加新事实：监听 vault 事件，防抖重建。
    this.registerEvent(this.app.vault.on("modify", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh()));

    void this.render();
  }

  async onClose(): Promise<void> {
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    await super.onClose();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => void this.render(), 300);
  }

  // ── 渲染主流程 ───────────────────────────────────────────────

  private async render(): Promise<void> {
    if (this.searchComposing) return;
    const seq = ++this.renderSeq;
    const records = await chronicle.getAll();
    if (seq !== this.renderSeq) return;

    const scroller = this.contentEl.closest<HTMLElement>(".workspace-leaf-content") ?? null;
    const scrollEl = scroller?.querySelector<HTMLElement>(".view-content") ?? null;
    const scrollTop = scrollEl ? scrollEl.scrollTop : 0;

    const root = this.contentEl;
    root.empty();
    root.addClass("wb-view");
    root.setAttr("data-wb-view", CHRONICLE_VIEW_TYPE);
    markSeason(root);

    if (records.length === 0) {
      this.renderEmpty(root);
      return;
    }

    const allBeats = detectBeats(records);
    const beats = this.applyState(allBeats);
    const concentration = computeConcentration(records);
    const freshness = computeFreshness(records);
    const pulses = monthPulses(records);

    this.renderHeadCard(root, records, concentration, freshness);
    this.renderToolbar(root);
    this.renderTimelineCard(root, beats, records);
    this.renderGrid(root, pulses, concentration, freshness, records);
    this.renderFoot(root, records);

    if (scrollEl && scrollTop > 0) scrollEl.scrollTop = scrollTop;
  }

  private applyState(beats: Beat[]): Beat[] {
    const q = this.state.query.trim().toLowerCase();
    const month = this.state.focusMonth;
    return beats.filter((b) => {
      if (this.state.beatKinds.size > 0 && !this.state.beatKinds.has(b.kind)) return false;
      if (month && beatMonth(b) !== month) return false;
      if (!q) return true;
      return (
        b.sentence.toLowerCase().includes(q) ||
        b.label.toLowerCase().includes(q) ||
        beatKey(b).toLowerCase().includes(q)
      );
    });
  }

  // ── 头部卡（概览指标与动作合并一张卡，复用通用头部卡材质）──────

  private renderHeadCard(
    root: HTMLElement,
    records: ChronicleRecord[],
    concentration: Concentration,
    freshness: Freshness,
  ): void {
    // 概览口径统一走 core/stats/time-stats.ts（与仪表盘 / 统计报告同一套，P2-4）
    const span = summarizeTimes(records.map((r) => r.t));
    const monthCount = span.monthCount;
    const first = span.firstDay ?? "-";
    const last = span.lastDay ?? "-";
    const activeDays = span.activeDays;
    const files = distinctCount(records.map((r) => r.p));
    const peak = peakHour(records);

    const subtitleParts = [
      `${first} 起 · 共 ${records.length} 条事实 · 覆盖 ${monthCount} 个月 · 截至 ${last}`,
      `前 ${concentration.topPct}% 文件占 ${Math.round(concentration.topShare * 100)}% 改动`,
      TREND_META[freshness.trend],
    ];
    if (peak) subtitleParts.push(`写作高峰 ${String(peak.hour).padStart(2, "0")}:00–${String((peak.hour + 1) % 24).padStart(2, "0")}:00`);

    const head = mountHeadCard(root, {
      title: "知识生长史",
      subtitle: subtitleParts.join(" · "),
      collapsed: this.headCollapse.get(),
      onToggleCollapsed: (c) => this.headCollapse.set(c),
      stats: [
        { label: "事实总数", value: String(records.length) },
        { label: "活跃天数", value: String(activeDays) },
        { label: "出现文件", value: String(files) },
      ],
      withActions: (actions) => {
        const calendar = this.createIconButton(actions, "calendar-range", "在变动日历查看");
        calendar.addEventListener("click", () => {
          void this.app.workspace.getLeaf(false).setViewState({ type: "vault-changelog-calendar" });
        });
        const refresh = this.createIconButton(actions, "refresh-cw", "刷新编年史");
        refresh.addEventListener("click", () => void this.render());
      },
    });
    head.root.setAttr("data-wb-hcard", "chronicle");
  }

  // ── 工具行（收敛单行）────────────────────────────────────────

  private renderToolbar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "wb-chronicle__toolbar" });

    const search = bar.createDiv({ cls: "wb-chronicle__search" });
    const searchIcon = search.createSpan({ cls: "wb-chronicle__search-icon" });
    setIcon(searchIcon, "search");
    const input = search.createEl("input", {
      cls: "wb-chronicle__input",
      attr: { type: "text", placeholder: "搜索节拍、日期或事件", "aria-label": "搜索编年史" },
    });
    input.value = this.state.query;
    const scheduleSearch = (immediate: boolean) => {
    	if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    	this.searchCaret = { s: input.selectionStart ?? input.value.length, e: input.selectionEnd ?? input.value.length };
    	const run = () => {
    		if (this.searchComposing) return;
    		const caret = this.searchCaret;
    		this.searchCaret = null;
    		void this.render().then(() => {
    			if (this.searchComposing) return;
    			const ae = document.activeElement as HTMLElement | null;
    			if (ae && ae !== document.body && !root.contains(ae) && ae.tagName === "INPUT") return;
    			const next = root.querySelector<HTMLInputElement>(".wb-chronicle__input");
    			if (!next) return;
    			next.focus();
    			if (caret) { try { next.setSelectionRange(caret.s, caret.e); } catch { /* noop */ } }
    		});
    	};
    	if (immediate) run();
    	else this.searchTimer = window.setTimeout(run, 160);
    };
    input.addEventListener("compositionstart", () => { this.searchComposing = true; });
    input.addEventListener("compositionend", () => {
    	this.searchComposing = false;
    	this.state = { ...this.state, query: input.value };
    	scheduleSearch(true);
    });
    input.addEventListener("input", () => {
    	this.state = { ...this.state, query: input.value };
    	if (!this.searchComposing) scheduleSearch(false);
    });

    const filter = this.createIconButton(bar, "sliders-horizontal", "筛选节拍类型");
    filter.setAttribute("data-active", this.state.beatKinds.size > 0 || this.state.focusMonth ? "true" : "false");
    filter.setAttribute("aria-haspopup", "menu");
    filter.addEventListener("click", (e) => {
      e.stopPropagation();
      const kinds: BeatKind[] = ["burst", "bigday", "silent"];
      const items: MoreMenuItem[] = kinds.map((kind) => ({
        label: BEAT_KIND_META[kind].label,
        icon: BEAT_KIND_META[kind].icon,
        group: "kind",
        checked: this.state.beatKinds.has(kind),
        onClick: () => this.toggleBeatKind(kind),
      }));
      if (this.state.beatKinds.size > 0 || this.state.focusMonth) {
        items.push({
          label: this.state.focusMonth ? `清除筛选（含 ${this.state.focusMonth}）` : "清除筛选",
          icon: "x",
          group: "reset",
          onClick: () => {
            this.state = { ...this.state, beatKinds: new Set(), focusMonth: null };
            void this.render();
          },
        });
      }
      openMoreMenu(items, { anchorEl: filter });
    });
  }

  private createIconButton(parent: HTMLElement, icon: string, label: string): HTMLElement {
    const btn = parent.createSpan({ cls: "wb-chronicle__icon-btn" });
    btn.setAttribute("role", "button");
    btn.setAttribute("tabindex", "0");
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    setIcon(btn, icon);
    btn.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      btn.click();
    });
    return btn;
  }

  private toggleBeatKind(kind: BeatKind): void {
    const next = new Set(this.state.beatKinds);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    this.state = { ...this.state, beatKinds: next };
    void this.render();
  }

  private toggleFocusMonth(month: string): void {
    this.state = {
      ...this.state,
      focusMonth: this.state.focusMonth === month ? null : month,
    };
    void this.render();
  }

  // ── 卡① 史记时间轴 V2（轴 + 常驻节拍事件列表 + 展开关联记录）─────

  private renderTimelineCard(root: HTMLElement, beats: Beat[], records: ChronicleRecord[]): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "史记时间轴" });
    const meta = head.createDiv({ cls: "wb-chronicle__card-meta" });
    const focused = this.state.focusMonth;
    if (focused) {
      meta.appendText(`${focused} · ${beats.length} 个节拍 `);
      const clear = meta.createEl("button", {
        cls: "wb-chronicle__text-btn",
        attr: { type: "button", "aria-label": "清除月份筛选", title: "清除月份筛选" },
      });
      clear.textContent = "清除";
      clear.addEventListener("click", () => this.toggleFocusMonth(focused));
    } else {
      meta.textContent = `${beats.length} 个节拍`;
    }

    if (beats.length === 0) {
      const filtering = !!this.state.query.trim() || !!focused || this.state.beatKinds.size > 0;
      if (filtering) {
        // 筛选型空态给一键放宽（不再只丢一句“试试清除筛选”让用户自己找入口）
        card.appendChild(
          buildEmptyState({
            compact: true,
            icon: "filter-x",
            text: "没有符合当前筛选的节拍",
            sub: `账本里共 ${records.length} 条事实，只是被当前搜索或筛选挡住了。`,
            actions: [
              {
                label: "清除筛选",
                onClick: () => {
                  this.state = { query: "", beatKinds: new Set(), focusMonth: null };
                  void this.render();
                },
              },
            ],
          }),
        );
      } else {
        card.createDiv({
          cls: "wb-chronicle__card-empty",
          text: "记录还不够形成可读的节拍 —— 爆发周、大日子或静默月需要跨几天的事实才会出现，继续记几天即可。",
        });
      }
      return;
    }

    const axis = card.createDiv({ cls: "wb-chronicle__axis" });
    axis.createDiv({ cls: "wb-chronicle__axis-line" });
    const total = beats.length;
    beats.forEach((beat, i) => {
      const key = beatKey(beat);
      const dot = axis.createEl("button", { cls: "wb-chronicle__dot", attr: { type: "button" } });
      dot.setAttr("data-kind", beat.kind);
      dot.setAttr("data-active", this.expandedKey === key ? "true" : "false");
      dot.setAttr("data-key", key);
      dot.style.setProperty("--p", total <= 1 ? "50" : String((i / (total - 1)) * 100));
      dot.setAttribute("aria-label", `${beat.label} · ${beat.sentence}`);
      dot.setAttribute("title", `${beat.label} · ${beat.sentence}`);
      setIcon(dot, BEAT_KIND_META[beat.kind].icon);
      dot.addEventListener("click", () => {
        this.expandedKey = this.expandedKey === key ? null : key;
        void this.render();
      });
    });

    const list = card.createDiv({ cls: "wb-chronicle__beats" });
    for (const beat of beats) {
      const key = beatKey(beat);
      const expanded = this.expandedKey === key;
      const row = list.createDiv({ cls: "wb-chronicle__beat", attr: { "data-kind": beat.kind, "data-expanded": expanded ? "true" : "false" } });
      const trigger = row.createEl("button", {
        cls: "wb-chronicle__beat-trigger",
        attr: { type: "button", "aria-expanded": expanded ? "true" : "false" },
      });
      const badge = trigger.createSpan({ cls: "wb-chronicle__beat-badge" });
      badge.setAttr("data-kind", beat.kind);
      setIcon(badge, BEAT_KIND_META[beat.kind].icon);
      const body = trigger.createSpan({ cls: "wb-chronicle__beat-body" });
      const top = body.createSpan({ cls: "wb-chronicle__beat-top" });
      top.createSpan({ cls: "wb-chronicle__beat-label", text: beat.label });
      top.createSpan({ cls: "wb-chronicle__beat-kind", text: BEAT_KIND_META[beat.kind].label });
      body.createSpan({ cls: "wb-chronicle__beat-sentence", text: beat.sentence });
      const tail = trigger.createSpan({ cls: "wb-chronicle__beat-tail" });
      tail.createSpan({ cls: "wb-chronicle__beat-count", text: `${beat.count} 条` });
      const chev = tail.createSpan({ cls: "wb-chronicle__beat-chev" });
      setIcon(chev, expanded ? "chevron-up" : "chevron-down");
      trigger.addEventListener("click", () => {
        this.expandedKey = expanded ? null : key;
        void this.render();
      });

      if (expanded) {
        const detail = list.createDiv({ cls: "wb-chronicle__beat-detail" });
        detail.setAttr("data-kind", beat.kind);
        const related = beatRecords(beat, records);
        if (related.length === 0) {
          detail.createDiv({ cls: "wb-chronicle__beat-detail-empty", text: "该节拍没有可展开的明细记录。" });
        } else {
          detail.createDiv({ cls: "wb-chronicle__beat-detail-head", text: `${beat.label} 期间的相关事实（${related.length} 条）` });
          this.renderRecordList(detail, related);
        }
      }
    }

    const legend = card.createDiv({ cls: "wb-chronicle__legend" });
    (Object.keys(BEAT_KIND_META) as BeatKind[]).forEach((kind) => {
      const item = legend.createSpan({ cls: "wb-chronicle__legend-item" });
      const ico = item.createSpan({ cls: "wb-chronicle__legend-icon" });
      ico.setAttr("data-kind", kind);
      setIcon(ico, BEAT_KIND_META[kind].icon);
      item.appendText(BEAT_KIND_META[kind].label);
    });
  }

  /** 记录列表：图标 + 描述 + 短路径 + 时间，点击打开对应文件。 */
  private renderRecordList(parent: HTMLElement, list: ChronicleRecord[]): void {
    const wrap = parent.createDiv({ cls: "wb-chronicle__recs" });
    for (const r of list) {
      const path = r.k === "file.ren" ? r.o ?? r.p : r.p;
      const row = wrap.createEl("button", {
        cls: "wb-chronicle__rec",
        attr: { type: "button", title: path ?? describeRecord(r) },
      });
      const ico = row.createSpan({ cls: "wb-chronicle__rec-ico" });
      setIcon(ico, recordIcon(r));
      const text = row.createSpan({ cls: "wb-chronicle__rec-text" });
      text.createSpan({ cls: "wb-chronicle__rec-desc", text: describeRecord(r) });
      text.createSpan({
        cls: "wb-chronicle__rec-path",
        text: path ? shortPath(path) : "（无文件）",
      });
      row.createSpan({ cls: "wb-chronicle__rec-time", text: relativeTime(r.t) });
      const targetPath = r.p;
      if (targetPath) row.addEventListener("click", () => this.openPath(targetPath));
    }
  }

  private openPath(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      void this.app.workspace.getLeaf(false).openFile(file);
    } else {
      // 文件可能已被删除或重命名，给出一句轻提示而不是静默。
      new Notice("该文件已不在库中，可能已被删除或重命名。");
    }
  }

  // ── 两栏栅格：左 = 月度脉搏 + 改动集中度；右 = 新鲜度 + 最近事实 ──

  private renderGrid(
    root: HTMLElement,
    pulses: ReturnType<typeof monthPulses>,
    concentration: Concentration,
    freshness: Freshness,
    records: ChronicleRecord[],
  ): void {
    const grid = root.createDiv({ cls: "wb-chronicle__grid" });
    const left = grid.createDiv({ cls: "wb-chronicle__col" });
    const right = grid.createDiv({ cls: "wb-chronicle__col" });
    this.renderPulseCard(left, pulses);
    this.renderConcentrationCard(left, concentration, records);
    this.renderFreshnessCard(right, freshness);
    this.renderRecentCard(right, records);
  }

  // ── 卡② 月度脉搏（柱状图 + 点击月份筛选时间轴）──────────────────

  private renderPulseCard(root: HTMLElement, pulses: ReturnType<typeof monthPulses>): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "月度脉搏" });
    const activeDays = pulses.reduce((n, m) => n + m.activeDays, 0);
    head.createDiv({ cls: "wb-chronicle__card-meta", text: `${pulses.length} 个月 · ${activeDays} 个活跃日` });

    if (pulses.length === 0) {
      card.createDiv({ cls: "wb-chronicle__card-empty", text: "数据积累中 —— 有月份记录后这里会出现月度脉搏。" });
      return;
    }
    const max = Math.max(1, ...pulses.map((m) => m.total));
    const chart = card.createDiv({ cls: "wb-chronicle__bars" });
    for (const m of pulses) {
      const col = chart.createEl("button", {
        cls: "wb-chronicle__bar-col",
        attr: {
          type: "button",
          "aria-label": `${m.key}：${m.total} 条事实，${m.activeDays} 个活跃日，涉及 ${m.files} 个文件`,
          title: `${m.key} · ${m.total} 条事实 · 活跃 ${m.activeDays} 天 · 涉及 ${m.files} 个文件`,
        },
      });
      col.setAttr("data-active", this.state.focusMonth === m.key ? "true" : "false");
      col.createSpan({ cls: "wb-chronicle__bar-value", text: String(m.total) });
      const track = col.createSpan({ cls: "wb-chronicle__bar-track" });
      const fill = track.createSpan({ cls: "wb-chronicle__bar-fill" });
      fill.style.setProperty("--pct", String(Math.max(6, Math.round((m.total / max) * 100))));
      col.createSpan({ cls: "wb-chronicle__bar-label", text: m.label });
      col.addEventListener("click", () => this.toggleFocusMonth(m.key));
    }
    card.createDiv({
      cls: "wb-chronicle__conclusion",
      text: this.state.focusMonth
        ? `已聚焦 ${this.state.focusMonth}，时间轴只显示该月节拍；再点一次柱子可取消。`
        : "柱高表示当月事实数，点击任意月份可筛选上方时间轴。",
    });
  }

  // ── 卡③ 改动集中度（hero + 分布条 + 活跃文件榜）────────────────

  private renderConcentrationCard(root: HTMLElement, concentration: Concentration, records: ChronicleRecord[]): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "改动集中度" });
    head.createDiv({ cls: "wb-chronicle__card-meta", text: `有编辑记录的 ${concentration.totalFiles} 篇` });

    // 空数据不画空图表（0% hero + 空分布条）：给「数据积累中」（P2-4）
    if (concentration.totalFiles === 0) {
      card.createDiv({ cls: "wb-chronicle__card-empty", text: "数据积累中 —— 账本里还没有带文件的改动记录。" });
      return;
    }

    const hero = card.createDiv({ cls: "wb-chronicle__hero" });
    hero.createDiv({
      cls: "wb-chronicle__hero-value",
      text: `${Math.round(concentration.topShare * 100)}%`,
    });
    const heroText = hero.createDiv({ cls: "wb-chronicle__hero-text" });
    heroText.createDiv({
      cls: "wb-chronicle__hero-title",
      text: `前 ${concentration.topPct}% 文件的改动占比`,
    });
    heroText.createDiv({
      cls: "wb-chronicle__hero-sub",
      text: `${concentration.topFiles} 篇贡献了这部分改动`,
    });

    const bar = card.createDiv({ cls: "wb-chronicle__bar" });
    const fill = bar.createDiv({ cls: "wb-chronicle__bar-fill" });
    fill.style.setProperty("--pct", String(Math.round(concentration.topShare * 100)));

    const tops = topFiles(records);
    if (tops.length > 0) {
      const list = card.createDiv({ cls: "wb-chronicle__topfiles" });
      const maxCount = tops[0].count;
      for (const item of tops) {
        const row = list.createEl("button", {
          cls: "wb-chronicle__topfile",
          attr: {
            type: "button",
            title: `${item.path}\n${item.count} 次改动 · 占全部改动 ${Math.round(item.share * 100)}%`,
          },
        });
        const name = row.createSpan({ cls: "wb-chronicle__topfile-name", text: shortPath(item.path) });
        const count = row.createSpan({ cls: "wb-chronicle__topfile-count", text: String(item.count) });
        const mini = row.createSpan({ cls: "wb-chronicle__topfile-bar" });
        const miniFill = mini.createSpan({ cls: "wb-chronicle__topfile-fill" });
        miniFill.style.setProperty("--pct", String(Math.round((item.count / maxCount) * 100)));
        void name;
        void count;
        row.addEventListener("click", () => this.openPath(item.path));
      }
    }

    card.createDiv({ cls: "wb-chronicle__conclusion", text: concentration.sentence });
  }

  // ── 卡④ 新鲜度（多月堆叠柱趋势 + 图例 + 结论）──────────────────

  private renderFreshnessCard(root: HTMLElement, freshness: Freshness): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "新鲜度" });
    head.createDiv({ cls: "wb-chronicle__card-meta", text: TREND_META[freshness.trend] });

    // 没有月份数据时不画空趋势图，直接给空态（P2-4）
    if (freshness.months.length === 0) {
      card.createDiv({ cls: "wb-chronicle__card-empty", text: "数据积累中 —— 账本里还没有带文件的记录，看不出新鲜度。" });
      return;
    }

    if (freshness.months.length > 0) {
      const chart = card.createDiv({ cls: "wb-chronicle__months" });
      for (const m of freshness.months) {
        const col = chart.createDiv({
          cls: "wb-chronicle__month",
          attr: {
            title: `${m.key} · 新鲜 ${m.fresh} · 重温 ${m.revisit} · 沉睡 ${m.dormant}（共 ${m.total} 篇）`,
          },
        });
        const stack = col.createDiv({ cls: "wb-chronicle__mstack" });
        const segs: Array<[number, string]> = [
          [m.fresh, "fresh"],
          [m.revisit, "revisit"],
          [m.dormant, "dormant"],
        ];
        for (const [value, tone] of segs) {
          const seg = stack.createSpan({ cls: "wb-chronicle__mseg" });
          seg.setAttr("data-tone", tone);
          seg.style.setProperty("--pct", m.total ? String((value / m.total) * 100) : "0");
        }
        col.createSpan({ cls: "wb-chronicle__mlabel", text: Number(m.key.slice(5, 7)) + "月" });
      }

      const tail = freshness.months[freshness.months.length - 1];
      const legend = card.createDiv({ cls: "wb-chronicle__legend" });
      const vals: Array<[string, number]> = [
        ["fresh", tail.fresh],
        ["revisit", tail.revisit],
        ["dormant", tail.dormant],
      ];
      for (const [tone, value] of vals) {
        const item = legend.createSpan({ cls: "wb-chronicle__legend-item" });
        const chip = item.createSpan({ cls: "wb-chronicle__legend-chip" });
        chip.setAttr("data-tone", tone);
        item.appendText(`${FRESH_TONE_META[tone].label} ${value}`);
      }
    }

    card.createDiv({ cls: "wb-chronicle__conclusion", text: freshness.sentence });
  }

  // ── 卡⑤ 最近事实 ─────────────────────────────────────────────

  private renderRecentCard(root: HTMLElement, records: ChronicleRecord[]): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "最近事实" });
    const recent = recentRecords(records, 7);
    head.createDiv({ cls: "wb-chronicle__card-meta", text: `最新 ${recent.length} 条` });
    if (recent.length === 0) {
      card.createDiv({ cls: "wb-chronicle__card-empty", text: "数据积累中 —— 账本里还没有事实。" });
      return;
    }
    this.renderRecordList(card, recent);
  }

  // ── 页脚与空态 ───────────────────────────────────────────────

  private renderFoot(root: HTMLElement, records: ChronicleRecord[]): void {
    const today = dayKeyOf(Date.now());
    const todayCount = records.filter((r) => dayKeyOf(r.t) === today).length;
    root.createDiv({
      cls: "wb-view__foot",
      text: `账本只追加、按月分片，不可变 · 今日已记录 ${todayCount} 条事实`,
    });
  }

  private renderEmpty(root: HTMLElement): void {
    // 空态三件套（2026-12-31 审查 P1）：总数 + 为什么是 0 + 一键下一步。
    // 旧版只有「数据积累中」纯等待，用户不知道要等什么、也不知道能点什么。
    root.appendChild(
      buildEmptyState({
        icon: "hourglass",
        text: "编年史 · 0 条事实",
        sub: "账本只记录笔记的新建、编辑、改名与整理。库里还没有产生任何一条事实——先保存一次任意笔记，或去变动浏览器核对是否已有历史记录。",
        actions: [
          {
            label: "打开变动浏览器",
            onClick: () => {
              void this.app.workspace.getLeaf(false).setViewState({ type: "vault-changelog-explorer" });
            },
          },
          { label: "刷新", onClick: () => void this.render() },
        ],
      }),
    );
  }
}