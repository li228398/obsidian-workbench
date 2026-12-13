// 仓库变动 · 连续滚动（M1 骨架）
// 本批只做"能打开、能筛选、能定位"的最小闭环：顶部三态 / 左侧文件级目录 / 右侧文件区块 /
// 分片懒加载 / 空态与加载态 / 筛选后保锚点。正文 diff、折叠两维、速读、已读按方案的 M2–M4 再进。
// 数据只读走 01 已搬的 changeSource；没有后端就停在空态，不造假数据。

import { setIcon, type WorkspaceLeaf } from "obsidian";
import { WorkbenchView } from "../../core/views/base.ts";
import { mountHeadCard } from "../../core/ui/head-card.ts";
import { aggregateFileChanges } from "../changelog/ports/01/ui/components.ts";
import type { ChangeStatus, FileChange } from "../changelog/ports/01/models.ts";
import type { LegacyChangelogHost } from "../changelog/host.ts";
import type { EventBus } from "../../core/events/bus.ts";

export const CONTINUOUS_SCROLL_VIEW_TYPE = "workbench-changelog-continuous-scroll";
const VIEW_TYPE = CONTINUOUS_SCROLL_VIEW_TYPE;
const PAGE_SIZE = 20;

type PanelMode = "collapsed" | "compact" | "expanded";
type Order = "desc" | "asc";

interface PersistedState {
  panelMode: PanelMode;
  month: string;
  groups: Array<"added" | "modified" | "deleted">;
  order: Order;
}

interface StatePort {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): Promise<void>;
}

export interface ContinuousScrollDeps {
  readonly host: LegacyChangelogHost;
  readonly state: StatePort;
  readonly events: EventBus;
}

const DEFAULT_STATE: PersistedState = {
  panelMode: "compact",
  month: currentMonth(),
  groups: ["added", "modified", "deleted"],
  order: "desc",
};

const GROUP_LABEL: Record<PersistedState["groups"][number], string> = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
};

/** 修改组吸收 renamed：界面仍只有三类，与方案 §3.2 一致。 */
function groupOf(status: ChangeStatus): PersistedState["groups"][number] | null {
  if (status === "added") return "added";
  if (status === "deleted") return "deleted";
  return "modified";
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(year, (month || 1) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function fmtTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function fileTitle(path: string): string {
  return path.split("/").pop() ?? path;
}

function dirOf(path: string): string {
  const parts = path.split("/");
  return parts.length > 1 ? parts[0] : "根目录";
}

function slugOf(path: string): string {
  return path.replace(/[^a-zA-Z0-9_-]+/g, "-");
}

export class ContinuousScrollView extends WorkbenchView {
  private readonly deps: ContinuousScrollDeps;
  private state: PersistedState;
  private changes: FileChange[] = [];
  private visible = PAGE_SIZE;
  private loading = false;
  private errorText = "";
  private timer: number | null = null;
  private off: (() => void) | null = null;

  constructor(leaf: WorkspaceLeaf, deps: ContinuousScrollDeps) {
    super(leaf);
    this.deps = deps;
    this.state = { ...DEFAULT_STATE, ...deps.state.get<Partial<PersistedState>>("continuous-scroll", {}) };
    if (!Array.isArray(this.state.groups) || this.state.groups.length === 0) this.state.groups = DEFAULT_STATE.groups;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "连续滚动";
  }

  getIcon(): string {
    return "scroll-text";
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    this.off = this.deps.events.on("file-changed", (event) => {
      if (event.kind === "modify" || event.kind === "create" || event.kind === "delete") this.scheduleLoad();
    });
  }

  async onClose(): Promise<void> {
    this.off?.();
    this.off = null;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    await super.onClose();
  }

  private scheduleLoad(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.loadAndRender();
    }, 600);
  }

  private async persist(): Promise<void> {
    await this.deps.state.set("continuous-scroll", this.state);
  }

  protected renderView(): Promise<void> {
    return this.loadAndRender();
  }

  private async loadAndRender(): Promise<void> {
    const anchor = this.contentEl.scrollTop;
    this.contentEl.empty();
    this.contentEl.addClass("wb-view");
    this.contentEl.setAttr("data-wb-view", VIEW_TYPE);

    const src = this.deps.host.changeSource;
    if (!src) {
      this.renderChrome(0, 0, 0);
      this.empty("变动后端未就绪：先打开任一 01 视图让快照索引完成初始化，再回来。");
      return;
    }

    this.busy(true);
    this.loading = true;
    this.errorText = "";
    try {
      const raw = await src.getFileChanges({ month: this.state.month });
      this.changes = aggregateFileChanges(raw).sort((a, b) =>
        this.state.order === "asc" ? a.timestamp.localeCompare(b.timestamp) : b.timestamp.localeCompare(a.timestamp),
      );
    } catch (error) {
      this.changes = [];
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.loading = false;
      this.busy(false);
    }

    const filtered = this.filtered();
    const added = filtered.reduce((sum, item) => sum + item.addedLines, 0);
    const removed = filtered.reduce((sum, item) => sum + item.removedLines, 0);
    this.renderChrome(filtered.length, added, removed);

    if (this.errorText) {
      this.empty(`读取变动失败：${this.errorText}`);
      return;
    }
    if (!filtered.length) {
      this.empty(this.state.month === currentMonth() ? "本月还没有变动。去写点什么，或切到上个月看看。" : `${this.state.month} 没有符合条件的变动。`);
      return;
    }

    const body = this.body();
    body.setAttr("data-wb-layout", "split");
    const tree = body.createDiv({ cls: "wb-cs__tree" });
    const flow = body.createDiv({ cls: "wb-cs__flow" });
    this.renderTree(tree, filtered);
    this.renderFlow(flow, filtered);
    window.requestAnimationFrame(() => this.contentEl.scrollTo({ top: anchor }));
  }

  private renderChrome(fileCount: number, added: number, removed: number): void {
    const head = mountHeadCard(this.contentEl, {
      title: "仓库变动 · 连续滚动",
      subtitle: `M1 骨架 · ${this.state.month} · 快照后端，只读`,
      stats: [
        { label: "文件", value: String(fileCount) },
        { label: "新增行", value: `+${added}`, tone: "add" },
        { label: "删除行", value: `−${removed}`, tone: "del" },
      ],
      withActions: (actions) => {
        const refresh = actions.createEl("button", { cls: "wb-cs__icon-btn", attr: { "aria-label": "刷新" } });
        setIcon(refresh, "refresh-cw");
        refresh.addEventListener("click", () => void this.loadAndRender());
      },
    });
    head.root.setAttr("data-wb-hcard", "continuous-scroll");

    const panel = this.contentEl.createDiv({ cls: "wb-cs__panel" });
    panel.setAttr("data-wb-panel-mode", this.state.panelMode);

    const modes = panel.createDiv({ cls: "wb-cs__modes", attr: { role: "group", "aria-label": "面板密度" } });
    for (const mode of ["collapsed", "compact", "expanded"] as const) {
      const button = modes.createEl("button", {
        cls: "wb-cs__mode",
        text: { collapsed: "收起", compact: "精简", expanded: "展开" }[mode],
      });
      button.setAttr("data-mode", mode);
      button.setAttr("aria-pressed", String(this.state.panelMode === mode));
      button.addEventListener("click", () => {
        this.state.panelMode = mode;
        void this.persist();
        const anchor = this.contentEl.scrollTop;
        this.loadAndRender().then(() => this.contentEl.scrollTo({ top: anchor }));
      });
    }

    if (this.state.panelMode === "collapsed") {
      const row = panel.createDiv({ cls: "wb-cs__collapsed-row" });
      row.createSpan({ cls: "wb-cs__sum", text: `${fileCount} 个文件 · +${added} / −${removed}` });
      row.createSpan({ cls: "wb-cs__meta", text: this.state.month });
      return;
    }

    const controls = panel.createDiv({ cls: "wb-cs__controls" });
    const monthBox = controls.createDiv({ cls: "wb-cs__month" });
    const prev = monthBox.createEl("button", { cls: "wb-cs__icon-btn", attr: { "aria-label": "上个月" } });
    setIcon(prev, "chevron-left");
    prev.addEventListener("click", () => void this.shiftMonth(-1));
    monthBox.createSpan({ cls: "wb-cs__month-value", text: this.state.month });
    const next = monthBox.createEl("button", { cls: "wb-cs__icon-btn", attr: { "aria-label": "下个月" } });
    setIcon(next, "chevron-right");
    next.addEventListener("click", () => void this.shiftMonth(1));

    const filters = controls.createDiv({ cls: "wb-cs__filters", attr: { role: "group", "aria-label": "变更类型" } });
    for (const group of ["added", "modified", "deleted"] as const) {
      const button = filters.createEl("button", { cls: "wb-cs__chip", text: GROUP_LABEL[group] });
      button.setAttr("data-status", group);
      button.setAttr("aria-pressed", String(this.state.groups.includes(group)));
      button.addEventListener("click", () => {
        const on = this.state.groups.includes(group);
        const nextGroups = on ? this.state.groups.filter((item) => item !== group) : [...this.state.groups, group];
        if (!nextGroups.length) return;
        this.state.groups = nextGroups;
        this.visible = PAGE_SIZE;
        void this.persist();
        const anchor = this.contentEl.scrollTop;
        void this.loadAndRender().then(() => this.contentEl.scrollTo({ top: anchor }));
      });
    }

    if (this.state.panelMode === "expanded") {
      const extra = panel.createDiv({ cls: "wb-cs__extra" });
      const order = extra.createEl("button", {
        cls: "wb-cs__chip",
        text: this.state.order === "desc" ? "时间：新 → 旧" : "时间：旧 → 新",
      });
      order.addEventListener("click", () => {
        this.state.order = this.state.order === "desc" ? "asc" : "desc";
        void this.persist();
        void this.loadAndRender();
      });
      extra.createSpan({
        cls: "wb-cs__meta",
        text: `本批每页 ${PAGE_SIZE} 个文件 · 正文 diff、折叠、速读在 M2–M4`,
      });
    }
  }

  private async shiftMonth(delta: number): Promise<void> {
    this.state.month = shiftMonth(this.state.month, delta);
    this.visible = PAGE_SIZE;
    await this.persist();
    await this.loadAndRender();
  }

  private filtered(): FileChange[] {
    return this.changes.filter((change) => {
      const group = groupOf(change.status);
      return group !== null && this.state.groups.includes(group);
    });
  }

  private renderTree(root: HTMLElement, changes: FileChange[]): void {
    const treeHead = root.createDiv({ cls: "wb-cs__tree-head" });
    treeHead.createSpan({ cls: "wb-cs__tree-title", text: "目录" });
    treeHead.createSpan({ cls: "wb-cs__meta", text: `${changes.length} 个文件` });

    const groups = new Map<string, FileChange[]>();
    for (const change of changes) {
      const dir = dirOf(change.path);
      const list = groups.get(dir) ?? [];
      list.push(change);
      groups.set(dir, list);
    }

    const dirs = [...groups.keys()].sort((a, b) => a.localeCompare(b, "zh"));
    for (const dir of dirs) {
      const files = groups.get(dir) ?? [];
      const folder = root.createDiv({ cls: "wb-cs__dir" });
      folder.createSpan({ cls: "wb-cs__dir-name", text: dir });
      folder.createSpan({ cls: "wb-cs__meta", text: String(files.length) });
      for (const file of files) {
        const row = root.createEl("button", { cls: "wb-cs__file-row", attr: { "data-path": file.path } });
        row.setAttr("data-status", file.status);
        const main = row.createSpan({ cls: "wb-cs__file-row-main", text: fileTitle(file.path) });
        main.setAttr("title", file.path);
        row.createSpan({ cls: "wb-cs__file-row-meta", text: `+${file.addedLines} −${file.removedLines}` });
        row.addEventListener("click", () => {
          const target = this.contentEl.querySelector<HTMLElement>(`[data-cs-file="${slugOf(file.path)}"]`);
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
          }
          // 点到的文件还在分片之外：先把它所在的这一片放出来，再定位。
          const index = changes.indexOf(file);
          this.visible = Math.max(this.visible, index + 1);
          void this.loadAndRender().then(() => {
            this.contentEl
              .querySelector<HTMLElement>(`[data-cs-file="${slugOf(file.path)}"]`)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        });
      }
    }
  }

  private renderFlow(root: HTMLElement, changes: FileChange[]): void {
    const intro = root.createDiv({ cls: "wb-cs__intro" });
    intro.createSpan({ cls: "wb-cs__meta", text: `本批只到文件级：${changes.length} 个文件，正文 diff 与折叠在 M2 接入。` });

    const shown = changes.slice(0, this.visible);
    for (const change of shown) {
      const section = root.createEl("section", { cls: "wb-cs__file" });
      section.setAttr("data-cs-file", slugOf(change.path));
      section.setAttr("data-status", change.status);
      const head = section.createDiv({ cls: "wb-cs__file-head" });
      const text = head.createDiv({ cls: "wb-cs__file-head-main" });
      text.createDiv({ cls: "wb-cs__file-path", text: change.path });
      text.createDiv({
        cls: "wb-cs__file-meta",
        text: `${fmtTime(change.timestamp)} · ${change.status === "added" ? "新增" : change.status === "deleted" ? "删除" : "修改"} · +${change.addedLines} / −${change.removedLines}${change.netWords === undefined ? "" : ` · 字数 ${change.netWords > 0 ? "+" : ""}${change.netWords}`}`,
      });
      const open = head.createEl("button", { cls: "wb-cs__link-btn", text: "打开文件" });
      open.addEventListener("click", () => void this.deps.host.app.workspace.openLinkText(change.path, "", true));
      if (change.status === "deleted") {
        open.setAttr("disabled", "true");
        open.setAttr("title", "文件已删除，无法打开");
      }
    }

    if (this.visible < changes.length) {
      const more = root.createEl("button", { cls: "wb-cs__more", text: `继续加载（剩余 ${changes.length - this.visible}）` });
      more.addEventListener("click", () => {
        const anchor = this.contentEl.scrollTop;
        this.visible += PAGE_SIZE;
        void this.loadAndRender().then(() => this.contentEl.scrollTo({ top: anchor }));
      });
    }
  }
}
