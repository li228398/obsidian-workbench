// F-32：卡片工作台工具栏分区（从 card-workspace-view.ts 拆出）。
// 纯渲染 + 回调注入，不直接读插件状态；行为与原内联实现逐项对齐。
import { setIcon } from "obsidian";

export interface WorkspaceToolbarOptions {
  mobile: boolean;
  navCollapsed: boolean;
  searchDraft: string | null;
  searchQuery: string;
  histId: string;
  searchHistory: string[];
  scope: string;
  scopeIsAll: boolean;
  countText: string;
  countTitle: string;
  searching: boolean;
  sortOptions: Array<{ value: string; label: string }>;
  sortField: string;
  sortDir: "asc" | "desc";
  groupItems: Array<{ value: string; label: string }>;
  groupDim: string;
  batchMode: boolean;
  dropdown: (
    parent: HTMLElement,
    label: string,
    options: Array<{ value: string; label: string }>,
    current: string,
    onChange: (v: string) => void,
  ) => void;
  onNavRestore: () => void;
  onMobileBack: () => void;
  onSearchInput: (value: string, caret: number) => void;
  onCommitSearchHistory: (value: string) => void;
  onSortChange: (v: string) => void;
  onToggleDir: () => void;
  onGroupChange: (v: string) => void;
  onToggleBatch: () => void;
  onCopyList: () => void;
}

export function renderWorkspaceToolbar(main: HTMLElement, o: WorkspaceToolbarOptions): HTMLElement {
  const bar = main.createDiv({ cls: "vc-cw-toolbar" });
  if (o.navCollapsed && !o.mobile) {
    const reopen = bar.createEl("button", { cls: "vc-cw-icon-btn vc-cw-nav-restore" });
    setIcon(reopen, "panel-left-open");
    reopen.title = "回到导航栏";
    reopen.setAttribute("aria-label", "回到导航栏");
    reopen.addEventListener("click", () => o.onNavRestore());
  }
  if (o.mobile) {
    const back = bar.createEl("button", { cls: "vc-cw-back" });
    setIcon(back.createSpan({ cls: "vc-cw-back-ico" }), "chevron-left");
    back.createSpan({ text: "导航" });
    back.addEventListener("click", () => o.onMobileBack());
  }

  const searchWrap = bar.createDiv({ cls: "vc-cw-search" });
  const input = searchWrap.createEl("input", {
    cls: "vc-cw-search-input",
    type: "text",
    placeholder: o.scopeIsAll ? "全库搜索正文…" : `在「${o.scope}」内搜索正文…`,
    attr: { "aria-label": o.scopeIsAll ? "全库搜索正文" : `在「${o.scope}」内搜索正文` },
  });
  input.value = o.searchDraft ?? o.searchQuery;
  input.title = (o.scopeIsAll ? "全库搜索" : `在「${o.scope}」内搜索`) + "；回车记入搜索历史，Esc 清空";
  const dl = searchWrap.createEl("datalist", { attr: { id: o.histId } });
  for (const h of o.searchHistory) dl.createEl("option", { value: h });
  input.setAttribute("list", o.histId);
  input.addEventListener("input", () =>
    o.onSearchInput(input.value, input.selectionStart ?? input.value.length),
  );
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.isComposing) o.onCommitSearchHistory(input.value);
    if (ev.key === "Escape" && input.value) {
      ev.preventDefault();
      ev.stopPropagation();
      input.value = "";
      o.onSearchInput("", 0);
    }
  });
  if (o.searchQuery) {
    const clr = searchWrap.createEl("button", { cls: "vc-cw-search-clear" });
    setIcon(clr, "x");
    clr.title = "清除搜索";
    clr.addEventListener("click", () => {
      input.value = "";
      o.onSearchInput("", 0);
    });
  }

  bar.createSpan({ cls: "vc-cw-scope", text: o.scope });
  const countEl = bar.createSpan({ cls: "vc-cw-count" });
  countEl.setText(o.countText);
  if (o.countTitle) countEl.title = o.countTitle;

  const ctl = bar.createDiv({ cls: "vc-cw-controls" });
  o.dropdown(ctl, o.searching ? "相关性" : "排序", o.sortOptions, o.sortField, (v) => o.onSortChange(v));
  const dirBtn = ctl.createEl("button", { cls: "vc-cw-icon-btn" });
  setIcon(dirBtn, o.sortDir === "desc" ? "arrow-down" : "arrow-up");
  dirBtn.title = o.searching ? "搜索中按相关性排序" : o.sortDir === "desc" ? "降序" : "升序";
  if (o.searching) dirBtn.disabled = true;
  dirBtn.addEventListener("click", () => {
    if (o.searching) return;
    o.onToggleDir();
  });
  o.dropdown(ctl, "分组", o.groupItems, o.groupDim, (v) => o.onGroupChange(v));
  const surpriseBtn = ctl.createEl("button", { cls: "vc-cw-icon-btn vc-cw-surprise-btn" });
  setIcon(surpriseBtn, "list-checks");
  surpriseBtn.title = "一页带走：把当前筛选结果复制为 Markdown 清单";
  surpriseBtn.setAttribute("aria-label", "复制当前卡片清单");
  surpriseBtn.addEventListener("click", () => o.onCopyList());
  const batchBtn = ctl.createEl("button", {
    cls: "vc-cw-icon-btn vc-cw-batch-btn" + (o.batchMode ? " is-on" : ""),
  });
  setIcon(batchBtn, "check-square");
  batchBtn.title = o.batchMode ? "退出批量" : "批量选择";
  batchBtn.addEventListener("click", () => o.onToggleBatch());
  return bar;
}