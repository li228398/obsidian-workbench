// 设置界面渲染（2026-12-27 重构 · 豆包工作）
// 旧版「左侧导航 + 右侧内容」在宽内容区浪费近 1/5 宽度、长列表又缺少分组收敛；
// 新版改为：顶部模块页签 + 搜索，正文单栏铺满；分区内按组折叠为卡片（首组展开，其余按需展开）。
// 控件仍走 Obsidian Setting；多选（自动补全范围）用新的 multiselect 自绘药丸组，不依赖下拉多选。

import { FuzzySuggestModal, Notice, Setting, TFolder, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { SettingItem, SettingsSection as FullSettingsSection } from "./types.ts";
import type { SettingsRegistry } from "./registry.ts";
import type { SettingsStore } from "./store.ts";
import { confirmModal } from "../ui/confirm.ts";

export interface RenderDeps {
  readonly app: App;
  readonly registry: SettingsRegistry;
  readonly store: SettingsStore;
  /** 值变化后回调，让模块自己决定要不要局部刷新 */
  readonly onChanged?: (moduleId: string, key: string, value: unknown) => void;
}

const MODULE_ICONS: Record<string, string> = { "01": "book-open", "02": "sparkles", "03": "list-tree" };

interface RenderContext {
  readonly deps: RenderDeps;
  readonly refreshChrome: () => void;
  readonly repaint: (opts?: { focus?: string; fallbackFocus?: string }) => void;
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取失败"));
    reader.readAsText(file);
  });
}

function backupStamp(d = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function exportSettingsBackup(deps: RenderDeps): void {
  try {
    const backup = deps.store.exportBackup();
    const text = JSON.stringify(backup, null, 2);
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workbench-settings-${backupStamp()}.json`;
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    const count = Object.values(backup.modules).reduce((n, bag) => n + Object.keys(bag).length, 0);
    new Notice(`已导出设置备份（${count} 项）`);
  } catch (e) {
    new Notice(`导出设置失败：${errorText(e)}`);
  }
}

async function importSettingsBackupFile(file: File, ctx: RenderContext): Promise<void> {
  const { deps } = ctx;
  let raw: unknown;
  try {
    raw = JSON.parse(await readFileText(file));
  } catch {
    new Notice("导入失败：文件不是有效的 JSON");
    return;
  }
  let preview;
  try {
    preview = deps.store.previewBackup(raw);
  } catch (e) {
    new Notice(`导入失败：${errorText(e)}`);
    return;
  }
  if (preview.changed.length === 0) {
    new Notice(preview.ignored ? `备份与当前设置一致（另有 ${preview.ignored} 项未识别，忽略）` : "备份与当前设置一致，无需导入");
    return;
  }
  const ok = await confirmModal(deps.app, {
    title: "导入设置备份？",
    message:
      `将用备份覆盖当前全部设置：${preview.changed.length} 项会改变，${preview.unchanged} 项保持一致；` +
      `备份里没有的新版本设置项会恢复默认。${preview.ignored ? `另有 ${preview.ignored} 项当前版本未识别，会忽略。` : ""}` +
      `只影响工作台设置，不改笔记、缓存和其他模块。`,
    confirmText: "导入并覆盖",
    danger: true,
  });
  if (!ok) return;
  let applied;
  try {
    applied = await deps.store.importBackup(raw);
  } catch (e) {
    new Notice(`导入失败：${errorText(e)}`);
    return;
  }
  for (const change of applied.changed) deps.onChanged?.(change.moduleId, change.key, change.value);
  ctx.repaint({ focus: '[data-wb-action="filter-modified"]' });
  new Notice(
    `已导入设置备份（更新 ${applied.changed.length} 项${applied.ignored ? `，忽略 ${applied.ignored} 项未识别` : ""}）`,
    5000,
  );
}

/** 画出整页设置。重复调用会先清空容器，便于从别的页签切回来时重画。 */
export function renderSettings(containerEl: HTMLElement, deps: RenderDeps): void {
  containerEl.empty();
  const sections = deps.registry.list();
  if (!sections.length) {
    containerEl.createDiv({ cls: "wb-settings-empty", text: "还没有任何设置区注册。" });
    return;
  }

  const root = containerEl.createDiv({ cls: "wb-settings" });
  const bar = root.createDiv({ cls: "wb-settings-bar" });
  const tabs = bar.createDiv({ cls: "wb-settings-tabs", attr: { role: "tablist", "aria-label": "设置分区" } });
  const tools = bar.createDiv({ cls: "wb-settings-tools" });
  const search = tools.createEl("input", {
    cls: "wb-settings-search",
    attr: { type: "search", placeholder: "搜索设置项…", "aria-label": "搜索全部设置项" },
  });
  const filterBtn = tools.createEl("button", {
    cls: "wb-settings-tool",
    attr: {
      type: "button",
      "aria-label": "只看已修改的设置",
      "aria-pressed": "false",
      "data-wb-action": "filter-modified",
    },
  });
  const fi = filterBtn.createSpan({ cls: "wb-settings-tool-ico" });
  setIcon(fi, "filter");
  filterBtn.createSpan({ cls: "wb-settings-tool-label", text: "只看已修改" });
  const filterCount = filterBtn.createSpan({ cls: "wb-settings-tool-count", attr: { "data-wb-count": "modified" } });
  const exportBtn = tools.createEl("button", {
    cls: "wb-settings-tool",
    attr: { type: "button", title: "把全部声明设置导出为 JSON 备份", "aria-label": "导出设置备份", "data-wb-action": "export-settings" },
  });
  const ei = exportBtn.createSpan({ cls: "wb-settings-tool-ico" });
  setIcon(ei, "download");
  exportBtn.createSpan({ cls: "wb-settings-tool-label", text: "导出设置" });
  const importBtn = tools.createEl("button", {
    cls: "wb-settings-tool",
    attr: { type: "button", title: "从 JSON 备份覆盖恢复设置", "aria-label": "导入设置备份", "data-wb-action": "import-settings" },
  });
  const ii = importBtn.createSpan({ cls: "wb-settings-tool-ico" });
  setIcon(ii, "upload");
  importBtn.createSpan({ cls: "wb-settings-tool-label", text: "导入设置" });
  const fileInput = tools.createEl("input", {
    cls: "wb-settings-file",
    attr: { type: "file", accept: ".json,application/json", "aria-hidden": "true", tabindex: "-1" },
  });
  const body = root.createDiv({ cls: "wb-settings-body" });

  const buttons = new Map<string, HTMLElement>();
  let activeId = sections[0]!.id;
  let query = "";
  let onlyModified = false;

  for (const section of sections) {
    const btn = tabs.createEl("button", {
      cls: "wb-settings-tab",
      attr: { type: "button", role: "tab", "data-wb-module": section.id },
    });
    const ico = btn.createSpan({ cls: "wb-settings-tab-ico" });
    setIcon(ico, MODULE_ICONS[section.id] ?? "settings");
    btn.createSpan({ cls: "wb-settings-tab-label", text: section.title.replace(/（\d+）$/, "") });
    btn.createSpan({ cls: "wb-settings-tab-count", text: String(section.items.length) });
    btn.addEventListener("click", () => {
      search.value = "";
      query = "";
      onlyModified = false;
      activeId = section.id;
      paint();
    });
    buttons.set(section.id, btn);
  }

  function refreshChrome(): void {
    let count = 0;
    for (const section of sections) count += deps.store.modifiedKeys(section.id).length;
    filterCount.setText(String(count));
    filterBtn.toggleClass("is-on", onlyModified);
    filterBtn.setAttribute("aria-pressed", onlyModified ? "true" : "false");
    filterBtn.setAttribute(
      "aria-label",
      `${onlyModified ? "只看已修改（已开启）" : "只看已修改"}，当前 ${count} 项设置偏离默认值`,
    );
  }

  function paint(): void {
    refreshChrome();
    for (const [id, btn] of buttons) {
      const on = !query && !onlyModified && id === activeId;
      btn.toggleClass("is-active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    }
    if (query) {
      renderHits(body, sections, query, deps, ctx, onlyModified);
      return;
    }
    if (onlyModified) {
      renderModified(body, sections, deps, ctx);
      return;
    }
    body.empty();
    const section = sections.find((s) => s.id === activeId);
    if (section) renderSection(body, section, deps, ctx);
  }

  function repaint(opts?: { focus?: string; fallbackFocus?: string }): void {
    const host = (root.closest(".vertical-tab-content") as HTMLElement | null) ?? root.parentElement;
    const top = host?.scrollTop ?? 0;
    paint();
    if (host) host.scrollTop = top;
    if (opts?.focus) {
      const target =
        root.querySelector<HTMLElement>(opts.focus) ??
        (opts.fallbackFocus ? root.querySelector<HTMLElement>(opts.fallbackFocus) : null);
      target?.focus();
    }
  }

  const ctx: RenderContext = {
    deps,
    refreshChrome,
    repaint,
  };

  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    paint();
  });
  filterBtn.addEventListener("click", () => {
    onlyModified = !onlyModified;
    paint();
  });
  exportBtn.addEventListener("click", () => exportSettingsBackup(deps));
  importBtn.addEventListener("click", () => {
    fileInput.value = "";
    fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void importSettingsBackupFile(file, ctx);
  });

  paint();
}

type SettingsSectionLike = Pick<FullSettingsSection, "id" | "title" | "desc" | "items">;

function renderHits(
  body: HTMLElement,
  sections: readonly SettingsSectionLike[],
  q: string,
  deps: RenderDeps,
  ctx: RenderContext,
  onlyModified: boolean,
): void {
  body.empty();
  let hits: Array<{ section: SettingsSectionLike; item: SettingItem }> = [];
  for (const section of sections) {
    for (const item of section.items) {
      const hay = `${section.title} ${item.group ?? ""} ${item.label} ${item.desc ?? ""} ${item.key}`.toLowerCase();
      if (hay.includes(q)) hits.push({ section, item });
    }
  }
  if (onlyModified) {
    hits = hits.filter(({ section, item }) => item.kind !== "button" && deps.store.isModified(section.id, item.key));
  }
  const head = body.createDiv({ cls: "wb-settings-head" });
  const titles = head.createDiv({ cls: "wb-settings-head-text" });
  titles.createEl("h3", { text: "搜索结果" });
  titles.createEl("p", {
    cls: "wb-settings-desc",
    text: `匹配「${q}」的 ${hits.length} 项设置${onlyModified ? "（只看已修改）" : ""}`,
  });
  if (!hits.length) {
    body.createDiv({
      cls: "wb-settings-empty",
      text: onlyModified ? "已修改设置里没有匹配项，换个关键词或关掉「只看已修改」。" : "没有找到匹配的设置项，换个关键词试试。",
    });
    return;
  }
  let lastSection = "";
  for (const { section, item } of hits) {
    if (section.id !== lastSection) {
      lastSection = section.id;
      const cap = body.createDiv({ cls: "wb-settings-hit-cap" });
      const ico = cap.createSpan({ cls: "wb-settings-group-ico" });
      setIcon(ico, MODULE_ICONS[section.id] ?? "settings");
      cap.createSpan({ text: section.title });
    }
    renderItem(body, section.id, item, deps, ctx);
  }
}

function renderModified(
  body: HTMLElement,
  sections: readonly SettingsSectionLike[],
  deps: RenderDeps,
  ctx: RenderContext,
): void {
  body.empty();
  const groups: Array<{ section: SettingsSectionLike; items: SettingItem[] }> = [];
  let total = 0;
  for (const section of sections) {
    const items = section.items.filter(
      (item) => item.kind !== "button" && deps.store.isModified(section.id, item.key),
    );
    if (items.length) {
      groups.push({ section, items });
      total += items.length;
    }
  }
  const head = body.createDiv({ cls: "wb-settings-head" });
  const titles = head.createDiv({ cls: "wb-settings-head-text" });
  titles.createEl("h3", { text: "已修改设置" });
  titles.createEl("p", {
    cls: "wb-settings-desc",
    text: total
      ? `${total} 项设置当前偏离默认值；点每项右侧的恢复图标可单独恢复，或切到分区用「恢复默认」整区重置。`
      : "当前所有设置都是默认值；改动任意设置后会集中显示在这里。",
  });
  if (!total) return;
  for (const group of groups) {
    const cap = body.createDiv({ cls: "wb-settings-hit-cap" });
    const ico = cap.createSpan({ cls: "wb-settings-group-ico" });
    setIcon(ico, MODULE_ICONS[group.section.id] ?? "settings");
    cap.createSpan({ text: `${group.section.title}（${group.items.length}）` });
    for (const item of group.items) renderItem(body, group.section.id, item, deps, ctx);
  }
}

function renderSection(
  containerEl: HTMLElement,
  section: SettingsSectionLike,
  deps: RenderDeps,
  ctx: RenderContext,
): void {
  const head = containerEl.createDiv({ cls: "wb-settings-head" });
  const titles = head.createDiv({ cls: "wb-settings-head-text" });
  titles.createEl("h3", { text: section.title });
  if (section.desc) titles.createEl("p", { cls: "wb-settings-desc", text: section.desc });

  const actions = head.createDiv({ cls: "wb-settings-head-actions" });
  const groups: Array<{ name: string; items: SettingItem[] }> = [];
  for (const item of section.items) {
    const name = item.group ?? "其他";
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.items.push(item);
    else groups.push({ name, items: [item] });
  }
  if (groups.length > 1) {
    const toggleAll = actions.createEl("button", {
      cls: "wb-settings-reset",
      attr: { type: "button", "aria-label": "展开或收起全部分组", "data-wb-action": "toggle-groups" },
    });
    const ti = toggleAll.createSpan({ cls: "wb-settings-reset-ico" });
    setIcon(ti, "chevrons-up-down");
    const tl = toggleAll.createSpan({ text: "收起全部" });
    toggleAll.addEventListener("click", () => {
      const nodes = Array.from(containerEl.querySelectorAll<HTMLDetailsElement>("details.wb-settings-group"));
      const shouldOpen = nodes.some((d) => !d.open);
      for (const d of nodes) d.open = shouldOpen;
      tl.setText(shouldOpen ? "收起全部" : "展开全部");
    });
  }

  // 2026-12-18：每区补「恢复默认」——只重置本区声明过的设置项，纯动作按钮不动
  if (section.items.some((it) => it.kind !== "button")) {
    const reset = actions.createEl("button", {
      cls: "wb-settings-reset",
      attr: { type: "button", "aria-label": `把「${section.title}」的全部设置恢复为默认值`, "data-wb-action": "reset-defaults" },
    });
    setIcon(reset, "rotate-ccw");
    reset.createSpan({ text: "恢复默认" });
    reset.addEventListener("click", () => {
      void (async () => {
        const modified = deps.store.modifiedKeys(section.id).length;
        if (!modified) {
          new Notice(`「${section.title}」已经是默认值`);
          return;
        }
        // 先确认再重置：本区少则 3 项、多则 100 多项，误触一次全部抹掉太伤。
        const ok = await confirmModal(deps.app, {
          title: "恢复默认设置？",
          message: `会把「${section.title}」的设置全部恢复为默认值（当前有 ${modified} 项偏离默认）；只影响本区设置，不改笔记、缓存和其他模块。`,
          confirmText: "恢复默认",
          danger: true,
        });
        if (!ok) return;
        const changed = await deps.store.resetModule(section.id);
        if (!changed.length) {
          new Notice(`「${section.title}」已经是默认值`);
          return;
        }
        for (const it of changed) deps.onChanged?.(section.id, it.key, it.value);
        ctx.repaint({ focus: '[data-wb-action="reset-defaults"]', fallbackFocus: '[data-wb-action="filter-modified"]' });
        new Notice(`已恢复「${section.title}」默认设置（${changed.length} 项）`);
      })();
    });
  }

  groups.forEach((group) => {
    const details = containerEl.createEl("details", {
      cls: "wb-settings-group",
      attr: { "data-wb-group": group.name },
    });
    // 默认全部展开：设置页的组卡只是分类容器，不该把绝大多数设置折到看不见（否则像被删空了）；
    // 想专注某一组时点右上角「收起全部」，再单独展开需要的组。
    details.open = true;
    const summary = details.createEl("summary", { cls: "wb-settings-group-summary" });
    summary.createSpan({ cls: "wb-settings-group-name", text: group.name });
    summary.createSpan({ cls: "wb-settings-group-count", text: `${group.items.length} 项` });
    const list = details.createDiv({ cls: "wb-settings-group-items" });
    for (const item of group.items) renderItem(list, section.id, item, deps, ctx);
  });
}

interface SettingsFolderItem {
  path: string;
}

/** 库内文件夹选择器：给文件夹类设置项用，支持输入过滤，选完回填相对库根路径。 */
class FolderPickerModal extends FuzzySuggestModal<SettingsFolderItem> {
  constructor(app: App, private readonly onPick: (path: string) => void) {
    super(app);
    this.setPlaceholder("选择库内文件夹（输入可过滤）…");
  }

  getItems(): SettingsFolderItem[] {
    try {
      const files = this.app.vault.getAllLoadedFiles() as unknown[];
      const out: SettingsFolderItem[] = [];
      for (const f of files) {
        if (!(f instanceof TFolder)) continue;
        const path = String(f.path ?? "");
        if (!path || path === "/" || path.startsWith(".")) continue;
        if (path.split("/").some((seg) => seg.startsWith("."))) continue;
        out.push({ path });
      }
      return out.sort((a, b) => a.path.localeCompare(b.path));
    } catch {
      return [];
    }
  }

  getItemText(item: SettingsFolderItem): string {
    return item.path;
  }

  onChooseItem(item: SettingsFolderItem): void {
    this.onPick(item.path);
  }
}

function renderItem(row: HTMLElement, moduleId: string, item: SettingItem, deps: RenderDeps, ctx: RenderContext): void {
  const setting = new Setting(row)
    .setName(item.label)
    .setDesc(item.desc ?? "")
    .setClass("wb-setting")
    .setClass(`wb-setting--${item.kind}`);
  setting.settingEl?.setAttribute?.("data-wb-item", item.key);

  let refreshRow: (() => void) | null = null;
  const commit = async (value: unknown): Promise<void> => {
    await deps.store.set(moduleId, item.key, value);
    deps.onChanged?.(moduleId, item.key, value);
    ctx.refreshChrome();
    refreshRow?.();
  };

  switch (item.kind) {
    case "toggle":
      setting.addToggle((t) =>
        t.setValue(deps.store.get<boolean>(moduleId, item.key)).onChange((v) => void commit(v)),
      );
      break;
    case "text": {
      let applyValue: ((value: string) => void) | null = null;
      setting.addText((t) => {
        applyValue = (value: string) => t.setValue(value);
        return t
          .setPlaceholder(item.placeholder ?? "")
          .setValue(deps.store.get<string>(moduleId, item.key))
          .onChange((v) => void commit(v));
      });
      if (item.browseFolder) {
        const browse = setting.controlEl.createEl("button", {
          cls: "wb-settings-browse",
          text: "选择文件夹",
          attr: { type: "button", "aria-label": `从库内文件夹选择：${item.label}` },
        });
        browse.addEventListener("click", () => {
          new FolderPickerModal(deps.app, (picked) => {
            applyValue?.(picked);
            void commit(picked);
          }).open();
        });
      }
      break;
    }
    case "textarea":
      setting.addTextArea((t) =>
        t
          .setPlaceholder(item.placeholder ?? "")
          .setValue(deps.store.get<string>(moduleId, item.key))
          .onChange((v) => void commit(v)),
      );
      break;
    case "number": {
      setting.addText((t) => {
        t.inputEl.type = "number";
        if (item.min !== undefined) t.inputEl.min = String(item.min);
        if (item.max !== undefined) t.inputEl.max = String(item.max);
        if (item.step !== undefined) t.inputEl.step = String(item.step);
        const saved = deps.store.get<number>(moduleId, item.key);
        t.setValue(String(saved));
        const parse = (raw: string): number | null => {
          const s = raw.trim();
          if (!s) return null;
          const n = Number(s);
          return Number.isFinite(n) ? n : null;
        };
        const clampOnly = (n: number): number => {
          let v = n;
          if (item.min !== undefined) v = Math.max(item.min, v);
          if (item.max !== undefined) v = Math.min(item.max, v);
          return v;
        };
        const normalize = (n: number): number => {
          let v = clampOnly(n);
          if (item.step !== undefined && item.step > 0) {
            const base = item.min ?? 0;
            v = base + Math.round((v - base) / item.step) * item.step;
            v = Math.round(v * 1e6) / 1e6;
            v = clampOnly(v);
          }
          return v;
        };
        t.onChange((v) => {
          const num = parse(v);
          // 越界 / 空值先不落盘（否则会写入一个自己都不认的中间值）；失焦时钳制并回填
          if (num === null || normalize(num) !== num) {
            t.inputEl.setAttribute("aria-invalid", "true");
            return;
          }
          t.inputEl.removeAttribute("aria-invalid");
          void commit(num);
        });
        t.inputEl.addEventListener("blur", () => {
          const num = parse(t.getValue());
          t.inputEl.removeAttribute("aria-invalid");
          if (num === null) {
            t.setValue(String(deps.store.get<number>(moduleId, item.key)));
            return;
          }
          const next = normalize(num);
          if (next !== num) {
            t.setValue(String(next));
            void commit(next);
          }
        });
        return t;
      });
      break;
    }
    case "slider":
      setting.addSlider((s) =>
        s
          .setLimits(item.min, item.max, item.step)
          .setValue(deps.store.get<number>(moduleId, item.key))
          .setDynamicTooltip()
          .onChange((v) => void commit(v)),
      );
      break;
    case "dropdown":
      setting.addDropdown((d) => {
        for (const opt of item.options) d.addOption(opt.value, opt.label);
        return d.setValue(deps.store.get<string>(moduleId, item.key)).onChange((v) => void commit(v));
      });
      break;
    case "multiselect": {
      const wrap = setting.controlEl.createDiv({ cls: "wb-settings-multi" });
      const selected = new Set(deps.store.get<string[]>(moduleId, item.key) ?? []);
      const paint = (): void => {
        for (const child of Array.from(wrap.children)) {
          const btn = child as HTMLElement;
          const on = selected.has(btn.getAttribute("data-value") ?? "");
          btn.toggleClass("is-on", on);
          btn.setAttribute("aria-pressed", on ? "true" : "false");
        }
      };
      for (const opt of item.options) {
        const chip = wrap.createEl("button", {
          cls: "wb-settings-multi-item",
          text: opt.label,
          attr: { type: "button", "data-value": opt.value },
        });
        chip.addEventListener("click", () => {
          if (selected.has(opt.value)) selected.delete(opt.value);
          else selected.add(opt.value);
          paint();
          // 保持选项声明顺序落盘，避免每次勾选顺序漂移
          const ordered = item.options.map((o) => o.value).filter((v) => selected.has(v));
          void commit(ordered);
        });
      }
      paint();
      break;
    }
    case "color":
      setting.addColorPicker((c) =>
        c.setValue(deps.store.get<string>(moduleId, item.key)).onChange((v) => void commit(v)),
      );
      break;
    case "button":
      setting.addButton((b) => {
        b.setButtonText(item.buttonText);
        if (item.warning) b.setWarning();
        b.onClick(() => void item.action());
        return b;
      });
      break;
  }

  if (item.kind === "button") return;
  const resetBtn = setting.controlEl.createEl("button", {
    cls: "wb-setting-reset-item",
    attr: {
      type: "button",
      title: `恢复默认：${item.label}`,
      "aria-label": `恢复默认：${item.label}`,
      "data-wb-action": "reset-item",
      "data-wb-key": item.key,
    },
  });
  setIcon(resetBtn, "rotate-ccw");
  refreshRow = (): void => {
    const modified = deps.store.isModified(moduleId, item.key);
    resetBtn.toggleClass("is-visible", modified);
    resetBtn.setAttribute("aria-hidden", modified ? "false" : "true");
    resetBtn.tabIndex = modified ? 0 : -1;
  };
  resetBtn.addEventListener("click", () => {
    void (async () => {
      const changed = await deps.store.resetKey(moduleId, item.key);
      if (!changed) {
        ctx.refreshChrome();
        refreshRow?.();
        return;
      }
      deps.onChanged?.(moduleId, item.key, changed.value);
      ctx.repaint({
        focus:
          `[data-wb-item="${item.key}"] input, [data-wb-item="${item.key}"] textarea, ` +
          `[data-wb-item="${item.key}"] select, [data-wb-item="${item.key}"] button`,
        fallbackFocus: '[data-wb-action="filter-modified"]',
      });
      new Notice(`已恢复「${item.label}」默认值`);
    })();
  });
  refreshRow();
}