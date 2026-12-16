// 编年史独立视图（v6 设计系统首个产品级样板）
//
// 定位：把「事实账本 chronicle → 纯函数 chronicle-story → 叙事面板」这条已存在的能力，
// 从"嵌在变动日历里的一块面板"提升为独立视图，承载知识生长史。
// 本视图不造新算法：取数与聚合全部复用现成且有单测的模块，只重写渲染层（卡片化 + 新设计语言）。
//
// 工程纪律（样板即标尺）：
//   - 骨架复用 .wb-view / .wb-stats，本视图私有样式统一在 .wb-chronicle 命名空间；
//   - 颜色/状态一律走 data-* 变体，不写颜色类；0 内联样式、0 !important；
//   - 数据驱动的动态位置/宽度通过 CSS 变量（--p / --pct）传入，样式仍归 CSS；
//   - 工具行收敛为单行：搜索框占满 + 单个漏斗筛选，排序/分组/范围全进菜单，窄屏不换行。

import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import { chronicle, type ChronicleRecord } from "./ports/01/core/chronicle";
import {
  computeConcentration,
  computeFreshness,
  dayKeyOf,
  detectBeats,
  monthKeyOf,
  type Beat,
  type BeatKind,
  type Concentration,
  type Freshness,
} from "./ports/01/core/chronicle-story";
import { openMoreMenu, type MoreMenuItem } from "./ports/01/ui/more-menu";
import { mountHeadCard } from "../../core/ui/head-card.ts";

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

/** 视图内交互状态：搜索词 + 节拍类型筛选（空集合 = 全部）。 */
interface ChronicleState {
  query: string;
  beatKinds: ReadonlySet<BeatKind>;
}

export default class ChronicleView extends ItemView {
  private state: ChronicleState = { query: "", beatKinds: new Set() };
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

    // 账本在文件增删改、重命名后追加新事实：监听 vault 事件，防抖重建。
    this.registerEvent(this.app.vault.on("modify", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh()));

    void this.render();
  }

  async onClose(): Promise<void> {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    await super.onClose();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => void this.render(), 300);
  }

  // ── 渲染主流程 ───────────────────────────────────────────────

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const records = await chronicle.getAll();
    if (seq !== this.renderSeq) return;

    const root = this.contentEl;
    root.empty();
    root.addClass("wb-view");
    root.setAttr("data-wb-view", CHRONICLE_VIEW_TYPE);

    if (records.length === 0) {
      this.renderEmpty(root);
      return;
    }

    const beats = this.applyState(detectBeats(records));
    const concentration = computeConcentration(records);
    const freshness = computeFreshness(records);

    this.renderHeadCard(root, records);
    this.renderToolbar(root);
    this.renderTimelineCard(root, beats);
    this.renderConcentrationCard(root, concentration);
    this.renderFreshnessCard(root, freshness);
    this.renderFoot(root, records);
  }

  private applyState(beats: Beat[]): Beat[] {
    const q = this.state.query.trim().toLowerCase();
    return beats.filter((b) => {
      if (this.state.beatKinds.size > 0 && !this.state.beatKinds.has(b.kind)) return false;
      if (!q) return true;
      return (
        b.sentence.toLowerCase().includes(q) ||
        b.label.toLowerCase().includes(q) ||
        beatKey(b).toLowerCase().includes(q)
      );
    });
  }

  // ── 头部卡（概览指标与动作合并一张卡，复用通用头部卡材质）──────

  private renderHeadCard(root: HTMLElement, records: ChronicleRecord[]): void {
    const monthCount = new Set(records.map((r) => monthKeyOf(r.t))).size;
    const first = dayKeyOf(records[0].t);
    const last = dayKeyOf(records[records.length - 1].t);
    const activeDays = new Set(records.map((r) => dayKeyOf(r.t))).size;
    const files = new Set(records.filter((r) => r.p).map((r) => r.p)).size;

    const head = mountHeadCard(root, {
      title: "知识生长史",
      subtitle: `${first} 起 · 共 ${records.length} 条事实 · 覆盖 ${monthCount} 个月 · 截至 ${last}`,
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
    input.addEventListener("input", () => {
      this.state = { ...this.state, query: input.value };
      void this.render().then(() => {
        // 重建后焦点会丢，把焦点还给搜索框并保持光标在末尾。
        const next = root.querySelector<HTMLInputElement>(".wb-chronicle__input");
        if (next) {
          next.focus();
          next.setSelectionRange(next.value.length, next.value.length);
        }
      });
    });

    const filter = this.createIconButton(bar, "sliders-horizontal", "筛选节拍类型");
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
      if (this.state.beatKinds.size > 0) {
        items.push({
          label: "清除筛选",
          icon: "x",
          group: "reset",
          onClick: () => {
            this.state = { ...this.state, beatKinds: new Set() };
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

  // ── 卡① 史记时间轴 ───────────────────────────────────────────

  private renderTimelineCard(root: HTMLElement, beats: Beat[]): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "史记时间轴" });
    head.createDiv({ cls: "wb-chronicle__card-meta", text: `${beats.length} 个节拍` });

    if (beats.length === 0) {
      card.createDiv({ cls: "wb-chronicle__card-empty", text: "没有符合当前搜索与筛选的节拍。" });
      return;
    }

    const axis = card.createDiv({ cls: "wb-chronicle__axis" });
    axis.createDiv({ cls: "wb-chronicle__axis-line" });
    const total = beats.length;
    beats.forEach((beat, i) => {
      const key = beatKey(beat);
      const dot = axis.createSpan({ cls: "wb-chronicle__dot" });
      dot.setAttr("data-kind", beat.kind);
      dot.setAttr("data-key", key);
      dot.style.setProperty("--p", total <= 1 ? "50" : String((i / (total - 1)) * 100));
      dot.setAttribute("role", "button");
      dot.setAttribute("tabindex", "0");
      dot.setAttribute("aria-label", `${beat.label} · ${beat.sentence}`);
      setIcon(dot, BEAT_KIND_META[beat.kind].icon);
      dot.addEventListener("click", () => {
        this.expandedKey = this.expandedKey === key ? null : key;
        void this.render();
      });
    });

    if (this.expandedKey) {
      const beat = beats.find((b) => beatKey(b) === this.expandedKey);
      if (beat) {
        const detail = card.createDiv({ cls: "wb-chronicle__beat-detail" });
        detail.setAttr("data-kind", beat.kind);
        detail.createDiv({
          cls: "wb-chronicle__beat-detail-head",
          text: `${beat.label} · ${beatKey(beat)}`,
        });
        detail.createDiv({ cls: "wb-chronicle__beat-detail-body", text: beat.sentence });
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

  // ── 卡② 改动集中度 ───────────────────────────────────────────

  private renderConcentrationCard(root: HTMLElement, concentration: Concentration): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "改动集中度" });
    head.createDiv({ cls: "wb-chronicle__card-meta", text: `有编辑记录的 ${concentration.totalFiles} 篇` });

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

    card.createDiv({ cls: "wb-chronicle__conclusion", text: concentration.sentence });
  }

  // ── 卡③ 新鲜度 ───────────────────────────────────────────────

  private renderFreshnessCard(root: HTMLElement, freshness: Freshness): void {
    const card = root.createDiv({ cls: "wb-chronicle__card" });
    const head = card.createDiv({ cls: "wb-chronicle__card-head" });
    head.createDiv({ cls: "wb-chronicle__card-title", text: "新鲜度" });
    head.createDiv({ cls: "wb-chronicle__card-meta", text: TREND_META[freshness.trend] });

    const tail = freshness.months[freshness.months.length - 1];
    if (tail) {
      const segs: Array<[number, string]> = [
        [tail.fresh, "fresh"],
        [tail.revisit, "revisit"],
        [tail.dormant, "dormant"],
      ];
      const stack = card.createDiv({ cls: "wb-chronicle__stack" });
      segs.forEach(([value, tone]) => {
        const seg = stack.createDiv({ cls: "wb-chronicle__stack-seg" });
        seg.setAttr("data-tone", tone);
        seg.style.setProperty("--pct", tail.total ? String((value / tail.total) * 100) : "0");
        seg.setAttribute("aria-label", `${FRESH_TONE_META[tone].label} ${value} 个文件`);
      });

      const legend = card.createDiv({ cls: "wb-chronicle__legend" });
      segs.forEach(([value, tone]) => {
        const item = legend.createSpan({ cls: "wb-chronicle__legend-item" });
        const chip = item.createSpan({ cls: "wb-chronicle__legend-chip" });
        chip.setAttr("data-tone", tone);
        item.appendText(`${FRESH_TONE_META[tone].label} ${value}`);
      });
    }

    card.createDiv({ cls: "wb-chronicle__conclusion", text: freshness.sentence });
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
    const empty = root.createDiv({ cls: "wb-chronicle__empty" });
    const icon = empty.createSpan({ cls: "wb-chronicle__empty-icon" });
    setIcon(icon, "hourglass");
    empty.createDiv({ cls: "wb-chronicle__empty-title", text: "编年史还没有任何事实" });
    empty.createDiv({
      cls: "wb-chronicle__empty-sub",
      text: "当你新建、编辑或整理笔记时，账本会自动追加事实，稍后回到这里即可看到知识生长史。",
    });
  }
}
