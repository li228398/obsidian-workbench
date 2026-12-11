var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// 大纲重复检测/src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => HeadingDuplicatePlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian7 = require("obsidian");

// 大纲重复检测/src/settings.ts
var import_obsidian = require("obsidian");
var DEFAULT_SETTINGS = {
  excludePatterns: [],
  excludeRegexPatterns: [],
  minTitleLength: 5,
  maxHeadingLevel: 6,
  excludeSameFile: false,
  detectSameFileDuplicates: true,
  enableSimilarityDetection: true,
  similarityThreshold: 0.85,
  enableAutoClean: false,
  cleanSeparators: "| - \u2014\u2014 \u2013 \xB7",
  wordCountMode: "chinese",
  highlightStyle: "background",
  // 柔和红土 / 陶土色系：低饱和暖色，不刺眼
  highlightColorExact: "rgba(168,92,74,0.18)",
  highlightColorSimilar: "rgba(196,142,92,0.16)",
  customExactPrefix: "\u3010\u91CD\u590D\u3011",
  customSimilarPrefix: "\u3010\u76F8\u4F3C\u3011",
  commentStyle: "hidden",
  autoIncludeSourceLabel: true,
  maxClusteringItems: 5e4,
  lastIndexUpdate: 0,
  ignoredTitles: [],
  ignoredHeadings: [],
  ignoreFolderPatterns: [],
  ignoreFilePatterns: [],
  ignoreTitlePatterns: [],
  defaultCollapsed: true,
  highlightInEditor: true,
  highlightCrossDuplicates: true,
  showJumpButton: true,
  notifyOnPaste: true,
  notifyOnInput: true,
  statusBarCollectedCount: true,
  aliasMatching: true,
  frontmatterTitle: false,
  wechatPreset: false,
  flatIgnoreWhitespace: false
};
var HeadingDuplicateSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.pendingRebuild = false;
    this.rebuildTimer = null;
    /** 搜索过滤 */
    this.searchTerm = "";
    /** 各分组展开/折叠状态 */
    this.expandedSections = {};
    /** 忽略列表排序方式 */
    this.ignoredSortBy = "time";
    /** 忽略列表内部搜索 */
    this.ignoredFilterText = "";
    this.plugin = plugin;
  }
  scheduleRebuild() {
    this.pendingRebuild = true;
    if (this.rebuildTimer)
      clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => {
      if (this.pendingRebuild) {
        this.plugin.rebuildIndex();
        this.pendingRebuild = false;
      }
    }, 1500);
  }
  // ----- 分组折叠辅助 -----
  getSectionKey(label) {
    return label.replace(/\s+/g, "_");
  }
  isExpanded(section) {
    const key = this.getSectionKey(section);
    return this.expandedSections[key] !== false;
  }
  toggleSection(section) {
    const key = this.getSectionKey(section);
    this.expandedSections[key] = !this.isExpanded(section);
    this.display();
  }
  matchesSearch(text) {
    if (!this.searchTerm)
      return true;
    return text.toLowerCase().includes(this.searchTerm.toLowerCase());
  }
  /** 创建可折叠分组容器，返回 body 容器 */
  createGroup(containerEl, title) {
    const expanded = this.isExpanded(title);
    const group = containerEl.createDiv({ cls: "hdd-settings-group" });
    const header = group.createDiv({ cls: "hdd-settings-group-header" });
    header.createSpan({ cls: "hdd-settings-group-arrow", text: expanded ? "\u25BC" : "\u25B6" });
    header.createSpan({ text: title, cls: "hdd-settings-group-title" });
    header.addEventListener("click", () => this.toggleSection(title));
    const body = group.createDiv({
      cls: `hdd-settings-group-body${expanded ? "" : " hdd-collapsed"}`
    });
    return body;
  }
  createSettingIfMatch(container, name, desc, searchExtra = "") {
    const searchText = name + " " + desc + " " + searchExtra;
    return this.matchesSearch(searchText);
  }
  // ===== 实时验证辅助 =====
  renderRegexValidation(setting, rawValue) {
    const lines = rawValue.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
    const invalid = [];
    for (const line of lines) {
      try {
        new RegExp(line, "i");
      } catch {
        invalid.push(line);
      }
    }
    if (invalid.length === 0) {
      setting.descEl.setText(
        "\u5339\u914D\u8FD9\u4E9B\u6B63\u5219\u7684\u6807\u9898\u5C06\u88AB\u5FFD\u7565\u3002\u6BCF\u884C\u4E00\u4E2A\u6B63\u5219\u8868\u8FBE\u5F0F\uFF08\u65E0\u9700 / \u5305\u88F9\uFF09\u3002" + (lines.length ? " \u2713 \u5F53\u524D\u89C4\u5219\u5747\u6709\u6548" : "")
      );
      setting.descEl.style.color = "";
    } else {
      setting.descEl.setText(
        "\u26A0 \u4EE5\u4E0B\u6B63\u5219\u65E0\u6CD5\u89E3\u6790\u3001\u5C06\u88AB\u5FFD\u7565\uFF1A" + invalid.map((s) => `"${s}"`).join("\u3001")
      );
      setting.descEl.style.color = "var(--text-error)";
    }
  }
  // ====================================================================
  // 主渲染
  // ====================================================================
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("hdd-settings");
    containerEl.createEl("h2", { text: "\u5927\u7EB2\u91CD\u590D\u68C0\u6D4B \u2014 \u8BBE\u7F6E" });
    const searchRow = containerEl.createDiv({ cls: "hdd-settings-search" });
    const searchInput = searchRow.createEl("input", {
      type: "search",
      placeholder: "\u641C\u7D22\u8BBE\u7F6E\u9879...",
      cls: "hdd-settings-search-input"
    });
    searchInput.value = this.searchTerm;
    searchInput.addEventListener("input", (e) => {
      this.searchTerm = e.target.value;
      this.display();
    });
    if (this.searchTerm) {
      searchRow.createDiv({
        cls: "hdd-settings-search-info",
        text: `\u641C\u7D22 "${this.searchTerm}"`
      });
    }
    {
      const body = this.createGroup(containerEl, "\u6392\u9664\u89C4\u5219");
      body.createEl("p", {
        text: "\u7B26\u5408\u8FD9\u4E9B\u6A21\u5F0F\u7684\u5927\u7EB2\u6807\u9898\u4E0D\u4F1A\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B\u3002\u6BCF\u884C\u4E00\u4E2A\u6A21\u5F0F\uFF0C\u652F\u6301\u901A\u914D\u7B26 * \u6216 /\u6B63\u5219\u8868\u8FBE\u5F0F/\u3002",
        cls: "setting-item-description"
      });
      if (this.createSettingIfMatch(body, "\u6392\u9664\u6A21\u5F0F", "\u5339\u914D\u4EFB\u4E00\u6A21\u5F0F\u7684\u6807\u9898\u5C06\u88AB\u5FFD\u7565\uFF0C\u4E0D\u4F1A\u88AB\u6807\u8BB0\u4E3A\u91CD\u590D", "\u901A\u914D\u7B26 \u6B63\u5219")) {
        new import_obsidian.Setting(body).setName("\u6392\u9664\u6A21\u5F0F").setDesc("\u5339\u914D\u4EFB\u4E00\u6A21\u5F0F\u7684\u6807\u9898\u5C06\u88AB\u5FFD\u7565\uFF0C\u4E0D\u4F1A\u88AB\u6807\u8BB0\u4E3A\u91CD\u590D\u3002").addTextArea((text) => {
          text.setPlaceholder("\u7B2C\u4E00\u7AE0 *\n/\u7B2C.*\u7AE0/\n/^\\d+\\./").setValue(this.plugin.settings.excludePatterns.join("\n")).onChange(async (value) => {
            this.plugin.settings.excludePatterns = value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
          text.inputEl.rows = 4;
        });
      }
      if (this.createSettingIfMatch(body, "\u6B63\u5219\u6392\u9664\u89C4\u5219", "\u5339\u914D\u8FD9\u4E9B\u6B63\u5219\u7684\u6807\u9898\u5C06\u88AB\u5FFD\u7565")) {
        const regexSetting = new import_obsidian.Setting(body).setName("\u6B63\u5219\u6392\u9664\u89C4\u5219").setDesc("\u5339\u914D\u8FD9\u4E9B\u6B63\u5219\u7684\u6807\u9898\u5C06\u88AB\u5FFD\u7565\u3002\u6BCF\u884C\u4E00\u4E2A\u6B63\u5219\u8868\u8FBE\u5F0F\uFF08\u65E0\u9700 / \u5305\u88F9\uFF09\uFF0C\u5982\uFF1A^\u5361\u7247\\|\u3001^\\d+\\\u3001TODO.*\u3002").addTextArea((text) => {
          text.setPlaceholder("^\u5361\u7247\\|\n^\\d+\\.\nTODO.*").setValue(this.plugin.settings.excludeRegexPatterns.join("\n")).onChange(async (value) => {
            this.plugin.settings.excludeRegexPatterns = value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
            await this.plugin.saveSettings();
            this.scheduleRebuild();
            this.renderRegexValidation(regexSetting, value);
          });
          text.inputEl.rows = 3;
        });
        const regexTextarea = regexSetting.controlEl.querySelector("textarea");
        if (regexTextarea) {
          this.renderRegexValidation(regexSetting, regexTextarea.value);
        }
      }
      if (this.createSettingIfMatch(body, "\u5FFD\u7565\u6587\u4EF6\u5939", "\u8FD9\u4E9B\u6587\u4EF6\u5939\u4E0B\u7684\u6587\u4EF6\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B")) {
        new import_obsidian.Setting(body).setName("\u5FFD\u7565\u6587\u4EF6\u5939").setDesc("\u8FD9\u4E9B\u6587\u4EF6\u5939\u4E0B\u7684\u6587\u4EF6\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B\u3002\u6BCF\u884C\u4E00\u4E2A\u6A21\u5F0F\uFF0C\u652F\u6301\u901A\u914D\u7B26 *\u3002\u5982 Daily/\u3001_templates/\u3002").addTextArea((text) => {
          text.setPlaceholder("Daily/\n_templates/\nArchive/*").setValue(this.plugin.settings.ignoreFolderPatterns.join("\n")).onChange(async (value) => {
            this.plugin.settings.ignoreFolderPatterns = value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
          text.inputEl.rows = 3;
        });
      }
      if (this.createSettingIfMatch(body, "\u5FFD\u7565\u6587\u4EF6", "\u5339\u914D\u8FD9\u4E9B\u6A21\u5F0F\u7684\u6587\u4EF6\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B")) {
        new import_obsidian.Setting(body).setName("\u5FFD\u7565\u6587\u4EF6").setDesc("\u5339\u914D\u8FD9\u4E9B\u6A21\u5F0F\u7684\u6587\u4EF6\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B\u3002\u6BCF\u884C\u4E00\u4E2A\u6A21\u5F0F\uFF0C\u652F\u6301\u901A\u914D\u7B26 *\u3002\u5982 *.template.md\u3002").addTextArea((text) => {
          text.setPlaceholder("*.template.md\nUntitled*.md").setValue(this.plugin.settings.ignoreFilePatterns.join("\n")).onChange(async (value) => {
            this.plugin.settings.ignoreFilePatterns = value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
          text.inputEl.rows = 3;
        });
      }
      if (this.createSettingIfMatch(body, "\u5FFD\u7565\u6807\u9898\uFF08\u6B63\u5219\uFF09", "\u6BCF\u884C\u4E00\u6761\u6B63\u5219\uFF0C\u5339\u914D\u7684\u6807\u9898\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B")) {
        new import_obsidian.Setting(body).setName("\u5FFD\u7565\u6807\u9898\uFF08\u6B63\u5219\uFF09").setDesc("\u6BCF\u884C\u4E00\u6761 JavaScript \u6B63\u5219\u8868\u8FBE\u5F0F\uFF0C\u5339\u914D\u7684\u6807\u9898\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B\uFF08\u4E0E\u624B\u52A8\u300C\u5FFD\u7565\u300D\u7B49\u6548\uFF09\u3002\u4F8B\u5982 ^\u7B2C.*\u7AE0$ \u5FFD\u7565\u6240\u6709\u300C\u7B2CX\u7AE0\u300D\uFF1BTODO.* \u5FFD\u7565\u4EE5 TODO \u5F00\u5934\u7684\u6807\u9898\u3002\u4FEE\u6539\u540E\u9700\u8981\u91CD\u5EFA\u7D22\u5F15\u3002").addTextArea((text) => {
          text.setPlaceholder("^\u7B2C.*\u7AE0$\n^TODO.*\n^\u8349\u7A3F").setValue(this.plugin.settings.ignoreTitlePatterns.join("\n")).onChange(async (value) => {
            this.plugin.settings.ignoreTitlePatterns = value.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
          text.inputEl.rows = 3;
        });
      }
      if (this.createSettingIfMatch(body, "\u5FFD\u7565\u77ED\u6807\u9898", "\u5B57\u7B26\u6570\u5C11\u4E8E\u6B64\u503C\u7684\u6807\u9898\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B")) {
        new import_obsidian.Setting(body).setName("\u5FFD\u7565\u77ED\u6807\u9898\uFF08\u5C11\u4E8E X \u5B57\u7B26\u4E0D\u68C0\u6D4B\uFF09").setDesc("\u5B57\u7B26\u6570\u5C11\u4E8E\u6B64\u503C\u7684\u6807\u9898\u4E0D\u53C2\u4E0E\u91CD\u590D\u68C0\u6D4B\u3002\u8BBE\u4E3A 0 \u8868\u793A\u4E0D\u9650\u5236\uFF1B\u5EFA\u8BAE 3-5\u3002\u4F8B\u5982\u8BBE\u4E3A 3 \u53EF\u5FFD\u7565\u300C\u7B2C\u4E00\u7AE0\u300D\u8FD9\u7C7B\u77ED\u6807\u9898\u3002").addText((text) => {
          text.setPlaceholder("5").setValue(String(this.plugin.settings.minTitleLength)).onChange(async (value) => {
            const num = parseInt(value);
            if (!isNaN(num) && num >= 0) {
              this.plugin.settings.minTitleLength = num;
              await this.plugin.saveSettings();
              this.scheduleRebuild();
            }
          });
          text.inputEl.type = "number";
          text.inputEl.style.width = "80px";
        });
      }
      if (this.createSettingIfMatch(body, "\u6807\u9898\u7B49\u7EA7\u8303\u56F4", "\u9650\u5236\u68C0\u6D4B\u7684\u6807\u9898\u7B49\u7EA7\u8303\u56F4\uFF0C\u6392\u9664\u8FC7\u6DF1\u5C42\u7EA7\u7684\u4F4E\u91CD\u8981\u6027\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u6807\u9898\u7B49\u7EA7\u8303\u56F4").setDesc(
          "\u4EC5\u68C0\u6D4B\u6307\u5B9A\u7B49\u7EA7\u53CA\u4EE5\u4E0A\u7684\u6807\u9898\uFF08# \u4E3A 1 \u7EA7\uFF0C## \u4E3A 2 \u7EA7\uFF0C\u4F9D\u6B64\u7C7B\u63A8\uFF09\u3002\u9009\u62E9\u300C\u5168\u90E8\u300D\u5219\u68C0\u6D4B\u6240\u6709\u7B49\u7EA7\uFF1B\u9009\u62E9\u300C2 \u7EA7\u300D\u5219\u53EA\u68C0\u6D4B\u4E00\u7EA7(#)\u548C\u4E8C\u7EA7(##)\u6807\u9898\uFF0C\u5FFD\u89C6\u4E09\u7EA7\u53CA\u4EE5\u4E0B\u66F4\u6DF1\u5C42\u6807\u9898\u3002"
        ).addDropdown((dropdown) => {
          dropdown.addOption("1", "\u4EC5\u4E00\u7EA7\u6807\u9898 (#)").addOption("2", "\u4E00\u7EA7\u548C\u4E8C\u7EA7\u6807\u9898 (##)").addOption("3", "\u6700\u9AD8\u5230\u4E09\u7EA7\u6807\u9898 (###)").addOption("4", "\u6700\u9AD8\u5230\u56DB\u7EA7\u6807\u9898 (####)").addOption("5", "\u6700\u9AD8\u5230\u4E94\u7EA7\u6807\u9898 (#####)").addOption("6", "\u5168\u90E8\u7B49\u7EA7");
          dropdown.setValue(String(this.plugin.settings.maxHeadingLevel));
          dropdown.onChange(async (value) => {
            const level = parseInt(value);
            if (!isNaN(level) && level >= 1 && level <= 6) {
              this.plugin.settings.maxHeadingLevel = level;
              await this.plugin.saveSettings();
              this.scheduleRebuild();
            }
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u6392\u9664\u540C\u4E00\u6587\u6863\u5185\u7684\u91CD\u590D/\u76F8\u4F3C", "\u5FFD\u7565\u4EC5\u51FA\u73B0\u5728\u540C\u4E00\u7BC7\u7B14\u8BB0\u5185\u7684\u91CD\u590D\u6216\u76F8\u4F3C\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u6392\u9664\u540C\u4E00\u6587\u6863\u5185\u7684\u91CD\u590D/\u76F8\u4F3C\u6807\u9898").setDesc(
          "\u5F00\u542F\u540E\uFF0C\u4EC5\u51FA\u73B0\u5728\u540C\u4E00\u7BC7\u7B14\u8BB0\u5185\u7684\u91CD\u590D\u6216\u76F8\u4F3C\u6807\u9898\u5C06\u88AB\u5FFD\u7565\u2014\u2014\u4F8B\u5982\u7F51\u9875\u5BFC\u51FA\u65F6\u540C\u4E00\u6587\u672C\u88AB\u540C\u65F6\u8BB0\u4E3A\u4E00\u7EA7\u6807\u9898\u548C\u4E8C\u7EA7\u6807\u9898\u7684\u60C5\u51B5\u3002\u8DE8\u6587\u6863\u7684\u91CD\u590D/\u76F8\u4F3C\u4E0D\u53D7\u5F71\u54CD\u3002"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.excludeSameFile).onChange(async (value) => {
            this.plugin.settings.excludeSameFile = value;
            await this.plugin.saveSettings();
            this.plugin.refreshBrowserView();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u68C0\u6D4B\u540C\u4E00\u6587\u6863\u5185\u91CD\u590D\u6807\u9898", "\u590D\u5236\u540C\u4E00\u6587\u6863\u591A\u4E2A\u76F8\u540C\u6807\u9898\u65F6\u4E5F\u6807\u8BB0\u4E3A\u91CD\u590D")) {
        new import_obsidian.Setting(body).setName("\u68C0\u6D4B\u540C\u4E00\u6587\u6863\u5185\u91CD\u590D\u6807\u9898").setDesc(
          "\u5F00\u542F\u540E\uFF0C\u5373\u4F7F\u91CD\u590D\u6807\u9898\u90FD\u51FA\u73B0\u5728\u540C\u4E00\u7BC7\u7B14\u8BB0\u5185\uFF08\u4F8B\u5982\u4F60\u590D\u5236\u4E86\u540C\u4E00\u6587\u6863\u91CC\u7684\u51E0\u4E2A\u76F8\u540C\u5927\u7EB2\u6807\u9898\u505A\u6D4B\u8BD5\uFF09\uFF0C\u4E5F\u4F1A\u88AB\u6807\u8BB0\u4E3A\u91CD\u590D\u3002\u4E0E\u4E0A\u65B9\u201C\u6392\u9664\u540C\u4E00\u6587\u6863\u5185\u7684\u91CD\u590D/\u76F8\u4F3C\u6807\u9898\u201D\u76F8\u4E92\u72EC\u7ACB\uFF1A\u540E\u8005\u63A7\u5236\u8DE8\u6587\u6863\u91CD\u590D\u662F\u5426\u6392\u9664\u81EA\u8EAB\u6587\u4EF6\uFF0C\u672C\u9879\u63A7\u5236\u672C\u6587\u4EF6\u5185\u91CD\u590D\u662F\u5426\u4E5F\u7B97\u91CD\u590D\u3002"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.detectSameFileDuplicates).onChange(async (value) => {
            this.plugin.settings.detectSameFileDuplicates = value;
            await this.plugin.saveSettings();
            this.plugin.refreshWordCountView();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u9ED8\u8BA4\u6298\u53E0\u91CD\u590D\u7EC4", "\u5F00\u542F\u540E\u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668\u4E2D\u7684\u5404\u7EC4\u9ED8\u8BA4\u6298\u53E0\u6536\u8D77")) {
        new import_obsidian.Setting(body).setName("\u9ED8\u8BA4\u6298\u53E0\u91CD\u590D\u7EC4").setDesc("\u5F00\u542F\u540E\uFF0C\u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668\u4E2D\u7684\u5404\u7EC4\u9ED8\u8BA4\u6298\u53E0\u6536\u8D77\uFF0C\u907F\u514D\u5217\u8868\u8FC7\u957F\u3002\u53EF\u70B9\u51FB\u5C55\u5F00\u67E5\u770B\u8BE6\u60C5\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.defaultCollapsed).onChange(async (value) => {
            this.plugin.settings.defaultCollapsed = value;
            await this.plugin.saveSettings();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u76F8\u4F3C\u68C0\u6D4B");
      if (this.createSettingIfMatch(body, "\u542F\u7528\u76F8\u4F3C\u68C0\u6D4B", "\u4E0D\u4EC5\u68C0\u6D4B\u5B8C\u5168\u76F8\u540C\u7684\u6807\u9898\u4E5F\u68C0\u6D4B\u9AD8\u5EA6\u76F8\u4F3C\u7684\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u542F\u7528\u76F8\u4F3C\u68C0\u6D4B").setDesc("\u4E0D\u4EC5\u68C0\u6D4B\u5B8C\u5168\u76F8\u540C\u7684\u6807\u9898\uFF0C\u4E5F\u68C0\u6D4B\u9AD8\u5EA6\u76F8\u4F3C\u7684\u6807\u9898\uFF08\u5982\u5927\u5C0F\u5199\u3001\u6807\u70B9\u5DEE\u5F02\uFF09\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.enableSimilarityDetection).onChange(async (value) => {
            this.plugin.settings.enableSimilarityDetection = value;
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u76F8\u4F3C\u5EA6\u9608\u503C", "Dice \u7CFB\u6570\u9608\u503C\u9AD8\u4E8E\u6B64\u503C\u89C6\u4E3A\u76F8\u4F3C\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u76F8\u4F3C\u5EA6\u9608\u503C").setDesc("Dice \u7CFB\u6570\u9608\u503C\uFF0C\u9AD8\u4E8E\u6B64\u503C\u89C6\u4E3A\u76F8\u4F3C\u6807\u9898\u30021.0=\u5B8C\u5168\u76F8\u540C\uFF0C0.85=\u9AD8\u5EA6\u76F8\u4F3C\uFF0C0.5=\u90E8\u5206\u76F8\u4F3C\u3002").addSlider((slider) => {
          slider.setLimits(0.5, 1, 0.01).setValue(this.plugin.settings.similarityThreshold).setDynamicTooltip().onChange(async (value) => {
            this.plugin.settings.similarityThreshold = value;
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u6807\u9898\u6E05\u6D17");
      if (this.createSettingIfMatch(body, "\u81EA\u52A8\u6E05\u6D17\u6807\u9898", "\u6309\u5206\u9694\u7B26\u62C6\u5206\u6807\u9898\u53D6\u6700\u957F\u7247\u6BB5")) {
        new import_obsidian.Setting(body).setName("\u81EA\u52A8\u6E05\u6D17\u6807\u9898").setDesc("\u6309\u5206\u9694\u7B26\u62C6\u5206\u6807\u9898\uFF0C\u53D6\u6700\u957F\u7247\u6BB5\u4F5C\u4E3A\u6838\u5FC3\u6807\u9898\u3002\u53EF\u7528\u4E8E\u5265\u79BB\u4F5C\u8005\u3001\u6765\u6E90\u7B49\u9644\u52A0\u4FE1\u606F\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.enableAutoClean).onChange(async (value) => {
            this.plugin.settings.enableAutoClean = value;
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u6E05\u6D17\u5206\u9694\u7B26", "\u7528\u4E8E\u62C6\u5206\u6807\u9898\u7684\u5B57\u7B26")) {
        new import_obsidian.Setting(body).setName("\u6E05\u6D17\u5206\u9694\u7B26").setDesc("\u7528\u4E8E\u62C6\u5206\u6807\u9898\u7684\u5B57\u7B26\uFF0C\u6700\u957F\u7684\u7247\u6BB5\u5C06\u4F5C\u4E3A\u6838\u5FC3\u6807\u9898\u53C2\u4E0E\u5339\u914D\u3002").addText((text) => {
          text.setPlaceholder("| - \u2014\u2014 \u2013 \xB7").setValue(this.plugin.settings.cleanSeparators).onChange(async (value) => {
            this.plugin.settings.cleanSeparators = value;
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u522B\u540D\u6865\u63A5\u5339\u914D", "\u628A\u4EBA\u6C11\u7F51\u8BC4\uFF1Axxx\u4E0Exxx\u8BC6\u522B\u4E3A\u540C\u4E00\u4E3B\u9898")) {
        new import_obsidian.Setting(body).setName("\u522B\u540D\u6865\u63A5\u5339\u914D\uFF08\u7F3A\u53E3 C\uFF09").setDesc(
          "\u5F00\u542F\u540E\uFF0C\u5BF9\u6807\u9898\u505A\u300C\u53BB\u4FEE\u9970\u524D\u7F00/\u5C3E\u7F00\u3001emoji \u5F52\u4E00\u3001\u6E05\u6D17\u7247\u6BB5\u300D\u7B49\u522B\u540D\u5904\u7406\uFF0C\u628A\u300C\u4EBA\u6C11\u7F51\u8BC4\uFF1Axxx\u300D\u4E0E\u300Cxxx\u300D\u3001\u6216\u5E26 emoji/\u7A7A\u683C\u5DEE\u5F02\u7684\u540C\u4E00\u6587\u7AE0\u540D\u8BC6\u522B\u4E3A\u540C\u4E00\u4E3B\u9898\uFF0C\u907F\u514D\u5F52\u4E00\u5316/\u6E05\u6D17\u5DEE\u5F02\u5BFC\u81F4\u7684\u6F0F\u62A5\uFF08\u4F60\u4EE5\u4E3A\u6CA1\u6536\u5F55\uFF0C\u5176\u5B9E\u5DF2\u6536\u5F55\uFF09\u3002\u4EC5\u589E\u5F3A\u8DE8\u6587\u6863\u7CBE\u786E\u5339\u914D\uFF0C\u4E0D\u5F71\u54CD\u76F8\u4F3C\u805A\u7C7B\u3002"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.aliasMatching).onChange(async (value) => {
            this.plugin.settings.aliasMatching = value;
            await this.plugin.saveSettings();
            this.scheduleRebuild();
          });
        });
        if (this.createSettingIfMatch(body, "frontmatter\u6807\u9898\u8BC6\u522B", "\u628Afrontmatter\u7684title\u4E5F\u7EB3\u5165\u8DE8\u6587\u6863\u91CD\u590D\u5224\u5B9A")) {
          new import_obsidian.Setting(body).setName("frontmatter \u6807\u9898\u8BC6\u522B\uFF08#1\uFF09").setDesc(
            "\u5F00\u542F\u540E\uFF0C\u9664\u6587\u6863\u5185 # \u6807\u9898\u5916\uFF0C\u8FD8\u4F1A\u8BFB\u53D6\u6BCF\u4E2A\u6587\u4EF6 YAML frontmatter \u7684 title \u5B57\u6BB5\uFF0C\u5C06\u5176\u4F5C\u4E3A\u6587\u7AE0\u540D\u7EB3\u5165\u8DE8\u6587\u6863\u91CD\u590D\u5224\u5B9A\uFF08\u7C98\u8D34\u63D0\u793A/\u72B6\u6001\u680F/\u641C\u7D22/\u5B57\u6570\u89C6\u56FE\u90FD\u4F1A\u547D\u4E2D\uFF09\u3002frontmatter \u6807\u9898\u4EC5\u53C2\u4E0E\u5224\u5B9A\uFF0C\u4E0D\u4F1A\u5728\u7F16\u8F91\u5668\u5185\u9AD8\u4EAE\u3002"
          ).addToggle((toggle) => {
            toggle.setValue(this.plugin.settings.frontmatterTitle).onChange(async (value) => {
              this.plugin.settings.frontmatterTitle = value;
              await this.plugin.saveSettings();
              this.scheduleRebuild();
            });
          });
        }
        if (this.createSettingIfMatch(body, "\u5FAE\u4FE1\u6458\u5F55\u9884\u8BBE", "\u4E00\u952E\u5957\u7528\u5FAE\u4FE1\u6458\u5F55\u63A8\u8350\u914D\u7F6E")) {
          new import_obsidian.Setting(body).setName("\u5FAE\u4FE1\u6458\u5F55\u9884\u8BBE\u6A21\u5F0F\uFF08#9\uFF09").setDesc(
            "\u5F00\u542F\u540E\u4E00\u952E\u5957\u7528\u5FAE\u4FE1\u6458\u5F55\u63A8\u8350\u914D\u7F6E\uFF1A\u5206\u9694\u7B26\u542B\u300C\uFF1A/\uFF5C/\xB7\u300D\u3001\u542F\u7528\u522B\u540D\u6865\u63A5\u3001frontmatter \u6807\u9898\u8BC6\u522B\u3001\u5FFD\u7565\u300C\u76EE\u5F55/\u53C2\u8003/\u53C2\u8003\u8D44\u6599\u300D\u7B49\u5E38\u89C1\u975E\u6587\u7AE0\u6807\u9898\u3002\u5957\u7528\u540E\u5982\u9700\u5FAE\u8C03\uFF0C\u53EF\u5728\u5BF9\u5E94\u5206\u7EC4\u5355\u72EC\u4FEE\u6539\u3002"
          ).addToggle((toggle) => {
            toggle.setValue(this.plugin.settings.wechatPreset).onChange(async (value) => {
              this.plugin.settings.wechatPreset = value;
              await this.plugin.applyWechatPreset(value);
              await this.plugin.saveSettings();
              this.scheduleRebuild();
            });
          });
        }
      }
    }
    {
      const body = this.createGroup(containerEl, "\u5B57\u6570\u7EDF\u8BA1");
      if (this.createSettingIfMatch(body, "\u7EDF\u8BA1\u6A21\u5F0F", "\u9009\u62E9\u6309\u4E2D\u6587\u5B57\u7B26\u6570\u6216\u82F1\u6587\u5355\u8BCD\u6570\u7EDF\u8BA1")) {
        new import_obsidian.Setting(body).setName("\u7EDF\u8BA1\u6A21\u5F0F").setDesc("\u9009\u62E9\u6309\u4E2D\u6587\u5B57\u7B26\u6570\u6216\u82F1\u6587\u5355\u8BCD\u6570\u7EDF\u8BA1\u3002").addDropdown((dropdown) => {
          dropdown.addOption("chinese", "\u4E2D\u6587\u5B57\u7B26").addOption("english", "\u82F1\u6587\u5355\u8BCD").setValue(this.plugin.settings.wordCountMode).onChange(async (value) => {
            this.plugin.settings.wordCountMode = value;
            await this.plugin.saveSettings();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u9AD8\u4EAE\u6807\u8BB0\u6837\u5F0F");
      if (this.createSettingIfMatch(body, "\u6807\u8BB0\u98CE\u683C", "\u9009\u62E9\u91CD\u590D\u76F8\u4F3C\u6807\u9898\u5728\u7F16\u8F91\u5668\u4E2D\u7684\u6807\u8BB0\u65B9\u5F0F")) {
        new import_obsidian.Setting(body).setName("\u6807\u8BB0\u98CE\u683C").setDesc("\u9009\u62E9\u91CD\u590D/\u76F8\u4F3C\u6807\u9898\u5728\u7F16\u8F91\u5668\u4E2D\u7684\u6807\u8BB0\u65B9\u5F0F\u3002").addDropdown((dropdown) => {
          dropdown.addOption("background", "\u80CC\u666F\u9AD8\u4EAE").addOption("underline", "\u4E0B\u5212\u7EBF\u6807\u8BB0").addOption("border-left", "\u5DE6\u4FA7\u8FB9\u6846").addOption("text-label", "\u6587\u5B57\u6807\u7B7E\uFF08\u524D\u7F00\uFF09").setValue(this.plugin.settings.highlightStyle).onChange(async (value) => {
            this.plugin.settings.highlightStyle = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u5B8C\u5168\u91CD\u590D\u989C\u8272", "\u5B8C\u5168\u91CD\u590D\u6807\u9898\u7684\u6807\u8BB0\u989C\u8272")) {
        new import_obsidian.Setting(body).setName("\u5B8C\u5168\u91CD\u590D\u989C\u8272").setDesc("\u5B8C\u5168\u91CD\u590D\u6807\u9898\u7684\u6807\u8BB0\u989C\u8272\u3002\u652F\u6301 rgba\u3001#hex \u7B49\u683C\u5F0F\u3002").addText((text) => {
          text.setPlaceholder("rgba(255,80,80,0.18)").setValue(this.plugin.settings.highlightColorExact).onChange(async (value) => {
            this.plugin.settings.highlightColorExact = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u76F8\u4F3C\u6807\u9898\u989C\u8272", "\u76F8\u4F3C\u6807\u9898\u7684\u6807\u8BB0\u989C\u8272")) {
        new import_obsidian.Setting(body).setName("\u76F8\u4F3C\u6807\u9898\u989C\u8272").setDesc("\u76F8\u4F3C\u6807\u9898\u7684\u6807\u8BB0\u989C\u8272\u3002").addText((text) => {
          text.setPlaceholder("rgba(255,165,0,0.18)").setValue(this.plugin.settings.highlightColorSimilar).onChange(async (value) => {
            this.plugin.settings.highlightColorSimilar = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u5B8C\u5168\u91CD\u590D\u6587\u5B57\u6807\u7B7E", "\u6587\u5B57\u6807\u7B7E\u524D\u7F00")) {
        new import_obsidian.Setting(body).setName("\u5B8C\u5168\u91CD\u590D\u6587\u5B57\u6807\u7B7E").setDesc("\u5F53\u6807\u8BB0\u98CE\u683C\u4E3A\u3010\u6587\u5B57\u6807\u7B7E\u3011\u65F6\uFF0C\u5728\u5B8C\u5168\u91CD\u590D\u6807\u9898\u524D\u6DFB\u52A0\u7684\u524D\u7F00\u6587\u5B57\u3002").addText((text) => {
          text.setPlaceholder("\u3010\u91CD\u590D\u3011").setValue(this.plugin.settings.customExactPrefix).onChange(async (value) => {
            this.plugin.settings.customExactPrefix = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u76F8\u4F3C\u6807\u9898\u6587\u5B57\u6807\u7B7E", "\u6587\u5B57\u6807\u7B7E\u524D\u7F00")) {
        new import_obsidian.Setting(body).setName("\u76F8\u4F3C\u6807\u9898\u6587\u5B57\u6807\u7B7E").setDesc("\u5F53\u6807\u8BB0\u98CE\u683C\u4E3A\u3010\u6587\u5B57\u6807\u7B7E\u3011\u65F6\uFF0C\u5728\u76F8\u4F3C\u6807\u9898\u524D\u6DFB\u52A0\u7684\u524D\u7F00\u6587\u5B57\u3002").addText((text) => {
          text.setPlaceholder("\u3010\u76F8\u4F3C\u3011").setValue(this.plugin.settings.customSimilarPrefix).onChange(async (value) => {
            this.plugin.settings.customSimilarPrefix = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u7F16\u8F91\u5668\u5185\u9AD8\u4EAE\u91CD\u590D\u6807\u9898", "\u5173\u95ED\u540E\u7F16\u8F91\u5668\u4E2D\u4E0D\u518D\u663E\u793A\u91CD\u590D\u76F8\u4F3C\u6807\u9898\u7684\u9AD8\u4EAE\u6807\u8BB0")) {
        new import_obsidian.Setting(body).setName("\u7F16\u8F91\u5668\u5185\u9AD8\u4EAE\u91CD\u590D\u6807\u9898").setDesc("\u5173\u95ED\u540E\uFF0C\u7F16\u8F91\u5668\u4E2D\u4E0D\u518D\u663E\u793A\u91CD\u590D/\u76F8\u4F3C\u6807\u9898\u7684\u9AD8\u4EAE\u6807\u8BB0\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.highlightInEditor).onChange(async (value) => {
            this.plugin.settings.highlightInEditor = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u9AD8\u4EAE\u5168\u5E93\u91CD\u590D\u6807\u9898", "\u540C\u65F6\u9AD8\u4EAE\u5728\u5176\u4ED6\u6587\u4EF6\u4E2D\u4E5F\u51FA\u73B0\u7684\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u9AD8\u4EAE\u5168\u5E93\u91CD\u590D\u6807\u9898").setDesc("\u540C\u65F6\u9AD8\u4EAE\u201C\u5728\u5176\u4ED6\u6587\u4EF6\u4E2D\u4E5F\u51FA\u73B0\u201D\u7684\u6807\u9898\uFF08\u8DE8\u5E93\u91CD\u590D\uFF09\u3002\u5173\u95ED\u540E\u4EC5\u9AD8\u4EAE\u5F53\u524D\u6587\u6863\u5185\u7684\u91CD\u590D\u6807\u9898\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.highlightCrossDuplicates).onChange(async (value) => {
            this.plugin.settings.highlightCrossDuplicates = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u70B9\u51FB\u91CD\u590D\u6807\u9898\u67E5\u770B\u91CD\u590D\u4F4D\u7F6E", "\u5728\u91CD\u590D\u6807\u9898\u524D\u663E\u793A\u8DF3\u8F6C\u6309\u94AE")) {
        new import_obsidian.Setting(body).setName("\u70B9\u51FB\u91CD\u590D\u6807\u9898\u67E5\u770B\u91CD\u590D\u4F4D\u7F6E").setDesc("\u5728\u91CD\u590D\u6807\u9898\u524D\u663E\u793A\u4E00\u4E2A\u6309\u94AE\uFF0C\u70B9\u51FB\u540E\u5F39\u51FA\u83DC\u5355\uFF0C\u5217\u51FA\u6240\u6709\u91CD\u590D\u4F4D\u7F6E\u5E76\u53EF\u76F4\u63A5\u8DF3\u8F6C\u3001\u5BF9\u6BD4\u6216\u5FFD\u7565\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.showJumpButton).onChange(async (value) => {
            this.plugin.settings.showJumpButton = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u7C98\u8D34\u65F6\u4E3B\u52A8\u63D0\u793A\u5DF2\u6536\u5F55", "\u7C98\u8D34\u542B\u6807\u9898\u5185\u5BB9\u65F6\u82E5\u5E93\u91CC\u5DF2\u6536\u5F55\u5219\u5F39\u6301\u4E45\u901A\u77E5")) {
        new import_obsidian.Setting(body).setName("\u7C98\u8D34\u65F6\u4E3B\u52A8\u63D0\u793A\u5DF2\u6536\u5F55\uFF08\u7F3A\u53E3 E\uFF09").setDesc(
          "\u7C98\u8D34\u5185\u5BB9\u65F6\uFF0C\u82E5\u5176\u4E2D\u5305\u542B\u7684\u6807\u9898\u5728\u5E93\u91CC\u5DF2\u5B58\u5728\uFF08\u8DE8\u6587\u6863\u91CD\u590D\uFF09\uFF0C\u7ACB\u5373\u5F39\u51FA\u4E00\u6761\u6301\u4E45\u901A\u77E5\uFF088 \u79D2\u3001\u6BCF\u6B21\u7C98\u8D34\u72EC\u7ACB\u5224\u65AD\u3001\u4E0D\u9632\u6296\u5408\u5E76\uFF09\uFF0C\u907F\u514D\u9AD8\u4EAE\u6EDA\u51FA\u89C6\u91CE\u800C\u9519\u8FC7\u3002\n\u63D0\u793A\u793A\u4F8B\uFF1A\n\u2022 \u5355\u6761\uFF1A\u300C\u{1F4DA}\u300A\u4EBA\u6C11\u7F51\u8BC4\uFF1Axxx\u300B\u4F60\u4E4B\u524D\u5DF2\u6536\u5F55\u8FC7\uFF08\u5728\u300A\u6587\u6863A\u300B\uFF09\u3002\u8FD9\u6B21\u7C98\u8D34\u4E0D\u4F1A\u91CD\u590D\u521B\u5EFA\uFF0C\u53EF\u76F4\u63A5\u8DF3\u539F\u6587\u6863\u67E5\u770B\u3002\u300D\n\u2022 \u591A\u6761\uFF1A\u300C\u{1F4DA} \u8FD9 3 \u4E2A\u6807\u9898\u4F60\u4E4B\u524D\u90FD\u6536\u5F55\u8FC7\uFF1A\u300AA\u300B\u3001\u300AB\u300B\u3001\u300AC\u300B \u7B49\u3002\u300D"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.notifyOnPaste).onChange(async (value) => {
            this.plugin.settings.notifyOnPaste = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u624B\u52A8\u8F93\u5165\u65F6\u63D0\u793A\u5DF2\u6536\u5F55", "\u624B\u52A8\u952E\u5165\u6807\u9898\u65F6\u82E5\u5E93\u91CC\u5DF2\u6536\u5F55\u4E5F\u5F39\u8B66\u544A")) {
        new import_obsidian.Setting(body).setName("\u624B\u52A8\u8F93\u5165\u65F6\u63D0\u793A\u5DF2\u6536\u5F55\uFF08\u7F3A\u53E3 E2\uFF09").setDesc(
          "\u624B\u52A8\u5728\u7F16\u8F91\u5668\u952E\u5165 # \u6807\u9898\u65F6\uFF0C\u82E5\u6807\u9898\u5728\u5E93\u91CC\u5DF2\u6536\u5F55\uFF08\u8DE8\u6587\u6863\u91CD\u590D\uFF09\u5219\u5F39\u8B66\u544A Notice\uFF088 \u79D2\u30013 \u79D2\u5185\u540C\u6807\u9898\u4E0D\u91CD\u590D\u63D0\u793A\uFF09\u3002\u4E0E\u300C\u7C98\u8D34\u65F6\u63D0\u793A\u300D\u4E92\u8865\uFF1A\u8986\u76D6\u4ECE\u5FAE\u4FE1\u76F4\u63A5\u590D\u5236\u6807\u9898\u5230\u6B63\u6587\u3001\u6216\u624B\u6253\u6807\u9898\u7684\u573A\u666F\u3002\n\u6CE8\u610F\uFF1A\u7F16\u8F91\u5668\u5185\u4E0D\u518D\u7ED9\u6807\u9898\u52A0\u80CC\u666F\u9AD8\u4EAE\uFF08v2.0.50 \u8D77\u8BE5\u8DEF\u7EBF\u5E9F\u5F03\uFF0C\u76F8\u5173\u4EE3\u7801\u79FB\u5165 src/_archive/ \u4F5C\u6280\u672F\u50A8\u5907\uFF09\u3002"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.notifyOnInput).onChange(async (value) => {
            this.plugin.settings.notifyOnInput = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u72B6\u6001\u680F\u663E\u793A\u5DF2\u6536\u5F55\u6570", "\u72B6\u6001\u680F\u5E38\u9A7B\u663E\u793A\u5F53\u524D\u6587\u6863\u5DF2\u6536\u5F55\u5904\u6570")) {
        new import_obsidian.Setting(body).setName("\u72B6\u6001\u680F\u663E\u793A\u5DF2\u6536\u5F55\u6570\uFF08\u7F3A\u53E3 E\uFF09").setDesc(
          "\u5728\u72B6\u6001\u680F\u5E38\u9A7B\u663E\u793A\u5F53\u524D\u7B14\u8BB0\u7684\u5DF2\u6536\u5F55\u60C5\u51B5\uFF0C\u968F\u6587\u4EF6\u5207\u6362/\u7F16\u8F91\u5B9E\u65F6\u66F4\u65B0\uFF0C\u5373\u4F7F\u4E0D\u6253\u5F00\u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668\u4E5F\u80FD\u4E00\u773C\u770B\u5230\u672C\u7BC7\u91CC\u6709\u54EA\u4E9B\u6807\u9898\u5DF2\u6536\u5F55\u8FC7\u3002\n\u663E\u793A\u793A\u4F8B\uFF1A\n\u2022 \u300C\u{1F4DA} \u672C\u6587 3 \u5904\u5DF2\u6536\u5F55\u8FC7\u300D\n\u2022 \u300C\u{1F4DA} \u672C\u6587\u6682\u65E0\u5DF2\u6536\u5F55\u6807\u9898\u300D"
        ).addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.statusBarCollectedCount).onChange(async (value) => {
            this.plugin.settings.statusBarCollectedCount = value;
            await this.plugin.saveSettings();
            this.plugin.updateStatusBarVisibility();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u5BF9\u6BD4\u5F15\u64CE\uFF08\u6241\u5E73\u5316\u53CC\u5411\u6620\u5C04\uFF09");
      body.createEl("p", {
        text: "\u5BF9\u6BD4\u4E24\u6BB5\u6B63\u6587\u65F6\uFF0C\u5148\u5265\u79BB\u6362\u884C\u7B26\u518D\u505A\u5B57\u7B26\u7EA7 Diff\uFF08\\n \u53EA\u662F\u6392\u7248\u566A\u97F3\u800C\u975E\u8BED\u4E49\u8FB9\u754C\uFF09\uFF0C\u4ECE\u800C\u80FD\u8BC6\u522B\u201C\u540C\u4E00\u6BB5\u6587\u5B57\u88AB\u4E0D\u540C\u65B9\u5F0F\u62C6\u6210\u591A\u6BB5\u201D\u7684\u8DE8\u6BB5\u843D\u91CD\u590D\uFF0C\u5E76\u4FDD\u7559\u539F\u59CB\u6392\u7248\u3002",
        cls: "setting-item-description"
      });
      if (this.createSettingIfMatch(body, "\u5FFD\u7565\u7A7A\u767D\u5B57\u7B26", "\u989D\u5916\u5265\u79BB\u7A7A\u683C\u5168\u89D2\u7A7A\u683C\u540E\u518D\u6BD4\u8F83")) {
        new import_obsidian.Setting(body).setName("\u5FFD\u7565\u7A7A\u767D\u5B57\u7B26").setDesc('\u989D\u5916\u5265\u79BB\u7A7A\u683C/\u5168\u89D2\u7A7A\u683C\u540E\u518D\u6BD4\u8F83\uFF0C\u53EF\u8BC6\u522B "A B" \u4E0E "AB" \u76F8\u540C\uFF1B\u4EE3\u4EF7\u662F\u65E0\u6CD5\u533A\u5206 "\u7B2C \u4E00\u7AE0" \u4E0E "\u7B2C\u4E00\u7AE0"\u3002\u9ED8\u8BA4\u5173\u95ED\u3002').addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.flatIgnoreWhitespace).onChange(async (value) => {
            this.plugin.settings.flatIgnoreWhitespace = value;
            await this.plugin.saveSettings();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u5408\u5E76\u9009\u9879");
      if (this.createSettingIfMatch(body, "\u6765\u6E90\u6807\u6CE8\u98CE\u683C", "\u5408\u5E76\u6587\u4EF6\u4E2D\u6807\u6CE8\u5404\u6765\u6E90\u7684\u65B9\u5F0F")) {
        new import_obsidian.Setting(body).setName("\u6765\u6E90\u6807\u6CE8\u98CE\u683C").setDesc("\u5408\u5E76\u6587\u4EF6\u4E2D\u6807\u6CE8\u5404\u6765\u6E90\u7684\u65B9\u5F0F\u3002").addDropdown((dropdown) => {
          dropdown.addOption("hidden", "%% \u9690\u85CF\u6CE8\u91CA %%").addOption("callout", "> [!source] \u6298\u53E0\u5757").setValue(this.plugin.settings.commentStyle).onChange(async (value) => {
            this.plugin.settings.commentStyle = value;
            await this.plugin.saveSettings();
          });
        });
      }
      if (this.createSettingIfMatch(body, "\u81EA\u52A8\u6DFB\u52A0\u6765\u6E90\u6807\u6CE8", "\u5408\u5E76\u65F6\u81EA\u52A8\u4E3A\u5404\u6765\u6E90\u72EC\u6709\u5185\u5BB9\u6DFB\u52A0\u6807\u6CE8")) {
        new import_obsidian.Setting(body).setName("\u81EA\u52A8\u6DFB\u52A0\u6765\u6E90\u6807\u6CE8").setDesc("\u5408\u5E76\u65F6\u81EA\u52A8\u4E3A\u5404\u6765\u6E90\u72EC\u6709\u5185\u5BB9\u6DFB\u52A0\u3010\u4EE5\u4E0B\u5185\u5BB9\u6765\u81EA\u6587\u4EF6\u3011\u6807\u6CE8\u3002").addToggle((toggle) => {
          toggle.setValue(this.plugin.settings.autoIncludeSourceLabel).onChange(async (value) => {
            this.plugin.settings.autoIncludeSourceLabel = value;
            await this.plugin.saveSettings();
          });
        });
      }
    }
    {
      const body = this.createGroup(containerEl, "\u6027\u80FD");
      if (this.createSettingIfMatch(body, "\u6700\u5927\u805A\u7C7B\u6761\u76EE\u6570", "\u76F8\u4F3C\u6807\u9898\u805A\u7C7B\u5904\u7406\u7684\u6700\u5927\u6570\u91CF")) {
        new import_obsidian.Setting(body).setName("\u6700\u5927\u805A\u7C7B\u6761\u76EE\u6570").setDesc("\u76F8\u4F3C\u6807\u9898\u805A\u7C7B\u5904\u7406\u7684\u6700\u5927\u6570\u91CF\u3002\u8D85\u8FC7\u6B64\u503C\u5C06\u8DF3\u8FC7\u76F8\u4F3C\u68C0\u6D4B\u3002\u5982\u679C\u4ED3\u5E93\u5F88\u5927\u4E14\u6027\u80FD\u4E0D\u4F73\uFF0C\u53EF\u9002\u5F53\u964D\u4F4E\u3002").addText((text) => {
          text.setPlaceholder("50000").setValue(String(this.plugin.settings.maxClusteringItems)).onChange(async (value) => {
            const num = parseInt(value);
            if (!isNaN(num) && num > 0) {
              this.plugin.settings.maxClusteringItems = num;
              await this.plugin.saveSettings();
            }
          });
        });
      }
    }
    this.renderIgnoredHeadingsSection(containerEl);
    {
      const body = this.createGroup(containerEl, "\u7F13\u5B58\u4E0E\u6570\u636E\u7BA1\u7406");
      body.createEl("p", {
        text: "\u7BA1\u7406\u672C\u63D2\u4EF6\u7684\u672C\u5730\u7F13\u5B58\u4E0E\u7D22\u5F15\u6570\u636E\u3002\u6392\u67E5\u7ED3\u679C\u4F1A\u968F\u6587\u6863\u7F16\u8F91\u800C\u53D8\u52A8\uFF0C\u5FC5\u8981\u65F6\u53EF\u91CD\u5EFA\u3002",
        cls: "setting-item-description"
      });
      if (this.createSettingIfMatch(body, "\u91CD\u5EFA\u6807\u9898\u7D22\u5F15", "\u5F3A\u5236\u91CD\u65B0\u626B\u63CF\u5168\u5E93\u6240\u6709\u6807\u9898")) {
        new import_obsidian.Setting(body).setName("\u91CD\u5EFA\u6807\u9898\u7D22\u5F15").setDesc("\u5F3A\u5236\u91CD\u65B0\u626B\u63CF\u5168\u5E93\u6240\u6709\u6807\u9898\uFF08\u91CD\u5EFA\u7F13\u5B58\uFF09\u3002\u5982\u679C\u4F60\u4FEE\u6539\u4E86\u6392\u9664\u89C4\u5219\u6216\u76F8\u4F3C\u5EA6\u8BBE\u7F6E\uFF0C\u5EFA\u8BAE\u91CD\u5EFA\u3002").addButton((button) => {
          button.setButtonText("\u7ACB\u5373\u91CD\u5EFA").setCta().onClick(() => {
            this.plugin.rebuildIndex();
          });
        });
      }
    }
  }
  // ----- 已忽略标题管理面板 -----
  renderIgnoredHeadingsSection(containerEl) {
    const headings = this.plugin.getIgnoredHeadings();
    const count = headings.length;
    const title = `\u5DF2\u5FFD\u7565\u6807\u9898${count > 0 ? ` (${count})` : ""}`;
    const body = this.createGroup(containerEl, title);
    if (count === 0) {
      body.createDiv({
        cls: "hdd-ignored-empty",
        text: "\u6682\u65E0\u5DF2\u5FFD\u7565\u7684\u6807\u9898\u3002\u5728\u7F16\u8F91\u5668\u4E2D\u5BF9\u91CD\u590D\u6807\u9898\u53F3\u952E\u9009\u62E9\u300C\u5FFD\u7565\u300D\u5373\u53EF\u6DFB\u52A0\u3002"
      });
    } else {
      const toolbar = body.createDiv({ cls: "hdd-ignored-toolbar" });
      const filterInput = toolbar.createEl("input", {
        type: "search",
        placeholder: "\u641C\u7D22\u5DF2\u5FFD\u7565\u6807\u9898...",
        cls: "hdd-ignored-filter"
      });
      filterInput.value = this.ignoredFilterText;
      filterInput.addEventListener("input", (e) => {
        this.ignoredFilterText = e.target.value;
        this.display();
      });
      const sortBtn = toolbar.createEl("button", {
        text: this.ignoredSortBy === "time" ? "\u6309\u65F6\u95F4\u6392\u5E8F \u2713" : "\u6309\u6807\u9898\u6392\u5E8F",
        cls: "hdd-ignored-sort-btn"
      });
      sortBtn.addEventListener("click", () => {
        this.ignoredSortBy = this.ignoredSortBy === "time" ? "title" : "time";
        this.display();
      });
      const clearBtn = toolbar.createEl("button", {
        text: "\u6E05\u9664\u5168\u90E8",
        cls: "hdd-ignored-clear-btn"
      });
      clearBtn.addEventListener("click", async () => {
        await this.plugin.clearIgnored();
        this.display();
      });
      let sorted = [...headings];
      if (this.ignoredSortBy === "time") {
        sorted.sort((a, b) => b.ignoredAt - a.ignoredAt);
      } else {
        sorted.sort((a, b) => a.original.localeCompare(b.original));
      }
      if (this.ignoredFilterText) {
        const q = this.ignoredFilterText.toLowerCase();
        sorted = sorted.filter(
          (h) => h.original.toLowerCase().includes(q) || h.filePath.toLowerCase().includes(q)
        );
      }
      const list = body.createDiv({ cls: "hdd-ignored-list" });
      for (const h of sorted) {
        const item = list.createDiv({ cls: "hdd-ignored-item" });
        const info = item.createDiv({ cls: "hdd-ignored-item-info" });
        info.createSpan({ cls: "hdd-ignored-item-title", text: h.original });
        info.createSpan({
          cls: "hdd-ignored-item-file",
          text: h.filePath || "(\u672A\u77E5\u6587\u4EF6)"
        });
        const timeStr = new Date(h.ignoredAt).toLocaleDateString();
        info.createSpan({
          cls: "hdd-ignored-item-time",
          text: timeStr
        });
        const unignoreBtn = item.createEl("button", {
          text: "\u53D6\u6D88\u5FFD\u7565",
          cls: "hdd-ignored-unignore-btn"
        });
        unignoreBtn.addEventListener("click", async () => {
          await this.plugin.unignoreHeading(h.coreTitle || h.target);
          this.display();
        });
      }
      if (sorted.length === 0 && headings.length > 0) {
        list.createDiv({
          cls: "hdd-ignored-empty",
          text: `\u6CA1\u6709\u5339\u914D "${this.ignoredFilterText}" \u7684\u5DF2\u5FFD\u7565\u6807\u9898`
        });
      }
    }
  }
};

// 大纲重复检测/src/utils.ts
function normalize(heading) {
  let result = fullwidthToHalfwidth(heading);
  result = result.replace(/[\p{P}\p{S}]/gu, " ");
  result = result.toLowerCase();
  result = result.replace(/\s+/g, " ").trim();
  return result;
}
function fullwidthToHalfwidth(str) {
  let result = "";
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 65281 && code <= 65374) {
      result += String.fromCharCode(code - 65248);
    } else if (code === 12288) {
      result += " ";
    } else {
      result += str.charAt(i);
    }
  }
  return result;
}
function cleanTitle(normalized, separators) {
  const parts = normalized.split(new RegExp(`[${escapeRegex(separators)}]+`));
  let longest = parts[0] || "";
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.length > longest.length) {
      longest = trimmed;
    }
  }
  return longest.trim();
}
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function getBigrams(s) {
  const bigrams = /* @__PURE__ */ new Set();
  for (let i = 0; i < s.length - 1; i++) {
    bigrams.add(s.substring(i, i + 2));
  }
  return bigrams;
}
function diceCoefficient(a, b) {
  if (a === b)
    return 1;
  if (a.length < 2 || b.length < 2)
    return a === b ? 1 : 0;
  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);
  let intersection = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg))
      intersection++;
  }
  const total = bigramsA.size + bigramsB.size;
  if (total === 0)
    return 0;
  return 2 * intersection / total;
}
function countChineseChars(text) {
  const matches = text.match(/[\u4e00-\u9fa5]/g);
  return matches ? matches.length : 0;
}
function countEnglishWords(text) {
  const matches = text.match(/\b\w+\b/g);
  return matches ? matches.length : 0;
}
var MODIFIER_PREFIXES = [
  "\u4EBA\u6C11\u7F51\u8BC4",
  "\u4EBA\u6C11\u65F6\u8BC4",
  "\u4EBA\u6C11\u9510\u8BC4",
  "\u592E\u89C6\u7F51\u8BC4",
  "\u65B0\u534E\u7F51\u8BC4",
  "\u65B0\u534E\u65F6\u8BC4",
  "\u5149\u660E\u7F51\u8BC4",
  "\u6F8E\u6E43\u8BC4",
  "\u6F8E\u6E43\u65B0\u95FB",
  "\u534A\u6708\u8C08",
  "\u4FA0\u5BA2\u5C9B",
  "\u7389\u6E0A\u8C2D\u5929",
  "\u592E\u89C6\u8BC4\u8BBA",
  "\u7279\u7EA6\u8BC4\u8BBA\u5458",
  "\u7F16\u8005\u6309",
  "\u5BFC\u8BED",
  "\u8350\u8BFB",
  "\u5BFC\u8BFB",
  "\u539F\u521B",
  "\u8F6C\u8F7D",
  "\u8F6C",
  "\u8350",
  "\u91CD\u78C5",
  "\u72EC\u5BB6",
  "\u6DF1\u5EA6",
  "\u70ED\u70B9",
  "\u3010\u539F\u521B\u3011",
  "\u3010\u8F6C\u8F7D\u3011",
  "\u3010\u8350\u8BFB\u3011",
  "\u3010\u6DF1\u5EA6\u3011",
  "\u3010\u70ED\u70B9\u3011",
  "\u{1F4CC}",
  "\u{1F525}",
  "\u2757",
  "\u203C",
  "\u26A0",
  "[\u8F6C]",
  "(\u8F6C)",
  "\uFF08\u8F6C\uFF09"
];
var MODIFIER_SUFFIXES = [
  "\uFF08\u8F6C\uFF09",
  "\uFF08\u8F6C\u8F7D\uFF09",
  "\uFF08\u5DF2\u6536\u5F55\uFF09",
  "(\u8F6C)",
  "(\u8F6C\u8F7D)",
  "(\u5DF2\u6536\u5F55)",
  "\uFF08\u5B8C\uFF09",
  "\uFF08\u5F85\u7EED\uFF09",
  "\uFF08\u5168\u6587\uFF09",
  "\uFF08\u4E0A\uFF09",
  "\uFF08\u4E0B\uFF09",
  "\uFF08\u4E2D\uFF09",
  "\u3010\u5B8C\u3011",
  "\u3010\u5168\u6587\u3011",
  "\u3010\u4E0A\u3011",
  "\u3010\u4E0B\u3011",
  "\uFF5C\u5DF2\u6536\u5F55",
  "|\u5DF2\u6536\u5F55"
];
function computeAliasKeys(original, normalized, autoClean, separators) {
  const aliases = /* @__PURE__ */ new Set();
  if (normalized)
    aliases.add(normalized);
  let stripped = normalized;
  for (const p of MODIFIER_PREFIXES) {
    const pk = normalize(p);
    if (!pk)
      continue;
    const patterns = [
      new RegExp("^" + escapeRegex(pk) + "[\uFF1A:\uFF1A\xB7\\s\\-\u2014\u2013]+"),
      new RegExp("^" + escapeRegex(pk) + "\\s*")
    ];
    for (const re of patterns) {
      const m = stripped.replace(re, "").trim();
      if (m && m.length >= 2 && m !== stripped) {
        stripped = m;
        break;
      }
    }
  }
  if (stripped && stripped !== normalized)
    aliases.add(stripped);
  let strippedSuffix = normalized;
  for (const s of MODIFIER_SUFFIXES) {
    const sk = normalize(s);
    if (!sk)
      continue;
    const re = new RegExp(escapeRegex(sk) + "\\s*$");
    const m = strippedSuffix.replace(re, "").trim();
    if (m && m.length >= 2 && m !== strippedSuffix) {
      strippedSuffix = m;
    }
  }
  if (strippedSuffix && strippedSuffix !== normalized)
    aliases.add(strippedSuffix);
  const both = strippedSuffix.replace(/^[：:：·\s\-—–]+/, "").trim();
  if (both && both !== normalized && both.length >= 2)
    aliases.add(both);
  if (autoClean && separators) {
    const parts = normalized.split(new RegExp(`[${escapeRegex(separators)}]+`));
    for (const part of parts) {
      const p = part.trim();
      if (p && p.length >= 2)
        aliases.add(p);
    }
  }
  const emojiStripped = normalized.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, " ").replace(/\s+/g, " ").trim();
  if (emojiStripped && emojiStripped !== normalized && emojiStripped.length >= 2) {
    aliases.add(emojiStripped);
  }
  aliases.delete("");
  return Array.from(aliases);
}

// 大纲重复检测/src/heading-index.ts
var HeadingIndex = class {
  constructor(app) {
    this.exactMap = /* @__PURE__ */ new Map();
    this.similarGroups = [];
    /* title → group index in similarGroups; rebuilt together with similarGroups */
    this.titleToSimilarGroupIndex = /* @__PURE__ */ new Map();
    this.coreToInfos = /* @__PURE__ */ new Map();
    this.dirtyFlag = false;
    this.excludePatterns = [];
    this.allHeadings = [];
    this.fileHeadings = /* @__PURE__ */ new Map();
    this.similarTitlesCache = /* @__PURE__ */ new Set();
    this.excludeSet = /* @__PURE__ */ new Set();
    this.ignoredTitles = /* @__PURE__ */ new Set();
    this.similarityThreshold = 0.85;
    this.enableSimilarity = true;
    this.enableAutoClean = false;
    /** 索引版本号：每次索引内容结构性变更（重建/增量更新/加载缓存/忽略变更）时递增，
     *  供高亮器检测是否需要重新装饰编辑器。 */
    this.indexVersion = 0;
    this.cleanSeparators = "| - \u2014\u2014 \u2013 \xB7";
    this.maxClusteringItems = 5e4;
    this.minTitleLength = 5;
    this.maxHeadingLevel = 6;
    /** 排除同一文档内的重复/相似（如网页导出导致同文档 H1/H2 相同） */
    this.excludeSameFile = false;
    /** v2.0.51：是否检测同一文档内的重复标题（复制同一文档多个相同标题时标记）。
     *  与 excludeSameFile 解耦：excludeSameFile 控制"跨文档重复是否排除自身文件"，
     *  本开关单独控制"本文件内重复是否也算重复"。 */
    this.detectSameFileDuplicates = true;
    this.excludeRegexPatterns = [];
    this.statusCallback = null;
    /** v2.0.47 ready 由 false 转 true 时回调，用于通知视图强制刷新（修复"缓存加载后索引长期未就绪"） */
    this.readyListeners = [];
    /** 忽略规则：文件夹/文件名模式 */
    this.ignoreFolderPatterns = [];
    this.ignoreFilePatterns = [];
    this.ignoreTitleRegex = [];
    this.ignoreTitlePatternsSrc = [];
    /**
     * 别名核心键 -> 规范 coreTitle 集合（缺口 C）。
     * 例如 "人民网评：xxx" 与 "xxx" 归一后不同，但二者别名都含 "xxx"，
     * 通过 aliasMap 把二者桥接为同一规范键，避免"以为没收录其实已收录"。
     * 仅用于跨文档 exact 兜底匹配，不参与相似聚类。
     */
    this.aliasMap = /* @__PURE__ */ new Map();
    /** 缺口 C：别名桥接匹配总开关（对应设置 aliasMatching） */
    this.aliasMatching = true;
    /** #1 frontmatter title 识别总开关（对应设置 frontmatterTitle） */
    this.frontmatterTitle = false;
    /** 索引是否已构建完成（供外部查询，如状态栏/粘贴判定） */
    this.ready = false;
    /** 缓存来源标记：本次启动是从缓存加载 / 全量重建 / 无缓存，供状态栏面板展示 */
    this.cacheLoadedFrom = "none";
    /** 上次缓存写盘时间戳（ms），供状态栏面板展示 */
    this.cacheSavedAt = 0;
    // ===== #11 可观测性埋点 =====
    /** 上次全量重建的耗时（ms），未重建过为 0 */
    this.lastRebuildDurationMs = 0;
    /** 上次缓存加载的耗时（ms），未加载过为 0 */
    this.lastCacheLoadDurationMs = 0;
    /** 累计全量重建次数（启动期内） */
    this.rebuildCount = 0;
    /** P3-4：重建进行中守卫，避免并发/重复触发导致主线程被多次占满 */
    this.rebuildPromise = null;
    /** 累计缓存命中次数（启动期内） */
    this.cacheHitCount = 0;
    /** 累计缓存未命中（需重建）次数（启动期内） */
    this.cacheMissCount = 0;
    this.app = app;
  }
  setStatusCallback(cb) {
    this.statusCallback = cb;
  }
  /**
   * v2.0.47：手动将索引标记为"已就绪"。
   *
   * 用途：缓存反序列化（deserialize）只会填充数据结构，但历史上没有置 ready，
   * 导致 isReady() 长期返回 false，从而搜索模态/字数视图/状态栏「本文 N 处已收录」/
   * 粘贴提示全部短路为"未就绪"。此方法由 cache-manager.load() 在反序列化
   * 成功后调用，统一把 ready 标志归位，并通知已注册的视图刷新回调。
   */
  markReady() {
    const wasReady = this.ready;
    this.ready = true;
    this.indexVersion++;
    if (!wasReady) {
      for (const cb of this.readyListeners) {
        try {
          cb();
        } catch (e) {
          console.warn("ready listener error:", e);
        }
      }
    }
  }
  /**
   * v2.0.47：注册 ready 边沿回调（false→true 时触发一次）。
   * 多次注册会按序调用，全部先注册再一次性触发。
   */
  onReadyChange(cb) {
    this.readyListeners.push(cb);
    if (this.ready) {
      try {
        cb();
      } catch (e) {
        console.warn("ready listener error:", e);
      }
    }
  }
  updateSettings(settings) {
    const needsRebuild = this.similarityThreshold !== settings.similarityThreshold || this.enableSimilarity !== settings.enableSimilarityDetection || this.enableAutoClean !== settings.enableAutoClean || this.cleanSeparators !== settings.cleanSeparators || this.maxClusteringItems !== settings.maxClusteringItems || this.minTitleLength !== (settings.minTitleLength ?? 5) || this.maxHeadingLevel !== (settings.maxHeadingLevel ?? 6) || this.ignoreTitlePatternsSrc.join("\n") !== (settings.ignoreTitlePatterns ?? []).join("\n") || this.aliasMatching !== (settings.aliasMatching ?? true) || this.frontmatterTitle !== (settings.frontmatterTitle ?? false);
    this.similarityThreshold = settings.similarityThreshold;
    this.enableSimilarity = settings.enableSimilarityDetection;
    if (!this.enableSimilarity) {
      this.similarTitlesCache.clear();
      this.titleToSimilarGroupIndex.clear();
    }
    this.enableAutoClean = settings.enableAutoClean;
    this.cleanSeparators = settings.cleanSeparators;
    this.maxClusteringItems = settings.maxClusteringItems;
    this.minTitleLength = settings.minTitleLength ?? 5;
    this.maxHeadingLevel = settings.maxHeadingLevel ?? 6;
    this.excludeSameFile = settings.excludeSameFile ?? false;
    this.detectSameFileDuplicates = settings.detectSameFileDuplicates ?? true;
    this.aliasMatching = settings.aliasMatching ?? true;
    this.frontmatterTitle = settings.frontmatterTitle ?? false;
    this.excludePatterns = settings.excludePatterns.map((p) => {
      if (p.startsWith("/") && p.endsWith("/") && p.length > 2) {
        try {
          return new RegExp(p.slice(1, -1));
        } catch {
          return null;
        }
      }
      const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("^" + escaped.replace(/\\\*/g, ".*") + "$", "i");
    }).filter((r) => r !== null);
    this.excludeRegexPatterns = (settings.excludeRegexPatterns ?? []).map((p) => {
      try {
        return new RegExp(p, "i");
      } catch {
        return null;
      }
    }).filter((r) => r !== null);
    this.ignoreFolderPatterns = this.compileGlobPatterns(settings.ignoreFolderPatterns ?? []);
    this.ignoreFilePatterns = this.compileGlobPatterns(settings.ignoreFilePatterns ?? []);
    this.ignoreTitlePatternsSrc = settings.ignoreTitlePatterns ?? [];
    this.ignoreTitleRegex = this.ignoreTitlePatternsSrc.map((p) => {
      const trimmed = p.trim();
      if (!trimmed)
        return null;
      try {
        return new RegExp(trimmed, "i");
      } catch {
        return null;
      }
    }).filter((r) => r !== null);
  }
  /** 将通配符模式编译为正则 */
  compileGlobPatterns(patterns) {
    return patterns.map((p) => {
      const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(escaped.replace(/\\\*/g, ".*"), "i");
    });
  }
  /** 检查文件路径是否应被忽略（按文件夹/文件名模式） */
  isFileIgnored(filePath) {
    if (this.ignoreFolderPatterns.some((re) => re.test(filePath)))
      return true;
    if (this.ignoreFilePatterns.some((re) => re.test(filePath)))
      return true;
    return false;
  }
  isExcluded(heading) {
    return this.excludePatterns.some((re) => re.test(heading));
  }
  /** 检查标题是否匹配正则排除规则 */
  isExcludedByRegex(heading) {
    return this.excludeRegexPatterns.some((re) => re.test(heading));
  }
  /** 检查标题长度是否不足 */
  isTooShort(heading) {
    if (this.minTitleLength <= 0)
      return false;
    const stripped = heading.trim();
    if (!stripped)
      return true;
    return [...stripped].length < this.minTitleLength;
  }
  /**
   * Full rebuild of the heading index from all markdown files.
   */
  async buildFull() {
    if (this.rebuildPromise)
      return this.rebuildPromise;
    this.rebuildPromise = this.doBuildFull();
    try {
      return await this.rebuildPromise;
    } finally {
      this.rebuildPromise = null;
    }
  }
  async doBuildFull() {
    const start = performance.now();
    this.indexVersion++;
    this.statusCallback?.("Indexing headings...", 0);
    this.exactMap.clear();
    this.coreToInfos.clear();
    this.aliasMap.clear();
    this.similarGroups = [];
    this.titleToSimilarGroupIndex.clear();
    this.allHeadings = [];
    this.fileHeadings.clear();
    this.excludeSet.clear();
    const files = this.app.vault.getMarkdownFiles();
    const totalFiles = files.length;
    let processed = 0;
    const batchSize = 50;
    for (let i = 0; i < files.length; i += batchSize) {
      const batch = files.slice(i, i + batchSize);
      for (const file of batch) {
        await this.indexFile(file);
        processed++;
      }
      const progress = Math.min(100, Math.round(processed / totalFiles * 50));
      this.statusCallback?.(`Indexing headings ${processed}/${totalFiles}...`, progress);
      await this.yieldToUI();
    }
    this.statusCallback?.("Building exact match index...", 50);
    await this.yieldToUI();
    if (this.enableSimilarity) {
      this.statusCallback?.("Clustering similar headings...", 55);
      await this.buildSimilarGroups();
    }
    this.statusCallback?.("Indexing complete!", 100);
    this.dirtyFlag = false;
    this.ready = true;
    this.lastRebuildDurationMs = Math.round(performance.now() - start);
    this.rebuildCount++;
    this.cacheLoadedFrom = "rebuild";
  }
  /**
   * P3-4：后台空闲重建——在浏览器空闲时段分块执行，最大化降低对 UI 的抢占。
   * 内部仍走 buildFull 的并发守卫，重复调用会被合并。适合设置变更后非紧急的重建。
   */
  rebuildInBackground() {
    const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200));
    idle(() => {
      this.buildFull().catch((e) => console.warn("background rebuild error:", e));
    });
  }
  /** 将单个标题增量加入 exactMap / coreToInfos / aliasMap */
  addHeadingToMaps(info) {
    const key = info.coreTitle;
    let arr = this.exactMap.get(key);
    if (!arr) {
      arr = [];
      this.exactMap.set(key, arr);
    }
    arr.push(info);
    let c = this.coreToInfos.get(key);
    if (!c) {
      c = [];
      this.coreToInfos.set(key, c);
    }
    c.push(info);
    this.registerAliases(info);
  }
  /** 将单个标题的别名键登记到 aliasMap（缺口 C：桥接"人民网评：xxx" 与 "xxx"） */
  registerAliases(info) {
    const aliases = computeAliasKeys(
      info.original,
      info.normalized,
      this.enableAutoClean,
      this.cleanSeparators
    );
    for (const a of aliases) {
      if (a === info.coreTitle)
        continue;
      let set = this.aliasMap.get(a);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        this.aliasMap.set(a, set);
      }
      set.add(info.coreTitle);
    }
  }
  /** 将单个标题从 exactMap / coreToInfos / aliasMap 中移除 */
  removeHeadingFromMaps(info) {
    const key = info.coreTitle;
    const arr = this.exactMap.get(key);
    if (arr) {
      const idx = arr.indexOf(info);
      if (idx >= 0)
        arr.splice(idx, 1);
      if (arr.length === 0)
        this.exactMap.delete(key);
    }
    const c = this.coreToInfos.get(key);
    if (c) {
      const idx = c.indexOf(info);
      if (idx >= 0)
        c.splice(idx, 1);
      if (c.length === 0)
        this.coreToInfos.delete(key);
    }
    this.unregisterAliases(info);
  }
  /** 从 aliasMap 移除单个标题登记的别名（引用计数式：仅当无其他标题使用才删键） */
  unregisterAliases(info) {
    const aliases = computeAliasKeys(
      info.original,
      info.normalized,
      this.enableAutoClean,
      this.cleanSeparators
    );
    for (const a of aliases) {
      if (a === info.coreTitle)
        continue;
      const set = this.aliasMap.get(a);
      if (!set)
        continue;
      set.delete(info.coreTitle);
      if (set.size === 0)
        this.aliasMap.delete(a);
    }
  }
  /**
   * Index a single file's headings.
   */
  async indexFile(file) {
    if (this.isFileIgnored(file.path))
      return;
    const cache = this.app.metadataCache.getFileCache(file);
    const fmTitle = cache?.frontmatter && typeof cache.frontmatter.title === "string" ? cache.frontmatter.title.trim() : "";
    if (!cache?.headings?.length && !fmTitle)
      return;
    const headings = cache?.headings ?? [];
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      const original = h.heading;
      if (this.isExcluded(original)) {
        this.excludeSet.add(`${file.path}::${original}`);
        continue;
      }
      if (this.isExcludedByRegex(original)) {
        this.excludeSet.add(`${file.path}::${original}`);
        continue;
      }
      if (this.isTooShort(original)) {
        continue;
      }
      if (this.ignoreTitleRegex.some((re) => re.test(original))) {
        continue;
      }
      if (h.level > this.maxHeadingLevel) {
        continue;
      }
      const normalized = normalize(original);
      let coreTitle;
      if (this.enableAutoClean) {
        coreTitle = cleanTitle(normalized, this.cleanSeparators);
      } else {
        coreTitle = normalized;
      }
      const contentRange = this.calculateContentRange(headings, i);
      const info = {
        original,
        normalized,
        coreTitle,
        level: h.level,
        filePath: file.path,
        position: {
          startLine: h.position.start.line,
          startCol: h.position.start.col,
          endLine: h.position.end.line,
          endCol: h.position.end.col
        },
        contentRange
      };
      this.allHeadings.push(info);
      this.addHeadingToMaps(info);
      let fh = this.fileHeadings.get(file.path);
      if (!fh) {
        fh = [];
        this.fileHeadings.set(file.path, fh);
      }
      fh.push(info);
    }
    if (fmTitle && this.frontmatterTitle && !this.isTooShort(fmTitle) && !this.ignoreTitleRegex.some((re) => re.test(fmTitle)) && !this.isFileIgnored(file.path)) {
      const normalized = normalize(fmTitle);
      const coreTitle = this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
      const info = {
        original: fmTitle,
        normalized,
        coreTitle,
        level: 1,
        filePath: file.path,
        position: { startLine: 0, startCol: 0, endLine: 0, endCol: 0 },
        from: "frontmatter"
      };
      this.allHeadings.push(info);
      this.addHeadingToMaps(info);
      let fh = this.fileHeadings.get(file.path);
      if (!fh) {
        fh = [];
        this.fileHeadings.set(file.path, fh);
      }
      fh.push(info);
    }
  }
  /**
   * Calculate the content range (start/end lines) for a heading.
   */
  calculateContentRange(headings, currentIndex) {
    const currentHeading = headings[currentIndex];
    const currentLevel = currentHeading.level;
    const currentStartLine = currentHeading.position.start.line;
    for (let j = currentIndex + 1; j < headings.length; j++) {
      const next = headings[j];
      if (next.level <= currentLevel) {
        return {
          startLine: currentStartLine + 1,
          endLine: next.position.start.line - 1
        };
      }
    }
    return {
      startLine: currentStartLine + 1,
      endLine: -1
    };
  }
  /**
   * Build similar groups using bucketed Dice coefficient clustering.
   */
  async buildSimilarGroups() {
    this.indexVersion++;
    this.similarGroups = [];
    this.titleToSimilarGroupIndex.clear();
    const uniqueCoreTitles = /* @__PURE__ */ new Map();
    for (const [key, infos] of this.coreToInfos) {
      if (infos.length > 0) {
        uniqueCoreTitles.set(key, infos);
      }
    }
    const titles = Array.from(uniqueCoreTitles.keys());
    if (titles.length === 0)
      return;
    if (titles.length > this.maxClusteringItems) {
      console.warn(`Heading Duplicate Detector: Too many unique titles (${titles.length}), skipping similarity clustering`);
      return;
    }
    const buckets = /* @__PURE__ */ new Map();
    for (const title of titles) {
      const len = title.length;
      let bucketKey;
      if (len <= 5)
        bucketKey = "1-5";
      else if (len <= 10)
        bucketKey = "6-10";
      else if (len <= 20)
        bucketKey = "11-20";
      else if (len <= 40)
        bucketKey = "21-40";
      else if (len <= 80)
        bucketKey = "41-80";
      else
        bucketKey = "81+";
      if (!buckets.has(bucketKey))
        buckets.set(bucketKey, []);
      buckets.get(bucketKey).push(title);
    }
    const finalBuckets = [];
    for (const bucket of buckets.values()) {
      if (bucket.length <= 200) {
        finalBuckets.push(bucket);
      } else {
        const subBuckets = /* @__PURE__ */ new Map();
        for (const title of bucket) {
          const firstChar = title.charAt(0);
          if (!subBuckets.has(firstChar))
            subBuckets.set(firstChar, []);
          subBuckets.get(firstChar).push(title);
        }
        for (const sub of subBuckets.values()) {
          if (sub.length > 0)
            finalBuckets.push(sub);
        }
      }
    }
    const parent = /* @__PURE__ */ new Map();
    const find = (x) => {
      if (!parent.has(x))
        parent.set(x, x);
      if (parent.get(x) !== x)
        parent.set(x, find(parent.get(x)));
      return parent.get(x);
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb)
        parent.set(ra, rb);
    };
    let comparisons = 0;
    let batchComparisons = 0;
    const YIELD_INTERVAL = 5e3;
    const totalBuckets = finalBuckets.length || 1;
    for (let bi = 0; bi < finalBuckets.length; bi++) {
      const bucket = finalBuckets[bi];
      const n = bucket.length;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = bucket[i];
          const b = bucket[j];
          const coeff = diceCoefficient(a, b);
          if (coeff >= this.similarityThreshold) {
            union(a, b);
          }
          comparisons++;
          batchComparisons++;
        }
        if (batchComparisons >= YIELD_INTERVAL) {
          batchComparisons = 0;
          await this.yieldToUI();
        }
      }
      const progress = 55 + Math.round((bi + 1) / totalBuckets * 40);
      this.statusCallback?.(`Clustering similar headings...`, progress);
      await this.yieldToUI();
    }
    const groupMap = /* @__PURE__ */ new Map();
    for (const title of titles) {
      const root = find(title);
      if (!groupMap.has(root))
        groupMap.set(root, /* @__PURE__ */ new Set());
      groupMap.get(root).add(title);
    }
    this.similarGroups = Array.from(groupMap.values()).filter((group) => group.size > 1);
    this.titleToSimilarGroupIndex.clear();
    for (let gi = 0; gi < this.similarGroups.length; gi++) {
      for (const title of this.similarGroups[gi]) {
        this.titleToSimilarGroupIndex.set(title, gi);
      }
    }
    this.similarTitlesCache = /* @__PURE__ */ new Set();
    for (const group of this.similarGroups) {
      for (const title of group)
        this.similarTitlesCache.add(title);
    }
    this.statusCallback?.(`Found ${this.similarGroups.length} similar groups`, 95);
  }
  // ===== Query Methods =====
  getExactDuplicates(coreTitle) {
    return this.exactMap.get(coreTitle) ?? [];
  }
  /**
   * v2.0.51：本文件内重复检测。返回与给定标题 coreTitle 相同、且同属 filePath 的
   * 其它标题位置（排除调用者传入的自身行号），用于"复制同一文档内多个相同标题"时
   * 仍能标记为重复。与 excludeSameFile（跨文档是否排除自身）解耦：无论跨文档如何配置，
   * 本文件内重复都可单独开关（见 detectSameFileDuplicates）。
   *
   * @param filePath 当前文件
   * @param coreTitle 归一后的 coreTitle
   * @param excludeLine 自身行号（0-based），用于排除自己
   */
  sameFileDuplicates(filePath, coreTitle, excludeLine) {
    return (this.exactMap.get(coreTitle) ?? []).filter(
      (i) => i.filePath === filePath && i.position.startLine !== excludeLine
    );
  }
  /** v2.0.51：读取"同文档重复检测"开关状态（供字数视图判定用） */
  detectSameFileDuplicatesEnabled() {
    return this.detectSameFileDuplicates;
  }
  /**
   * 公开查询：给定一个"原始标题"，返回它在库内的完整命中情况。
   * 统一走归一化 → autoClean → 精确/别名兜底链路，供搜索模态等外部入口复用，
   * 避免调用方自行猜测 coreTitle 的归一规则。
   *
   * @param original 用户输入的原始标题（未归一化）
   * @param excludePath 可选，排除该路径下的命中（如查"当前文件之外"的重复）
   * @returns kind: "exact" | "similar" | "alias" | null；hits 为命中的 HeadingInfo（已排除 excludePath）
   */
  searchTitle(original, excludePath) {
    const normalized = normalize(original);
    const coreTitle = this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
    const filter = (arr) => excludePath ? arr.filter((i) => i.filePath !== excludePath) : arr;
    const exact = filter(this.getExactDuplicates(coreTitle));
    if (exact.length > 0) {
      return { kind: "exact", hits: exact };
    }
    if (this.aliasMatching) {
      const canonicalKeys = /* @__PURE__ */ new Set();
      const direct = this.aliasMap.get(coreTitle);
      if (direct)
        for (const k of direct)
          canonicalKeys.add(k);
      const aliases = computeAliasKeys(original, normalized, this.enableAutoClean, this.cleanSeparators);
      for (const a of aliases) {
        const set = this.aliasMap.get(a);
        if (set)
          for (const k of set)
            canonicalKeys.add(k);
      }
      for (const k of canonicalKeys) {
        if (k === coreTitle)
          continue;
        const r = filter(this.exactMap.get(k) ?? []);
        if (r.length > 0)
          return { kind: "alias", hits: r };
      }
    }
    if (this.enableSimilarity) {
      const similar = filter(this.getSimilarGroup(coreTitle));
      if (similar.length > 0) {
        return { kind: "similar", hits: similar };
      }
    }
    return { kind: null, hits: [] };
  }
  getSimilarGroup(coreTitle) {
    if (!this.enableSimilarity)
      return [];
    const idx = this.titleToSimilarGroupIndex.get(coreTitle);
    if (idx === void 0)
      return [];
    const group = this.similarGroups[idx];
    const result = [];
    for (const title of group) {
      const infos = this.coreToInfos.get(title);
      if (infos)
        result.push(...infos);
    }
    return result;
  }
  /** 返回与指定标题相似的其他标题（用于合并导出；merge-exporter 依赖此方法） */
  getSimilarTitles(coreTitle) {
    if (!this.enableSimilarity)
      return [];
    const idx = this.titleToSimilarGroupIndex.get(coreTitle);
    if (idx === void 0)
      return [];
    const res = [];
    for (const t of this.similarGroups[idx]) {
      if (t !== coreTitle)
        res.push(t);
    }
    return res;
  }
  /**
   * Get all headings related to the given heading.
   * Priority: exact duplicates > similar group > empty.
   * Deduplicates by (filePath, startLine) to avoid returning the same heading twice
   * when it appears in both exactMap and similarGroup.
   */
  getAllRelated(coreTitle) {
    const seen = /* @__PURE__ */ new Set();
    const result = [];
    const addUnique = (infos) => {
      for (const info of infos) {
        const key = `${info.filePath}::${info.position.startLine}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push(info);
        }
      }
    };
    const exact = this.getExactDuplicates(coreTitle);
    addUnique(exact);
    if (exact.length <= 1 && this.enableSimilarity) {
      const similar = this.getSimilarGroup(coreTitle);
      addUnique(similar);
    }
    return result;
  }
  isExactDuplicate(coreTitle) {
    const infos = this.exactMap.get(coreTitle);
    return infos !== void 0 && infos.length > 1;
  }
  isSimilarDuplicate(coreTitle) {
    if (!this.enableSimilarity)
      return false;
    if (this.isExactDuplicate(coreTitle))
      return false;
    return this.similarTitlesCache.has(coreTitle);
  }
  getDuplicateStatus(coreTitle) {
    if (this.isExactDuplicate(coreTitle))
      return "exact";
    if (this.isSimilarDuplicate(coreTitle))
      return "similar";
    return "none";
  }
  /**
   * 判断某个标题是否在「其它文件」中存在重复/相似（跨文档）。
   * 与高亮器 cross 判定一致：要求存在不同于 currentPath 的文件出现该标题。
   * @returns "exact" | "similar" 表示跨库重复类型，否则 null
   */
  getCrossDuplicate(currentPath, coreTitle) {
    const exact = this.getExactDuplicates(coreTitle);
    if (exact.length > 0) {
      const otherFiles = new Set(
        exact.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
      );
      if (otherFiles.size >= 1)
        return "exact";
    }
    if (this.enableSimilarity) {
      const similar = this.getSimilarGroup(coreTitle);
      if (similar.length > 0) {
        const otherFiles = new Set(
          similar.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
        );
        if (otherFiles.size >= 1)
          return "similar";
      }
    }
    return this.resolveCrossViaAlias(currentPath, coreTitle);
  }
  /**
   * 缺口 C：通过别名桥接查找跨文档精确重复。
   * 当标题的主 coreTitle 在库里没有直接跨文件命中时，用其别名键去 aliasMap
   * 找"规范键"，再检查该规范键是否有其它文件的精确重复。
   * 仅用于 exact 兜底，不引入相似匹配，避免误报扩散。
   */
  /** 计算某标题文本对应的 coreTitle（与索引时一致），供外部构造 HeadingInfo 用 */
  computeCoreTitle(text) {
    const normalized = normalize(text);
    return this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
  }
  resolveCrossViaAlias(currentPath, coreTitle) {
    if (!this.aliasMatching)
      return null;
    const aliasHits = this.aliasMap.get(coreTitle);
    const canonicalKeys = /* @__PURE__ */ new Set();
    if (aliasHits)
      for (const k of aliasHits)
        canonicalKeys.add(k);
    const aliases = computeAliasKeys(coreTitle, coreTitle, this.enableAutoClean, this.cleanSeparators);
    for (const a of aliases) {
      const set = this.aliasMap.get(a);
      if (set)
        for (const k of set)
          canonicalKeys.add(k);
    }
    for (const k of canonicalKeys) {
      if (k === coreTitle)
        continue;
      const infos = this.exactMap.get(k);
      if (infos && infos.length > 1) {
        const otherFiles = new Set(
          infos.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
        );
        if (otherFiles.size >= 1)
          return "exact";
      }
    }
    return null;
  }
  /**
   * 缺口 E 辅助：给定一个"未归一化的原始标题"，返回它在库里所有跨文档重复的
   * 规范标题信息（含别名桥接）。用于粘贴/输入时的主动"已收录"提示。
   * @returns 命中的 HeadingInfo 数组（来自库里其它文件），为空表示未收录
   */
  findCollectedElsewhere(currentPath, originalTitle) {
    if (!this.aliasMatching) {
      const coreTitle2 = this.enableAutoClean ? cleanTitle(normalize(originalTitle), this.cleanSeparators) : normalize(originalTitle);
      return (this.exactMap.get(coreTitle2) ?? []).filter(
        (i) => i.filePath !== currentPath
      );
    }
    const normalized = normalize(originalTitle);
    const coreTitle = this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
    const collect = (key) => {
      const infos = this.exactMap.get(key);
      if (!infos)
        return [];
      return infos.filter((i) => i.filePath !== currentPath);
    };
    const result = collect(coreTitle);
    if (result.length > 0)
      return result;
    const canonicalKeys = /* @__PURE__ */ new Set();
    const direct = this.aliasMap.get(coreTitle);
    if (direct)
      for (const k of direct)
        canonicalKeys.add(k);
    const aliases = computeAliasKeys(originalTitle, normalized, this.enableAutoClean, this.cleanSeparators);
    for (const a of aliases) {
      const set = this.aliasMap.get(a);
      if (set)
        for (const k of set)
          canonicalKeys.add(k);
    }
    for (const k of canonicalKeys) {
      if (k === coreTitle)
        continue;
      const r = collect(k);
      if (r.length > 0)
        return r;
    }
    return [];
  }
  isHeadingExcluded(filePath, heading) {
    return this.excludeSet.has(`${filePath}::${heading}`);
  }
  getExactGroups() {
    const groups = /* @__PURE__ */ new Map();
    for (const [key, infos] of this.exactMap) {
      if (infos.length > 1) {
        groups.set(key, infos);
      }
    }
    return groups;
  }
  getSimilarGroups() {
    return this.similarGroups;
  }
  getSimilarity(a, b) {
    return diceCoefficient(a, b);
  }
  getFileHeadings(filePath) {
    return this.fileHeadings.get(filePath) ?? [];
  }
  /** 索引是否已就绪（供状态栏/粘贴判定等外部查询） */
  isReady() {
    return this.ready;
  }
  // ===== Incremental Update =====
  /**
   * Remove all entries for a file from the index.
   */
  removeFile(filePath) {
    this.indexVersion++;
    const removed = this.fileHeadings.get(filePath);
    if (removed) {
      for (const info of removed)
        this.removeHeadingFromMaps(info);
      this.fileHeadings.delete(filePath);
    }
    this.allHeadings = this.allHeadings.filter((h) => h.filePath !== filePath);
    this.dirtyFlag = true;
  }
  /**
   * Update a file in the index (remove old + re-index).
   */
  async updateFile(file) {
    this.indexVersion++;
    this.removeFile(file.path);
    await this.indexFile(file);
    this.dirtyFlag = true;
  }
  /**
   * Rebuild similar groups if dirty flag is set.
   * @returns 是否真的执行了重建（false 表示无需重建，可直接跳过缓存写入）
   */
  async rebuildIfDirty() {
    if (this.dirtyFlag && this.enableSimilarity) {
      await this.buildSimilarGroups();
      this.dirtyFlag = false;
      return true;
    }
    return false;
  }
  // ===== Serialization =====
  serialize() {
    const pool = /* @__PURE__ */ new Map();
    const toPooled = (info) => {
      let idx = pool.get(info.filePath);
      if (idx === void 0) {
        idx = pool.size;
        pool.set(info.filePath, idx);
      }
      const { filePath, ...rest } = info;
      const { position, ...rest2 } = rest;
      return {
        ...rest2,
        fp: idx,
        position: { startLine: position.startLine, endLine: position.endLine }
      };
    };
    const similarGroups = this.similarGroups.map((g) => Array.from(g));
    const coreToInfos = {};
    for (const [key, infos] of this.coreToInfos) {
      coreToInfos[key] = infos.map(toPooled);
    }
    return {
      stringPool: Array.from(pool.keys()),
      similarGroups,
      coreToInfos,
      ignoredTitles: Array.from(this.ignoredTitles),
      lastUpdate: Date.now()
    };
  }
  deserialize(data) {
    const pool = data.stringPool && data.stringPool.length > 0 ? data.stringPool : null;
    const restore = (s) => {
      const rebuilt = pool ? { ...s, filePath: pool[s.fp] ?? "" } : { ...s, filePath: s.filePath ?? "" };
      rebuilt.position = {
        startLine: s.position.startLine,
        endLine: s.position.endLine,
        startCol: 0,
        endCol: 0
      };
      return rebuilt;
    };
    const coreEntries = Object.entries(data.coreToInfos ?? {});
    this.coreToInfos = new Map(coreEntries.map(([k, v]) => [k, v.map(restore)]));
    if (data.exactMap && Object.keys(data.exactMap).length > 0) {
      this.exactMap = new Map(
        Object.entries(data.exactMap).map(([k, v]) => [k, v.map(restore)])
      );
    } else {
      this.exactMap = new Map(this.coreToInfos);
    }
    this.similarGroups = data.similarGroups.map((g) => new Set(g));
    this.similarTitlesCache = /* @__PURE__ */ new Set();
    for (const group of this.similarGroups) {
      for (const title of group)
        this.similarTitlesCache.add(title);
    }
    this.ignoredTitles = new Set(data.ignoredTitles ?? []);
    this.allHeadings = [];
    for (const infos of this.coreToInfos.values()) {
      this.allHeadings.push(...infos);
    }
    this.fileHeadings.clear();
    for (const infos of this.coreToInfos.values()) {
      for (const info of infos) {
        let fh = this.fileHeadings.get(info.filePath);
        if (!fh) {
          fh = [];
          this.fileHeadings.set(info.filePath, fh);
        }
        fh.push(info);
      }
    }
    this.markReady();
  }
  // ===== Cursor / Editor Helpers =====
  /**
   * Get the heading that contains or is at the given cursor line.
   * - If cursor is exactly on a heading line, return that heading.
   * - If cursor is in content under a heading, return the parent heading.
   * Returns the innermost heading (deepest level) that contains the line.
   */
  getHeadingAtCursor(filePath, line) {
    const fileHeadings = this.fileHeadings.get(filePath) ?? [];
    if (fileHeadings.length === 0)
      return null;
    const sorted = [...fileHeadings].sort((a, b) => a.position.startLine - b.position.startLine);
    for (const h of sorted) {
      if (h.position.startLine === line) {
        return h;
      }
    }
    let bestMatch = null;
    for (const h of sorted) {
      const startLine = h.position.startLine;
      const endLine = h.contentRange?.endLine;
      const effectiveEnd = endLine === void 0 || endLine === -1 ? Infinity : endLine;
      if (line > startLine && line <= effectiveEnd) {
        if (!bestMatch || h.position.startLine > bestMatch.position.startLine) {
          bestMatch = h;
        }
      }
    }
    return bestMatch;
  }
  // ===== Accessors =====
  getExactMap() {
    return this.exactMap;
  }
  getAllHeadings() {
    return this.allHeadings;
  }
  /** 返回索引统计信息，供状态栏缓存面板展示 */
  getStats() {
    let exactDupGroups = 0;
    let crossDocTitles = 0;
    for (const [key, infos] of this.exactMap) {
      if (infos.length > 1) {
        exactDupGroups++;
        const files = new Set(infos.map((i) => i.filePath));
        if (files.size > 1)
          crossDocTitles++;
      }
    }
    return {
      totalHeadings: this.allHeadings.length,
      exactDupGroups,
      similarGroups: this.similarGroups.length,
      crossDocTitles
    };
  }
  // ===== Utility =====
  yieldToUI() {
    return new Promise((resolve) => {
      if (typeof requestIdleCallback !== "undefined") {
        requestIdleCallback(() => resolve());
      } else {
        setTimeout(resolve, 0);
      }
    });
  }
  // ===== 忽略管理 =====
  setIgnoredTitles(titles) {
    this.ignoredTitles = new Set(titles);
  }
  /** 从 IgnoredHeading[] 同步忽略集（优先使用 coreTitle，回退到 target） */
  setIgnoredTitlesFromHeadings(headings) {
    this.ignoredTitles = new Set(headings.map((h) => h.coreTitle || h.target));
  }
  ignoreTitle(coreTitle) {
    this.ignoredTitles.add(coreTitle);
    this.indexVersion++;
  }
  unignoreTitle(coreTitle) {
    this.ignoredTitles.delete(coreTitle);
    this.indexVersion++;
  }
  isIgnored(coreTitle) {
    if (this.ignoredTitles.has(coreTitle))
      return true;
    return this.ignoreTitleRegex.some((re) => re.test(coreTitle));
  }
  getIgnoredCount() {
    return this.ignoredTitles.size;
  }
  /** 返回所有已忽略标题的 coreTitle 列表（用于浏览器视图展示与管理） */
  getIgnoredTitles() {
    return Array.from(this.ignoredTitles);
  }
  /** 当前索引版本号，供高亮器等订阅者判断索引是否已变更 */
  getIndexVersion() {
    return this.indexVersion;
  }
  clearIgnored() {
    this.ignoredTitles.clear();
  }
  getDisplayGroups(options) {
    const rawExact = this.getExactGroups();
    const rawSimilar = this.getSimilarGroups();
    let exactGroups = new Map(rawExact);
    let similarGroups = [...rawSimilar];
    if (!options?.showIgnored && this.ignoredTitles.size > 0) {
      const filtered = /* @__PURE__ */ new Map();
      for (const [title, infos] of exactGroups) {
        if (!this.ignoredTitles.has(title)) {
          filtered.set(title, infos);
        }
      }
      exactGroups = filtered;
      similarGroups = similarGroups.map((group) => {
        const filtered2 = /* @__PURE__ */ new Set();
        for (const title of group) {
          if (!this.ignoredTitles.has(title))
            filtered2.add(title);
        }
        return filtered2;
      }).filter((group) => group.size > 1);
    }
    if (this.excludeSameFile) {
      const allSameFile = (infos) => infos.length > 0 && infos.every((i) => i.filePath === infos[0].filePath);
      const filteredExact = /* @__PURE__ */ new Map();
      for (const [title, infos] of exactGroups) {
        if (!allSameFile(infos))
          filteredExact.set(title, infos);
      }
      exactGroups = filteredExact;
      similarGroups = similarGroups.filter((group) => {
        const all = [];
        for (const title of group) {
          all.push(...this.getExactDuplicates(title));
        }
        return !allSameFile(all);
      });
    }
    if (options?.filter) {
      const q = options.filter.toLowerCase();
      const filtered = /* @__PURE__ */ new Map();
      for (const [title, infos] of exactGroups) {
        if (title.toLowerCase().includes(q)) {
          filtered.set(title, infos);
        }
      }
      exactGroups = filtered;
      similarGroups = similarGroups.filter((group) => {
        for (const title of group) {
          if (title.toLowerCase().includes(q))
            return true;
        }
        return false;
      });
    }
    const filteredExactCount = exactGroups.size;
    const filteredSimilarCount = similarGroups.length;
    if (options?.sortBy === "count") {
      const sortedExact = new Map([...exactGroups.entries()].sort((a, b) => b[1].length - a[1].length));
      exactGroups = sortedExact;
      similarGroups.sort((a, b) => b.size - a.size);
    }
    if (options?.maxGroups && options.maxGroups > 0) {
      const limited = /* @__PURE__ */ new Map();
      let i = 0;
      for (const [title, infos] of exactGroups) {
        if (i++ >= options.maxGroups)
          break;
        limited.set(title, infos);
      }
      exactGroups = limited;
      similarGroups = similarGroups.slice(0, options.maxGroups);
    }
    return { exactGroups, similarGroups, filteredExactCount, filteredSimilarCount };
  }
};

// 大纲重复检测/src/search-modal.ts
var import_obsidian2 = require("obsidian");
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function highlight(text, query) {
  const q = query.trim();
  if (!q)
    return text;
  try {
    const re = new RegExp("(" + escapeRegExp(q) + ")", "gi");
    return text.replace(re, "<mark>$1</mark>");
  } catch {
    return text;
  }
}
var HeadingSearchModal = class extends import_obsidian2.Modal {
  constructor(app, index, onIgnore) {
    super(app);
    this.debounceTimer = null;
    this.index = index;
    this.onIgnore = onIgnore;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("heading-search-modal");
    contentEl.createEl("h3", { text: "\u641C\u7D22\u5927\u7EB2\u662F\u5426\u91CD\u590D", cls: "heading-search-title" });
    contentEl.createEl("p", {
      text: "\u7C98\u8D34\u6216\u8F93\u5165\u4E00\u4E2A\u5927\u7EB2\u6807\u9898\uFF0C\u5B9E\u65F6\u67E5\u8BE2\u5E93\u5185\u662F\u5426\u5DF2\u6536\u5F55 / \u91CD\u590D / \u76F8\u4F3C\u3002",
      cls: "heading-search-hint"
    });
    this.inputEl = contentEl.createEl("textarea", {
      cls: "heading-search-input",
      placeholder: "\u5728\u6B64\u7C98\u8D34\u6216\u8F93\u5165\u5927\u7EB2\u6807\u9898\uFF0C\u4F8B\u5982\uFF1A\u4EBA\u6C11\u7F51\u8BC4\uFF1Axxx"
    });
    this.resultEl = contentEl.createEl("div", { cls: "heading-search-result" });
    this.inputEl.addEventListener("input", () => this.scheduleSearch());
    this.inputEl.addEventListener("paste", () => {
      setTimeout(() => this.scheduleSearch(), 0);
    });
    this.inputEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        this.jumpToFirstHit();
      }
    });
    setTimeout(() => this.inputEl.focus(), 30);
    this.renderEmpty();
  }
  onClose() {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.contentEl.empty();
  }
  scheduleSearch() {
    if (this.debounceTimer !== null)
      window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => this.runSearch(), 150);
  }
  renderEmpty() {
    this.resultEl.empty();
    this.resultEl.createEl("p", {
      text: "\u8F93\u5165\u540E\u81EA\u52A8\u663E\u793A\u7ED3\u679C\u3002",
      cls: "heading-search-muted"
    });
  }
  runSearch() {
    const raw = this.inputEl.value.trim();
    this.resultEl.empty();
    if (!raw) {
      this.renderEmpty();
      return;
    }
    if (!this.index.isReady()) {
      this.resultEl.createEl("p", {
        text: "\u7D22\u5F15\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u5019\u2026",
        cls: "heading-search-muted"
      });
      return;
    }
    const titles = raw.split(/\r?\n/).map((t) => t.trim()).filter((t) => t.length > 0);
    if (titles.length === 0) {
      this.renderEmpty();
      return;
    }
    if (titles.length === 1) {
      this.renderSingle(titles[0]);
    } else {
      this.renderMulti(titles);
    }
  }
  renderSingle(title) {
    const { kind, hits } = this.index.searchTitle(title);
    if (kind && hits.length > 0) {
      const label = kind === "exact" ? "\u5B8C\u5168\u91CD\u590D" : kind === "similar" ? "\u76F8\u4F3C" : "\u5339\u914D(\u522B\u540D\u6865\u63A5)";
      this.resultEl.createEl("div", {
        text: `\u2705 \u5E93\u5185\u5DF2\u6536\u5F55\uFF1A${label}\uFF08\u5171 ${hits.length} \u5904\uFF09`,
        cls: "heading-search-found"
      });
      this.appendCopyAllButton(hits);
      this.renderHitList(hits);
      return;
    }
    this.resultEl.createEl("div", {
      text: `\u{1F7E2} \u5E93\u5185\u65E0\u91CD\u590D\uFF1A\u672A\u53D1\u73B0\u4E0E\u300C${title}\u300D\u76F8\u540C/\u76F8\u4F3C\u7684\u6807\u9898\u3002`,
      cls: "heading-search-clean"
    });
    this.resultEl.createEl("p", {
      text: "\u63D0\u793A\uFF1A\u82E5\u4F60\u8BA4\u4E3A\u5E94\u8BE5\u547D\u4E2D\uFF0C\u53EF\u80FD\u88AB\u300C\u5FFD\u7565\u6807\u9898\uFF08\u6B63\u5219\uFF09\u300D\u6216\u300C\u5FFD\u7565\u77ED\u6807\u9898\u300D\u6392\u9664\uFF0C\u6216\u88AB\u5F52\u4E00\u5316\u5DEE\u5F02\u5F71\u54CD\uFF08\u53EF\u5F00\u542F\u8BBE\u7F6E\u4E2D\u7684\u300C\u522B\u540D\u6865\u63A5\u5339\u914D\u300D\uFF09\u3002",
      cls: "heading-search-muted"
    });
  }
  renderMulti(titles) {
    const summary = this.resultEl.createEl("div", { cls: "heading-search-found" });
    let foundCount = 0;
    const detail = [];
    for (const t of titles) {
      const { kind, hits } = this.index.searchTitle(t);
      if (kind && hits.length > 0) {
        foundCount++;
        detail.push({ title: t, kind, hits });
      } else {
        detail.push({ title: t, kind: "", hits: [] });
      }
    }
    summary.setText(
      `\u5171 ${titles.length} \u4E2A\u6807\u9898\uFF0C\u5176\u4E2D ${foundCount} \u4E2A\u5728\u5E93\u5185\u5DF2\u6536\u5F55\u3002\u9010\u6761\u660E\u7EC6\u5982\u4E0B\uFF1A`
    );
    for (const d of detail) {
      const block = this.resultEl.createEl("div", { cls: "heading-search-multi-item" });
      if (d.hits.length > 0) {
        const label = d.kind === "exact" ? "\u5B8C\u5168\u91CD\u590D" : d.kind === "similar" ? "\u76F8\u4F3C" : "\u5339\u914D(\u522B\u540D\u6865\u63A5)";
        block.createEl("div", {
          text: `\u2705\u300A${d.title}\u300B\u2014 ${label}\uFF0C${d.hits.length} \u5904`,
          cls: "heading-search-found-sub"
        });
        this.renderHitList(d.hits, block);
      } else {
        block.createEl("div", {
          text: `\u{1F7E2}\u300A${d.title}\u300B\u2014 \u5E93\u5185\u65E0\u91CD\u590D`,
          cls: "heading-search-clean-sub"
        });
      }
    }
  }
  renderHitList(hits, container = this.resultEl) {
    const list = container.createEl("ul", { cls: "heading-search-hit-list" });
    const byFile = /* @__PURE__ */ new Map();
    for (const h of hits) {
      const arr = byFile.get(h.filePath) ?? [];
      arr.push(h);
      byFile.set(h.filePath, arr);
    }
    const query = this.inputEl?.value.trim().split(/\r?\n/)[0]?.trim() ?? "";
    for (const [filePath, infos] of byFile) {
      const li = list.createEl("li", { cls: "heading-search-hit-item" });
      const name = filePath.split("/").pop() ?? filePath;
      const lines = infos.map((i) => i.position.startLine + 1).join("\u3001");
      const link = li.createEl("a", {
        cls: "heading-search-hit-link",
        href: "#"
      });
      link.innerHTML = `${highlight(name, query)}  (\u7B2C ${lines} \u884C)`;
      link.addEventListener("click", (ev) => {
        ev.preventDefault();
        this.jumpTo(filePath, infos[0].position.startLine);
      });
      if (infos.some((i) => i.from === "frontmatter")) {
        li.createSpan({ text: "\u{1F4C4} frontmatter", cls: "heading-search-badge" });
      }
      const actions = li.createSpan({ cls: "heading-search-actions" });
      const copyBtn = actions.createEl("button", { text: "\u590D\u5236\u8DEF\u5F84", cls: "heading-search-btn" });
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(
            infos.map((i) => `${filePath}#\u7B2C${i.position.startLine + 1}\u884C`).join("\n")
          );
          new import_obsidian2.Notice("\u5DF2\u590D\u5236\u8DEF\u5F84\u5230\u526A\u8D34\u677F\u3002", 2500);
        } catch {
          new import_obsidian2.Notice("\u590D\u5236\u5931\u8D25\u3002", 2500);
        }
      });
      if (this.onIgnore) {
        const ignoreBtn = actions.createEl("button", {
          text: "\u5FFD\u7565",
          cls: "heading-search-btn heading-search-btn-warn"
        });
        ignoreBtn.addEventListener("click", async () => {
          const target = infos[0];
          const info = { ...target };
          await this.onIgnore(info);
          new import_obsidian2.Notice(`\u5DF2\u5FFD\u7565\u300A${this.index.searchTitle(target.coreTitle).kind ? target.original : target.original}\u300B\u3002`, 2500);
          this.scheduleSearch();
        });
      }
    }
  }
  /** #4 搜索增强：复制全部命中路径（单标题命中时显示） */
  appendCopyAllButton(hits) {
    const btn = this.resultEl.createEl("button", {
      text: "\u590D\u5236\u5168\u90E8\u8DEF\u5F84",
      cls: "heading-search-btn heading-search-copy-all"
    });
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          hits.map((h) => `${h.filePath}#\u7B2C${h.position.startLine + 1}\u884C`).join("\n")
        );
        new import_obsidian2.Notice("\u5DF2\u590D\u5236\u5168\u90E8\u8DEF\u5F84\u5230\u526A\u8D34\u677F\u3002", 2500);
      } catch {
        new import_obsidian2.Notice("\u590D\u5236\u5931\u8D25\u3002", 2500);
      }
    });
  }
  /** #4 搜索增强：回车跳转到首个命中（多行时取第一个标题的首个命中） */
  jumpToFirstHit() {
    const raw = this.inputEl.value.trim();
    if (!raw)
      return;
    const titles = raw.split(/\r?\n/).map((t) => t.trim()).filter((t) => t.length > 0);
    for (const t of titles) {
      const { hits } = this.index.searchTitle(t);
      if (hits.length > 0) {
        this.jumpTo(hits[0].filePath, hits[0].position.startLine);
        return;
      }
    }
    new import_obsidian2.Notice("\u6CA1\u6709\u53EF\u8DF3\u8F6C\u7684\u547D\u4E2D\u3002", 2e3);
  }
  jumpTo(filePath, line) {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof import_obsidian2.TFile)) {
      new import_obsidian2.Notice(`\u627E\u4E0D\u5230\u6587\u4EF6: ${filePath}`);
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    leaf.openFile(file).then(() => {
      const view = leaf.view;
      const anyView = view;
      if (anyView.editor) {
        anyView.editor.setCursor({ line, ch: 0 });
        anyView.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
      }
      this.close();
    });
  }
};

// 大纲重复检测/src/word-count-view.ts
var import_obsidian3 = require("obsidian");
var WORD_COUNT_VIEW_TYPE = "heading-word-count";
var WordCountView = class extends import_obsidian3.ItemView {
  constructor(leaf, plugin, headingIndex) {
    super(leaf);
    this.wordCountMode = "chinese";
    /** 折叠状态：记录被收起的标题 startLine（同文档内唯一），refresh() 重建时不丢失 */
    this.collapsed = /* @__PURE__ */ new Set();
    this.debounceTimer = null;
    /** 当前活跃的文件路径（用于过滤无关 modify 事件） */
    this.activeFilePath = "";
    /** 搜索关键词（空=不过滤） */
    this.searchQuery = "";
    /** 文档内容搜索结果行号列表（用于"搜索文档内容"模式） */
    this.contentSearchHits = [];
    /** 内容命中是否展开全部（超过阈值时默认折叠，避免长文档渲染卡顿） */
    this.contentHitsExpanded = false;
    /** 内容命中默认显示条数上限 */
    this.CONTENT_HITS_LIMIT = 50;
    /** 列表容器（仅搜索/折叠时重建，工具栏常驻，避免搜索框被销毁导致输入中断） */
    this.listContainer = null;
    /** 当前文档的标题树（供 applyFilter 复用，避免搜索时重新读文件） */
    this.currentItems = [];
    this.currentLines = [];
    /** 当前活跃文件路径（用于判断是否需要重建工具栏） */
    this.currentFilePath = "";
    /** v2.0.51：渲染令牌，丢弃过期的异步渲染，防止编辑高频触发时旧渲染覆盖新内容（闪烁根因） */
    this.renderToken = 0;
    /** 上次用于构建工具栏的文件路径，仅在切换文件时才重建工具栏（编辑时不整块重绘） */
    this.toolbarFilePath = "";
    this.plugin = plugin;
    this.headingIndex = headingIndex;
  }
  getViewType() {
    return WORD_COUNT_VIEW_TYPE;
  }
  getDisplayText() {
    return "\u5927\u7EB2\u5B57\u6570";
  }
  getIcon() {
    return "hash";
  }
  updateMode(mode) {
    this.wordCountMode = mode;
    this.refresh();
  }
  async onOpen() {
    const debouncedRefresh = () => {
      if (this.debounceTimer)
        clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.refresh(), 250);
    };
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.activeFilePath = this.app.workspace.getActiveFile()?.path ?? "";
        this.toolbarFilePath = "";
        this.searchQuery = "";
        this.contentHitsExpanded = false;
        debouncedRefresh();
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof import_obsidian3.TFile && file.path === this.activeFilePath) {
          debouncedRefresh();
        }
      })
    );
    this.activeFilePath = this.app.workspace.getActiveFile()?.path ?? "";
    this.refresh();
  }
  refresh() {
    const container = this.containerEl.children[1];
    const scrollTop = container.scrollTop;
    const myToken = ++this.renderToken;
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) {
      container.empty();
      this.listContainer = null;
      this.toolbarFilePath = "";
      container.createEl("p", { text: "\u672A\u6253\u5F00\u6587\u4EF6", cls: "word-count-empty" });
      return;
    }
    const cache = this.app.metadataCache.getFileCache(activeFile);
    if (!cache?.headings?.length) {
      container.empty();
      this.listContainer = null;
      this.toolbarFilePath = "";
      container.createEl("p", { text: "\u6B64\u6587\u6863\u6CA1\u6709\u5927\u7EB2\u6807\u9898", cls: "word-count-empty" });
      return;
    }
    this.app.vault.read(activeFile).then((content) => {
      if (myToken !== this.renderToken)
        return;
      const lines = content.split("\n");
      const items = this.buildWordCountTree(cache.headings, lines);
      this.currentItems = items;
      this.currentLines = lines;
      this.currentFilePath = activeFile.path;
      let dupCountInDoc = 0;
      if (this.headingIndex.isReady()) {
        for (const item of this.flattenItems(items)) {
          if (this.getDuplicateHits(item.heading, item.startLine).length > 0) {
            dupCountInDoc++;
          }
        }
      }
      if (this.toolbarFilePath !== activeFile.path || !this.listContainer || !this.listContainer.isConnected) {
        container.empty();
        this.renderToolbar(container, dupCountInDoc, items);
        this.toolbarFilePath = activeFile.path;
      }
      if (!this.listContainer || !this.listContainer.isConnected) {
        this.listContainer = container.createDiv({ cls: "word-count-list" });
      } else {
        this.listContainer.empty();
      }
      this.renderTotalRow(this.listContainer, items, activeFile.basename);
      this.renderListContent();
      requestAnimationFrame(() => {
        container.scrollTop = scrollTop;
      });
    });
  }
  /** 仅重建列表（搜索/折叠用），保留工具栏与搜索框焦点 */
  applyFilter() {
    this.renderListContent();
  }
  /** 根据当前搜索词渲染列表内容（不触碰工具栏/搜索框） */
  renderListContent() {
    if (!this.listContainer)
      return;
    const items = this.currentItems;
    const lines = this.currentLines;
    if (this.searchQuery.trim()) {
      const q = this.searchQuery.trim();
      const filtered = this.filterItems(items, q);
      if (filtered.length > 0) {
        this.renderTree(this.listContainer, filtered);
      }
      this.contentSearchHits = this.searchContent(lines, q);
      if (this.contentSearchHits.length > 0) {
        this.renderContentHits(this.listContainer);
      }
      if (filtered.length === 0 && this.contentSearchHits.length === 0) {
        this.listContainer.createEl("p", { text: `\u65E0\u5339\u914D\u300C${q}\u300D\u7684\u6807\u9898\u6216\u5185\u5BB9`, cls: "word-count-empty" });
      }
    } else {
      this.contentSearchHits = [];
      this.renderTree(this.listContainer, items);
    }
  }
  /** 扁平化所有标题项（用于统计） */
  flattenItems(items) {
    const result = [];
    for (const item of items) {
      result.push(item);
      result.push(...this.flattenItems(item.children));
    }
    return result;
  }
  /**
   * v2.0.51：获取某标题的重复命中（合并跨文档 + 同文档）。
   * - 跨文档：findCollectedElsewhere 排除自身文件，命中其它文件同名标题。
   * - 同文档：开启 detectSameFileDuplicates 时，sameFileDuplicates 命中本文件内其它同名位置。
   * 返回合并后的 HeadingInfo[]（去重）。
   */
  getDuplicateHits(heading, startLine) {
    const cross = this.headingIndex.findCollectedElsewhere(this.activeFilePath, heading);
    const hits = [...cross];
    if (this.headingIndex.detectSameFileDuplicatesEnabled()) {
      const core = this.headingIndex.computeCoreTitle(heading);
      if (core) {
        const sameFile = this.headingIndex.sameFileDuplicates(this.activeFilePath, core, startLine);
        for (const h of sameFile) {
          if (!hits.some((x) => x.filePath === h.filePath && x.position.startLine === h.position.startLine)) {
            hits.push(h);
          }
        }
      }
    }
    return hits;
  }
  /** 按搜索关键词过滤标题树 */
  filterItems(items, query) {
    const q = query.toLowerCase();
    const result = [];
    for (const item of items) {
      if (item.heading.toLowerCase().includes(q)) {
        result.push({ ...item, children: item.children.length > 0 ? [...item.children] : [] });
      } else if (item.children.length > 0) {
        const filteredChildren = this.filterItems(item.children, query);
        if (filteredChildren.length > 0) {
          result.push({ ...item, children: filteredChildren });
        }
      }
    }
    return result;
  }
  /** 在文档内容中搜索关键词（非标题行），返回命中行列表 */
  searchContent(lines, query) {
    const q = query.toLowerCase();
    const hits = [];
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trimStart();
      if (/^#{1,6}\s/.test(trimmed))
        continue;
      if (trimmed.toLowerCase().includes(q)) {
        hits.push({ line: i, text: trimmed.slice(0, 80) + (trimmed.length > 80 ? "..." : "") });
      }
    }
    return hits;
  }
  /** 渲染顶部工具栏 */
  renderToolbar(container, dupCount, items) {
    const toolbar = container.createDiv({ cls: "word-count-toolbar" });
    const searchWrap = toolbar.createDiv({ cls: "word-count-search-wrap" });
    const searchIcon = searchWrap.createSpan({ cls: "word-count-search-icon", text: "\u{1F50D}" });
    const input = searchWrap.createEl("input", {
      type: "text",
      placeholder: "\u641C\u7D22\u6807\u9898\u6216\u6587\u6863\u5185\u5BB9\u2026",
      cls: "word-count-search-input",
      value: this.searchQuery
    });
    input.addEventListener("input", () => {
      this.searchQuery = input.value;
      this.applyFilter();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.searchQuery = "";
        input.value = "";
        this.applyFilter();
      }
      if (e.key === "Enter" && this.searchQuery.trim()) {
        this.jumpToFirstSearchResult();
      }
    });
    const actions = toolbar.createDiv({ cls: "word-count-toolbar-actions" });
    if (dupCount > 0) {
      const warnBadge = actions.createSpan({
        cls: "word-count-dup-warn-badge",
        text: `\u26A0\uFE0F ${dupCount} \u5904\u91CD\u590D`
      });
      warnBadge.title = "\u672C\u6587\u6863\u5B58\u5728\u8DE8\u5E93\u91CD\u590D\u7684\u5927\u7EB2\u6807\u9898";
      warnBadge.addEventListener("click", () => {
        this.searchQuery = "";
        this.applyFilter();
      });
    }
    const toggleAllBtn = actions.createEl("button", {
      cls: "word-count-toggle-all-btn",
      text: this.collapsed.size > 0 ? "\u5C55\u5F00\u5168\u90E8" : "\u6298\u53E0\u5168\u90E8"
    });
    toggleAllBtn.addEventListener("click", () => {
      if (this.collapsed.size > 0) {
        this.collapsed.clear();
      } else {
        this.collapseAll(items);
      }
      this.renderListContent();
    });
    const rebuildBtn = actions.createEl("button", {
      cls: "word-count-rebuild-btn",
      text: "\u21BB \u91CD\u5EFA\u7D22\u5F15"
    });
    rebuildBtn.title = "\u5F3A\u5236\u91CD\u5EFA\u5168\u5E93\u7D22\u5F15\uFF08\u91CD\u65B0\u626B\u63CF\u6240\u6709\u6587\u6863\u7684\u6807\u9898\uFF09";
    rebuildBtn.addEventListener("click", async () => {
      rebuildBtn.disabled = true;
      rebuildBtn.setText("\u91CD\u5EFA\u4E2D\u2026");
      try {
        await this.plugin.rebuildIndex();
        this.toolbarFilePath = "";
        this.refresh();
      } catch (e) {
        console.warn("rebuild index error:", e);
      } finally {
        rebuildBtn.disabled = false;
      }
    });
  }
  /** 折叠所有有子项的节点 */
  collapseAll(items) {
    for (const item of items) {
      if (item.children.length > 0) {
        this.collapsed.add(item.startLine);
        this.collapseAll(item.children);
      }
    }
  }
  /** 渲染文档内容搜索结果（P3-3：整体可折叠分区，与标题命中区清晰分离） */
  renderContentHits(container) {
    const hits = this.contentSearchHits;
    const section = container.createDiv({ cls: "word-count-content-hits" });
    const header = section.createDiv({ cls: "word-count-content-hits-header" });
    const caret = header.createSpan({
      text: this.contentHitsExpanded ? "\u25BE" : "\u25B8",
      cls: "word-count-content-hits-caret"
    });
    header.createSpan({
      text: `\u{1F4C4} \u6587\u6863\u5185\u5BB9\u5339\u914D ${hits.length} \u5904`,
      cls: "word-count-content-hits-title"
    });
    header.addEventListener("click", () => {
      this.contentHitsExpanded = !this.contentHitsExpanded;
      this.renderListContent();
    });
    if (this.contentHitsExpanded) {
      const ul = section.createEl("ul", { cls: "word-count-content-hits-list" });
      const showAll = hits.length <= this.CONTENT_HITS_LIMIT;
      const visible = showAll ? hits : hits.slice(0, this.CONTENT_HITS_LIMIT);
      for (const hit of visible) {
        const li = ul.createEl("li", { cls: "word-count-content-hit-item" });
        li.createSpan({ text: `\u7B2C ${hit.line + 1} \u884C`, cls: "word-count-content-hit-line" });
        li.createSpan({ text: hit.text, cls: "word-count-content-hit-text" });
        li.addEventListener("click", () => {
          this.navigateToHeading(hit.line, hit.line, "", 0);
        });
      }
      if (!showAll) {
        const moreBtn = section.createEl("button", {
          cls: "word-count-content-hit-more",
          text: `\u663E\u793A\u5168\u90E8 ${hits.length} \u5904`
        });
        moreBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this.contentHitsExpanded = true;
          this.renderListContent();
        });
      }
    }
  }
  /** 跳转到首个搜索结果（优先标题，其次内容） */
  jumpToFirstSearchResult() {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile || !this.searchQuery.trim())
      return;
    const cache = this.app.metadataCache.getFileCache(activeFile);
    if (!cache?.headings)
      return;
    for (const h of cache.headings) {
      if (h.heading.toLowerCase().includes(this.searchQuery.trim().toLowerCase())) {
        this.navigateToHeading(h.position.start.line, h.position.start.line, h.heading, h.level);
        return;
      }
    }
    this.app.vault.read(activeFile).then((content) => {
      const lines = content.split("\n");
      const hits = this.searchContent(lines, this.searchQuery.trim());
      if (hits.length > 0)
        this.navigateToHeading(hits[0].line, hits[0].line, "", 0);
    });
  }
  /** 渲染全文总计行 */
  renderTotalRow(container, items, fileName) {
    const countLabel = this.wordCountMode === "chinese" ? "\u5B57" : "\u8BCD";
    const totalC = items.reduce((s, item) => s + (item.totalCharCount ?? item.charCount), 0);
    const totalW = items.reduce((s, item) => s + (item.totalWordCount ?? item.wordCount), 0);
    const totalCount = this.wordCountMode === "chinese" ? totalC : totalW;
    const totalRow = container.createDiv({ cls: "word-count-total" });
    totalRow.createSpan({
      text: `\u{1F4C4} ${fileName}`,
      cls: "word-count-total-name"
    });
    totalRow.createSpan({
      text: `${totalCount}${countLabel}`,
      cls: "word-count-total-value"
    });
  }
  buildWordCountTree(headings, lines) {
    const items = [];
    const stack = [];
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      const heading = h.heading;
      const level = h.level;
      const startLine = h.position.start.line;
      let endLine = lines.length - 1;
      for (let j = i + 1; j < headings.length; j++) {
        if (headings[j].level <= level) {
          endLine = headings[j].position.start.line - 1;
          break;
        }
      }
      const contentLines = lines.slice(startLine + 1, endLine + 1);
      const content = contentLines.join("\n");
      const charCount = countChineseChars(content);
      const wordCount = countEnglishWords(content);
      const item = {
        heading,
        level,
        startLine,
        charCount,
        wordCount,
        children: [],
        index: i
      };
      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      if (stack.length === 0) {
        items.push(item);
      } else {
        stack[stack.length - 1].item.children.push(item);
      }
      stack.push({ item, level });
    }
    this.computeTotals(items);
    return items;
  }
  computeTotals(items) {
    for (const item of items) {
      this.computeTotals(item.children);
      item.totalCharCount = item.charCount + item.children.reduce((s, c) => s + (c.totalCharCount ?? 0), 0);
      item.totalWordCount = item.wordCount + item.children.reduce((s, c) => s + (c.totalWordCount ?? 0), 0);
    }
  }
  renderTree(container, items) {
    if (items.length === 0) {
      container.createEl("p", {
        text: "\u6B64\u6587\u6863\u6CA1\u6709\u5927\u7EB2\u6807\u9898",
        cls: "word-count-empty"
      });
      return;
    }
    const ul = container.createEl("ul", { cls: "heading-word-count-tree" });
    for (let i = 0; i < items.length; i++) {
      this.renderItem(ul, items[i], [i + 1]);
    }
  }
  renderItem(parent, item, parentNums) {
    const li = parent.createEl("li", {
      cls: `word-count-item level-${item.level}`
    });
    const row = li.createDiv({ cls: "word-count-row" });
    const ownCount = this.wordCountMode === "chinese" ? item.charCount : item.wordCount;
    const totalCount = this.wordCountMode === "chinese" ? item.totalCharCount ?? ownCount : item.totalWordCount ?? ownCount;
    const countLabel = this.wordCountMode === "chinese" ? "\u5B57" : "\u8BCD";
    const dupHits = this.headingIndex.isReady() ? this.getDuplicateHits(item.heading, item.startLine) : [];
    const isDup = dupHits.length > 0;
    if (isDup) {
      li.addClass("word-count-item-duplicate");
    }
    let dupCross = 0;
    let dupSame = 0;
    if (isDup) {
      const crossSet = /* @__PURE__ */ new Set();
      for (const h of dupHits) {
        if (h.filePath === this.activeFilePath)
          dupSame++;
        else
          crossSet.add(h.filePath);
      }
      dupCross = crossSet.size;
    }
    const numLabel = parentNums.join(".");
    row.createSpan({
      text: numLabel,
      cls: "word-count-number"
    });
    const headingWrap = row.createDiv({ cls: "word-count-heading-wrap" });
    if (item.children.length > 0) {
      const caret = headingWrap.createSpan({
        text: "\u25BE",
        cls: "word-count-caret"
      });
      if (this.collapsed.has(item.startLine))
        caret.addClass("collapsed");
      caret.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.collapsed.has(item.startLine))
          this.collapsed.delete(item.startLine);
        else
          this.collapsed.add(item.startLine);
        this.renderListContent();
      });
    } else {
      headingWrap.createSpan({ cls: "word-count-caret-spacer" });
    }
    headingWrap.createSpan({
      text: item.heading,
      cls: "word-count-heading"
    });
    if (isDup) {
      const badge = headingWrap.createSpan({
        cls: "word-count-dup-badge"
      });
      if (dupCross > 0 && dupSame > 0) {
        badge.textContent = `\u{1F501} \u5E93\u5185 ${dupCross} \uFF5C \u{1F4C4} \u672C\u6587\u4EF6 ${dupSame}`;
        badge.addClass("word-count-dup-mixed");
      } else if (dupCross > 0) {
        badge.textContent = `\u{1F501} \u5E93\u5185 ${dupCross} \u5904`;
        badge.addClass("word-count-dup-cross");
      } else {
        badge.textContent = `\u{1F4C4} \u672C\u6587\u4EF6\u91CD\u590D ${dupSame}`;
        badge.addClass("word-count-dup-same");
      }
      badge.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.showDupMenu(ev, dupHits);
      });
      if (dupHits.length > 0) {
        const diffBtn = headingWrap.createEl("button", {
          text: "\u5BF9\u6BD4",
          cls: "word-count-dup-action",
          attr: { title: "\u4E0E\u6700\u65E9/\u6700\u76F8\u5173\u7684\u53E6\u4E00\u5904\u51FA\u73B0\u505A\u7AE0\u8282\u5185\u5BB9 diff \u5BF9\u6BD4" }
        });
        diffBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (this.plugin?.openHeadingDiffFromView) {
            this.plugin.openHeadingDiffFromView(
              this.activeFilePath,
              item.startLine,
              dupHits
            );
          }
        });
      }
    }
    if (item.children.length > 0 && totalCount !== ownCount) {
      headingWrap.createSpan({
        text: `${ownCount}/${totalCount}${countLabel}`,
        cls: "word-count-value"
      });
    } else {
      headingWrap.createSpan({
        text: `${ownCount}${countLabel}`,
        cls: "word-count-value"
      });
    }
    row.addEventListener("click", (event) => {
      event.stopPropagation();
      this.navigateToHeading(item.startLine, item.index, item.heading, item.level);
    });
    if (item.children.length > 0 && !this.collapsed.has(item.startLine)) {
      const childUl = li.createEl("ul", { cls: "heading-word-count-subtree" });
      for (let i = 0; i < item.children.length; i++) {
        this.renderItem(childUl, item.children[i], [...parentNums, i + 1]);
      }
    }
  }
  /** 角标点击：弹出菜单列出库内其它出现位置，点击直接跳转对应文件 */
  showDupMenu(ev, hits) {
    const menu = new import_obsidian3.Menu();
    menu.setNoIcon();
    const seen = /* @__PURE__ */ new Set();
    for (const h of hits) {
      const line = h.position.startLine;
      const key = `${h.filePath}::${line}`;
      if (seen.has(key))
        continue;
      seen.add(key);
      const name = h.filePath.split("/").pop() ?? h.filePath;
      menu.addItem(
        (item) => item.setTitle(`\u300A${name}\u300B \u7B2C ${line + 1} \u884C`).setSection("\u5E93\u5185\u91CD\u590D\u4F4D\u7F6E").onClick(() => {
          const tf = this.app.vault.getAbstractFileByPath(h.filePath);
          if (tf instanceof import_obsidian3.TFile) {
            this.app.workspace.getLeaf(false).openFile(tf).then(() => {
              const view = this.app.workspace.getActiveViewOfType(import_obsidian3.MarkdownView);
              view?.editor?.setCursor({ line, ch: 0 });
              view?.editor?.scrollIntoView(
                { from: { line, ch: 0 }, to: { line, ch: 0 } },
                true
              );
            });
          }
        })
      );
    }
    if (menu.items.length === 0) {
      menu.addItem((item) => item.setTitle("\uFF08\u65E0\u5176\u5B83\u4F4D\u7F6E\uFF09").setDisabled(true));
    }
    menu.showAtMouseEvent(ev);
  }
  /** 跳转到当前文件指定标题（兼容源码模式与阅读/预览模式） */
  navigateToHeading(line, index, heading, level) {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile)
      return;
    const leaf = this.app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === activeFile.path) ?? this.app.workspace.getActiveViewOfType(import_obsidian3.MarkdownView)?.leaf;
    if (!leaf) {
      new import_obsidian3.Notice("\u672A\u627E\u5230\u6B63\u5728\u663E\u793A\u8BE5\u6587\u4EF6\u7684\u6B63\u6587\u89C6\u56FE\uFF0C\u65E0\u6CD5\u8DF3\u8F6C");
      return;
    }
    const view = leaf.view;
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    const editor = view.editor;
    if (editor) {
      editor.setCursor({ line, ch: 0 });
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    } else {
      const previewEl = view.contentEl.querySelector(".markdown-preview-view");
      if (previewEl) {
        const els = Array.from(
          previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6")
        );
        let target = els[index];
        if (!target || target.tagName !== `H${level}` || target.textContent?.trim() !== heading) {
          target = els.find(
            (el) => el.tagName === `H${level}` && el.textContent?.trim() === heading
          );
        }
        if (target)
          target.scrollIntoView({ block: "center" });
      }
    }
  }
  async onClose() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
  }
};

// 大纲重复检测/src/node_modules/diff/lib/index.mjs
function Diff() {
}
Diff.prototype = {
  diff: function diff(oldString, newString) {
    var _options$timeout;
    var options = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {};
    var callback = options.callback;
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    this.options = options;
    var self = this;
    function done(value) {
      if (callback) {
        setTimeout(function() {
          callback(void 0, value);
        }, 0);
        return true;
      } else {
        return value;
      }
    }
    oldString = this.castInput(oldString);
    newString = this.castInput(newString);
    oldString = this.removeEmpty(this.tokenize(oldString));
    newString = this.removeEmpty(this.tokenize(newString));
    var newLen = newString.length, oldLen = oldString.length;
    var editLength = 1;
    var maxEditLength = newLen + oldLen;
    if (options.maxEditLength) {
      maxEditLength = Math.min(maxEditLength, options.maxEditLength);
    }
    var maxExecutionTime = (_options$timeout = options.timeout) !== null && _options$timeout !== void 0 ? _options$timeout : Infinity;
    var abortAfterTimestamp = Date.now() + maxExecutionTime;
    var bestPath = [{
      oldPos: -1,
      lastComponent: void 0
    }];
    var newPos = this.extractCommon(bestPath[0], newString, oldString, 0);
    if (bestPath[0].oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
      return done([{
        value: this.join(newString),
        count: newString.length
      }]);
    }
    var minDiagonalToConsider = -Infinity, maxDiagonalToConsider = Infinity;
    function execEditLength() {
      for (var diagonalPath = Math.max(minDiagonalToConsider, -editLength); diagonalPath <= Math.min(maxDiagonalToConsider, editLength); diagonalPath += 2) {
        var basePath = void 0;
        var removePath = bestPath[diagonalPath - 1], addPath = bestPath[diagonalPath + 1];
        if (removePath) {
          bestPath[diagonalPath - 1] = void 0;
        }
        var canAdd = false;
        if (addPath) {
          var addPathNewPos = addPath.oldPos - diagonalPath;
          canAdd = addPath && 0 <= addPathNewPos && addPathNewPos < newLen;
        }
        var canRemove = removePath && removePath.oldPos + 1 < oldLen;
        if (!canAdd && !canRemove) {
          bestPath[diagonalPath] = void 0;
          continue;
        }
        if (!canRemove || canAdd && removePath.oldPos + 1 < addPath.oldPos) {
          basePath = self.addToPath(addPath, true, void 0, 0);
        } else {
          basePath = self.addToPath(removePath, void 0, true, 1);
        }
        newPos = self.extractCommon(basePath, newString, oldString, diagonalPath);
        if (basePath.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
          return done(buildValues(self, basePath.lastComponent, newString, oldString, self.useLongestToken));
        } else {
          bestPath[diagonalPath] = basePath;
          if (basePath.oldPos + 1 >= oldLen) {
            maxDiagonalToConsider = Math.min(maxDiagonalToConsider, diagonalPath - 1);
          }
          if (newPos + 1 >= newLen) {
            minDiagonalToConsider = Math.max(minDiagonalToConsider, diagonalPath + 1);
          }
        }
      }
      editLength++;
    }
    if (callback) {
      (function exec() {
        setTimeout(function() {
          if (editLength > maxEditLength || Date.now() > abortAfterTimestamp) {
            return callback();
          }
          if (!execEditLength()) {
            exec();
          }
        }, 0);
      })();
    } else {
      while (editLength <= maxEditLength && Date.now() <= abortAfterTimestamp) {
        var ret = execEditLength();
        if (ret) {
          return ret;
        }
      }
    }
  },
  addToPath: function addToPath(path, added, removed, oldPosInc) {
    var last = path.lastComponent;
    if (last && last.added === added && last.removed === removed) {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: {
          count: last.count + 1,
          added,
          removed,
          previousComponent: last.previousComponent
        }
      };
    } else {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: {
          count: 1,
          added,
          removed,
          previousComponent: last
        }
      };
    }
  },
  extractCommon: function extractCommon(basePath, newString, oldString, diagonalPath) {
    var newLen = newString.length, oldLen = oldString.length, oldPos = basePath.oldPos, newPos = oldPos - diagonalPath, commonCount = 0;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && this.equals(newString[newPos + 1], oldString[oldPos + 1])) {
      newPos++;
      oldPos++;
      commonCount++;
    }
    if (commonCount) {
      basePath.lastComponent = {
        count: commonCount,
        previousComponent: basePath.lastComponent
      };
    }
    basePath.oldPos = oldPos;
    return newPos;
  },
  equals: function equals(left, right) {
    if (this.options.comparator) {
      return this.options.comparator(left, right);
    } else {
      return left === right || this.options.ignoreCase && left.toLowerCase() === right.toLowerCase();
    }
  },
  removeEmpty: function removeEmpty(array) {
    var ret = [];
    for (var i = 0; i < array.length; i++) {
      if (array[i]) {
        ret.push(array[i]);
      }
    }
    return ret;
  },
  castInput: function castInput(value) {
    return value;
  },
  tokenize: function tokenize(value) {
    return value.split("");
  },
  join: function join(chars) {
    return chars.join("");
  }
};
function buildValues(diff2, lastComponent, newString, oldString, useLongestToken) {
  var components = [];
  var nextComponent;
  while (lastComponent) {
    components.push(lastComponent);
    nextComponent = lastComponent.previousComponent;
    delete lastComponent.previousComponent;
    lastComponent = nextComponent;
  }
  components.reverse();
  var componentPos = 0, componentLen = components.length, newPos = 0, oldPos = 0;
  for (; componentPos < componentLen; componentPos++) {
    var component = components[componentPos];
    if (!component.removed) {
      if (!component.added && useLongestToken) {
        var value = newString.slice(newPos, newPos + component.count);
        value = value.map(function(value2, i) {
          var oldValue = oldString[oldPos + i];
          return oldValue.length > value2.length ? oldValue : value2;
        });
        component.value = diff2.join(value);
      } else {
        component.value = diff2.join(newString.slice(newPos, newPos + component.count));
      }
      newPos += component.count;
      if (!component.added) {
        oldPos += component.count;
      }
    } else {
      component.value = diff2.join(oldString.slice(oldPos, oldPos + component.count));
      oldPos += component.count;
      if (componentPos && components[componentPos - 1].added) {
        var tmp = components[componentPos - 1];
        components[componentPos - 1] = components[componentPos];
        components[componentPos] = tmp;
      }
    }
  }
  var finalComponent = components[componentLen - 1];
  if (componentLen > 1 && typeof finalComponent.value === "string" && (finalComponent.added || finalComponent.removed) && diff2.equals("", finalComponent.value)) {
    components[componentLen - 2].value += finalComponent.value;
    components.pop();
  }
  return components;
}
var characterDiff = new Diff();
function diffChars(oldStr, newStr, options) {
  return characterDiff.diff(oldStr, newStr, options);
}
var extendedWordChars = /^[A-Za-z\xC0-\u02C6\u02C8-\u02D7\u02DE-\u02FF\u1E00-\u1EFF]+$/;
var reWhitespace = /\S/;
var wordDiff = new Diff();
wordDiff.equals = function(left, right) {
  if (this.options.ignoreCase) {
    left = left.toLowerCase();
    right = right.toLowerCase();
  }
  return left === right || this.options.ignoreWhitespace && !reWhitespace.test(left) && !reWhitespace.test(right);
};
wordDiff.tokenize = function(value) {
  var tokens = value.split(/([^\S\r\n]+|[()[\]{}'"\r\n]|\b)/);
  for (var i = 0; i < tokens.length - 1; i++) {
    if (!tokens[i + 1] && tokens[i + 2] && extendedWordChars.test(tokens[i]) && extendedWordChars.test(tokens[i + 2])) {
      tokens[i] += tokens[i + 2];
      tokens.splice(i + 1, 2);
      i--;
    }
  }
  return tokens;
};
var lineDiff = new Diff();
lineDiff.tokenize = function(value) {
  if (this.options.stripTrailingCr) {
    value = value.replace(/\r\n/g, "\n");
  }
  var retLines = [], linesAndNewlines = value.split(/(\n|\r\n)/);
  if (!linesAndNewlines[linesAndNewlines.length - 1]) {
    linesAndNewlines.pop();
  }
  for (var i = 0; i < linesAndNewlines.length; i++) {
    var line = linesAndNewlines[i];
    if (i % 2 && !this.options.newlineIsToken) {
      retLines[retLines.length - 1] += line;
    } else {
      if (this.options.ignoreWhitespace) {
        line = line.trim();
      }
      retLines.push(line);
    }
  }
  return retLines;
};
function diffLines(oldStr, newStr, callback) {
  return lineDiff.diff(oldStr, newStr, callback);
}
var sentenceDiff = new Diff();
sentenceDiff.tokenize = function(value) {
  return value.split(/(\S.+?[.!?])(?=\s+|$)/);
};
var cssDiff = new Diff();
cssDiff.tokenize = function(value) {
  return value.split(/([{}:;,]|\s+)/);
};
function _typeof(obj) {
  "@babel/helpers - typeof";
  if (typeof Symbol === "function" && typeof Symbol.iterator === "symbol") {
    _typeof = function(obj2) {
      return typeof obj2;
    };
  } else {
    _typeof = function(obj2) {
      return obj2 && typeof Symbol === "function" && obj2.constructor === Symbol && obj2 !== Symbol.prototype ? "symbol" : typeof obj2;
    };
  }
  return _typeof(obj);
}
var objectPrototypeToString = Object.prototype.toString;
var jsonDiff = new Diff();
jsonDiff.useLongestToken = true;
jsonDiff.tokenize = lineDiff.tokenize;
jsonDiff.castInput = function(value) {
  var _this$options = this.options, undefinedReplacement = _this$options.undefinedReplacement, _this$options$stringi = _this$options.stringifyReplacer, stringifyReplacer = _this$options$stringi === void 0 ? function(k, v) {
    return typeof v === "undefined" ? undefinedReplacement : v;
  } : _this$options$stringi;
  return typeof value === "string" ? value : JSON.stringify(canonicalize(value, null, null, stringifyReplacer), stringifyReplacer, "  ");
};
jsonDiff.equals = function(left, right) {
  return Diff.prototype.equals.call(jsonDiff, left.replace(/,([\r\n])/g, "$1"), right.replace(/,([\r\n])/g, "$1"));
};
function canonicalize(obj, stack, replacementStack, replacer, key) {
  stack = stack || [];
  replacementStack = replacementStack || [];
  if (replacer) {
    obj = replacer(key, obj);
  }
  var i;
  for (i = 0; i < stack.length; i += 1) {
    if (stack[i] === obj) {
      return replacementStack[i];
    }
  }
  var canonicalizedObj;
  if ("[object Array]" === objectPrototypeToString.call(obj)) {
    stack.push(obj);
    canonicalizedObj = new Array(obj.length);
    replacementStack.push(canonicalizedObj);
    for (i = 0; i < obj.length; i += 1) {
      canonicalizedObj[i] = canonicalize(obj[i], stack, replacementStack, replacer, key);
    }
    stack.pop();
    replacementStack.pop();
    return canonicalizedObj;
  }
  if (obj && obj.toJSON) {
    obj = obj.toJSON();
  }
  if (_typeof(obj) === "object" && obj !== null) {
    stack.push(obj);
    canonicalizedObj = {};
    replacementStack.push(canonicalizedObj);
    var sortedKeys = [], _key;
    for (_key in obj) {
      if (obj.hasOwnProperty(_key)) {
        sortedKeys.push(_key);
      }
    }
    sortedKeys.sort();
    for (i = 0; i < sortedKeys.length; i += 1) {
      _key = sortedKeys[i];
      canonicalizedObj[_key] = canonicalize(obj[_key], stack, replacementStack, replacer, _key);
    }
    stack.pop();
    replacementStack.pop();
  } else {
    canonicalizedObj = obj;
  }
  return canonicalizedObj;
}
var arrayDiff = new Diff();
arrayDiff.tokenize = function(value) {
  return value.slice();
};
arrayDiff.join = arrayDiff.removeEmpty = function(value) {
  return value;
};

// 大纲重复检测/src/diff-engine.ts
var MAX_FLAT_CHARS = 2e4;
function normalizeTextForCompare(text) {
  let lower = text.toLowerCase();
  lower = lower.replace(/　/g, " ");
  lower = lower.replace(/[\p{P}\p{S}]+/gu, " ");
  lower = lower.replace(/[\s]+/g, " ").trim();
  return lower;
}
function buildCleanMapping(content, ignoreWhitespace) {
  const cleanArr = [];
  const map = [];
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === "\n" || ch === "\r")
      continue;
    if (ignoreWhitespace && (ch === " " || ch === "	" || ch === "\u3000"))
      continue;
    cleanArr.push(ch);
    map.push(i);
  }
  return { clean: cleanArr.join(""), map };
}
function splitRangeToLines(content, start, end) {
  const out = [];
  if (start >= end)
    return out;
  let lineNum = content.slice(0, start).split("\n").length;
  let segStart = start;
  for (let p = start; p <= end; p++) {
    if (p === end || content[p] === "\n") {
      out.push({ text: content.slice(segStart, p), lineNum });
      segStart = p + 1;
      lineNum++;
    }
  }
  return out;
}
function computeNormalizedSimilarity(leftNorm, rightNorm) {
  const changes = diffChars(leftNorm, rightNorm);
  let common = 0;
  const total = Math.max(leftNorm.length, rightNorm.length);
  for (const part of changes) {
    if (!part.added && !part.removed) {
      common += part.value.length;
    }
  }
  const normalizedSimilarity = total === 0 ? 1 : common / total;
  const structuralDiff = normalizedSimilarity >= 0.88;
  return { normalizedSimilarity, structuralDiff };
}
function rowHasCharDiff(row) {
  const l = row.left;
  const r = row.right;
  if (l.type === "removed" && r.type === "added") {
    const lc = l.chunks ?? [];
    const rc = r.chunks ?? [];
    for (const c of lc)
      if (c.type !== "unchanged")
        return true;
    for (const c of rc)
      if (c.type !== "unchanged")
        return true;
    return false;
  }
  if (l.type === "removed" || r.type === "added")
    return true;
  if (l.type === "unchanged" && r.type === "unchanged") {
    if (l.chunks || r.chunks)
      return true;
    return l.content !== r.content;
  }
  return false;
}
function collapseBlankRunRows(rows) {
  if (rows.length < 2)
    return;
  const isBlankRow = (r) => {
    const lEmpty = (r.left.type === "unchanged" || r.left.type === "empty") && (r.left.content ?? "").trim() === "";
    const rEmpty = (r.right.type === "unchanged" || r.right.type === "empty") && (r.right.content ?? "").trim() === "";
    return lEmpty && rEmpty && (r.left.content ?? "") === "" && (r.right.content ?? "") === "";
  };
  const out = [];
  let i = 0;
  while (i < rows.length) {
    if (!isBlankRow(rows[i])) {
      out.push(rows[i]);
      i++;
      continue;
    }
    let j = i;
    while (j < rows.length && isBlankRow(rows[j]))
      j++;
    out.push(rows[i]);
    i = j;
  }
  rows.length = 0;
  rows.push(...out);
}
function collapsePurePunctuationDiff(rows) {
  let i = 0;
  while (i < rows.length) {
    if (rows[i].left.type === "removed" && rows[i].right.type === "empty") {
      let j = i;
      while (j < rows.length && rows[j].left.type === "removed" && rows[j].right.type === "empty")
        j++;
      const removedEnd = j;
      let k = j;
      while (k < rows.length && rows[k].left.type === "empty" && rows[k].right.type === "added")
        k++;
      const addedEnd = k;
      const rCount = removedEnd - i;
      const aCount = addedEnd - j;
      const n = Math.min(rCount, aCount);
      for (let p = 0; p < n; p++) {
        const rRow = rows[i + p];
        const aRow = rows[j + p];
        const lNorm = normalizeTextForCompare(rRow.left.content ?? "");
        const rNorm = normalizeTextForCompare(aRow.right.content ?? "");
        if (lNorm === rNorm) {
          rRow.left.type = "unchanged";
          rRow.left.chunks = rRow.left.content ? [{ type: "unchanged", content: rRow.left.content }] : [];
          rRow.right = {
            type: rRow.left.content === "" ? "empty" : "unchanged",
            content: rRow.left.content,
            rightLineNum: aRow.right.rightLineNum,
            chunks: rRow.left.content ? [{ type: "unchanged", content: rRow.left.content }] : []
          };
        }
      }
      i = addedEnd;
      continue;
    }
    i++;
  }
}
function addInlineCharDiffs(rows) {
  let i = 0;
  while (i < rows.length) {
    if (rows[i].left.type === "removed") {
      let j = i;
      while (j < rows.length && rows[j].left.type === "removed")
        j++;
      const removedEnd = j;
      let k = j;
      while (k < rows.length && rows[k].right.type === "added")
        k++;
      const addedEnd = k;
      const rCount = removedEnd - i;
      const aCount = addedEnd - j;
      const n = Math.min(rCount, aCount);
      for (let p = 0; p < n; p++) {
        const rRow = rows[i + p];
        const aRow = rows[j + p];
        const rText = rRow.left.content ?? "";
        const aText = aRow.right.content ?? "";
        const charChanges = diffChars(rText, aText);
        const rChunks = [];
        const aChunks = [];
        for (const c of charChanges) {
          if (!c.added && !c.removed) {
            rChunks.push({ type: "unchanged", content: c.value });
            aChunks.push({ type: "unchanged", content: c.value });
          } else if (c.removed) {
            rChunks.push({ type: "removed", content: c.value });
          } else if (c.added) {
            aChunks.push({ type: "added", content: c.value });
          }
        }
        rRow.left.chunks = rChunks;
        aRow.right.chunks = aChunks;
      }
      i = k;
    } else {
      i++;
    }
  }
}
function markFoldableBlocks(rows, structuralDiff) {
  const minRun = structuralDiff ? 1 : 3;
  let blockStart = -1;
  for (let i = 0; i < rows.length; i++) {
    const isUnchanged = rows[i].left.type === "unchanged" && rows[i].right.type === "unchanged" && !rowHasCharDiff(rows[i]);
    if (isUnchanged) {
      if (blockStart === -1)
        blockStart = i;
    } else {
      if (blockStart !== -1) {
        const size = i - blockStart;
        if (size > minRun) {
          for (let x = blockStart + 1; x < i - 1; x++) {
            rows[x].left.foldable = true;
            rows[x].right.foldable = true;
            if (structuralDiff) {
              rows[x].left.paragraphFoldable = true;
              rows[x].right.paragraphFoldable = true;
            }
          }
        }
        blockStart = -1;
      }
    }
  }
  if (blockStart !== -1) {
    const size = rows.length - blockStart;
    if (size > minRun) {
      for (let x = blockStart + 1; x < rows.length - 1; x++) {
        rows[x].left.foldable = true;
        rows[x].right.foldable = true;
      }
    }
  }
}
var DiffEngine = class _DiffEngine {
  /** 从完整文件正文中抽取某个标题的章节内容 */
  static extractHeadingContent(content, headingInfo) {
    return _DiffEngine.extractHeadingWithSegments(content, headingInfo).rawContent;
  }
  /** 抽取标题章节内容，并按空行切分为段落片段 */
  static extractHeadingWithSegments(content, headingInfo) {
    const lines = content.split("\n");
    const fromLine = headingInfo.contentRange?.startLine ?? headingInfo.position.startLine + 1;
    let toLine = headingInfo.contentRange?.endLine ?? -1;
    if (toLine < 0 || toLine >= lines.length)
      toLine = lines.length - 1;
    if (fromLine > toLine || fromLine < 0) {
      return { rawContent: "", segments: [] };
    }
    const contentLines = lines.slice(fromLine, toLine + 1);
    const segments = [];
    let currentBuf = "";
    let startLine = fromLine;
    for (let i = 0; i < contentLines.length; i++) {
      const line = contentLines[i];
      if (line.trim() === "") {
        if (currentBuf.trim() !== "") {
          segments.push({
            rawText: currentBuf.trim(),
            normalizedText: normalizeTextForCompare(currentBuf),
            startLine,
            endLine: fromLine + i - 1
          });
          currentBuf = "";
        }
        startLine = fromLine + i + 1;
      } else {
        currentBuf += (currentBuf ? "\n" : "") + line;
      }
    }
    if (currentBuf.trim() !== "") {
      segments.push({
        rawText: currentBuf.trim(),
        normalizedText: normalizeTextForCompare(currentBuf),
        startLine,
        endLine: toLine
      });
    }
    return { rawContent: contentLines.join("\n"), segments };
  }
  /**
   * 计算两段标题正文内容的差异（扁平化双向映射版）。
   * 返回 { result, summary }，供 diff-modal 渲染。
   */
  static computeDiff(leftContent, rightContent, leftFile, rightFile, leftHeading, rightHeading, similarity, opts, leftOffset = 0, rightOffset = 0) {
    const ignoreWs = opts?.ignoreWhitespace ?? false;
    const leftClean = buildCleanMapping(leftContent, ignoreWs);
    const rightClean = buildCleanMapping(rightContent, ignoreWs);
    if (leftClean.clean.length > MAX_FLAT_CHARS || rightClean.clean.length > MAX_FLAT_CHARS) {
      return _DiffEngine.computeDiffLineBased(
        leftContent,
        rightContent,
        leftFile,
        rightFile,
        leftHeading,
        rightHeading,
        similarity,
        leftOffset,
        rightOffset
      );
    }
    const leftNorm = normalizeTextForCompare(leftContent);
    const rightNorm = normalizeTextForCompare(rightContent);
    const { normalizedSimilarity, structuralDiff } = computeNormalizedSimilarity(
      leftNorm,
      rightNorm
    );
    const blockResult = _DiffEngine.tryBlockBasedDiff(
      leftContent,
      rightContent,
      leftFile,
      rightFile,
      leftHeading,
      rightHeading,
      similarity,
      normalizedSimilarity,
      leftOffset,
      rightOffset
    );
    if (blockResult)
      return blockResult;
    const changes = diffChars(leftClean.clean, rightClean.clean);
    const rows = [];
    let lp = 0;
    let rp = 0;
    for (const c of changes) {
      const len = c.value.length;
      if (!c.added && !c.removed) {
        if (len > 0) {
          const Ls = leftClean.map[lp];
          const Le = leftClean.map[lp + len - 1] + 1;
          const Rs = rightClean.map[rp];
          const Re = rightClean.map[rp + len - 1] + 1;
          const L = splitRangeToLines(leftContent, Ls, Le);
          const R = splitRangeToLines(rightContent, Rs, Re);
          const n = Math.max(L.length, R.length);
          for (let k = 0; k < n; k++) {
            const lt = k < L.length ? L[k].text : "";
            const ln = k < L.length ? L[k].lineNum + leftOffset : void 0;
            const rt = k < R.length ? R[k].text : "";
            const rn = k < R.length ? R[k].lineNum + rightOffset : void 0;
            rows.push({
              left: {
                type: lt === "" ? "empty" : "unchanged",
                content: lt,
                leftLineNum: ln,
                chunks: lt ? [{ type: "unchanged", content: lt }] : [],
                paragraphFoldable: structuralDiff
              },
              right: {
                type: rt === "" ? "empty" : "unchanged",
                content: rt,
                rightLineNum: rn,
                chunks: rt ? [{ type: "unchanged", content: rt }] : [],
                paragraphFoldable: structuralDiff
              }
            });
          }
        }
        lp += len;
        rp += len;
      } else if (c.removed) {
        if (len > 0) {
          const Ls = leftClean.map[lp];
          const Le = leftClean.map[lp + len - 1] + 1;
          for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
            rows.push({
              left: {
                type: "removed",
                content: ln.text,
                leftLineNum: ln.lineNum + leftOffset,
                chunks: [{ type: "removed", content: ln.text }]
              },
              right: { type: "empty", content: "" }
            });
          }
        }
        lp += len;
      } else {
        if (len > 0) {
          const Rs = rightClean.map[rp];
          const Re = rightClean.map[rp + len - 1] + 1;
          for (const rn of splitRangeToLines(rightContent, Rs, Re)) {
            rows.push({
              left: { type: "empty", content: "" },
              right: {
                type: "added",
                content: rn.text,
                rightLineNum: rn.lineNum + rightOffset,
                chunks: [{ type: "added", content: rn.text }]
              }
            });
          }
        }
        rp += len;
      }
    }
    collapseBlankRunRows(rows);
    collapsePurePunctuationDiff(rows);
    addInlineCharDiffs(rows);
    markFoldableBlocks(rows, structuralDiff);
    return _DiffEngine.assembleResult(
      rows,
      leftContent.split("\n").length,
      rightContent.split("\n").length,
      { leftFile, rightFile, leftHeading, rightHeading, similarity, normalizedSimilarity, structuralDiff, leftOffset, rightOffset }
    );
  }
  /* ============================================================
     乱序兼容（受控版）：段落块级乱序匹配
     ------------------------------------------------------------
     当两端文字几乎一致、但段落顺序被打乱时，字符级 diff 会把
     "整段移动" 误判为大量增删。此处改为按段落（空行切分）做
     乱序一一配对：能配对上的段落视为 unchanged（按左端顺序对齐），
     左端独有段落标 removed、右端独有段落标 added。
     触发条件保守（高相似度 + 高段落匹配率），普通文档完全走原路径。
     ============================================================ */
  /** 按空行将正文切分为段落片段（丢弃纯空行，startLine 为内容内 0-based） */
  static splitIntoSegments(content) {
    const lines = content.split("\n");
    const segments = [];
    let currentBuf = "";
    let startLine = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") {
        if (currentBuf.trim() !== "") {
          segments.push({
            rawText: currentBuf.trim(),
            normalizedText: normalizeTextForCompare(currentBuf),
            startLine,
            endLine: i - 1
          });
          currentBuf = "";
        }
        startLine = i + 1;
      } else {
        currentBuf += (currentBuf ? "\n" : "") + line;
      }
    }
    if (currentBuf.trim() !== "") {
      segments.push({
        rawText: currentBuf.trim(),
        normalizedText: normalizeTextForCompare(currentBuf),
        startLine,
        endLine: lines.length - 1
      });
    }
    return segments;
  }
  /** 段落乱序配对：按 left 顺序返回 {l,r} 索引对（每对 normalized 相同，优先 raw 也相同） */
  static pairSegments(leftSegs, rightSegs) {
    const rUsed = new Array(rightSegs.length).fill(false);
    const pairs = [];
    for (let i = 0; i < leftSegs.length; i++) {
      let best = -1;
      for (let j = 0; j < rightSegs.length; j++) {
        if (rUsed[j])
          continue;
        if (rightSegs[j].normalizedText === leftSegs[i].normalizedText) {
          if (best === -1)
            best = j;
          else if (rightSegs[j].rawText === leftSegs[i].rawText)
            best = j;
        }
      }
      if (best !== -1) {
        rUsed[best] = true;
        pairs.push({ l: i, r: best });
      }
    }
    return pairs;
  }
  /**
   * 尝试块级乱序匹配；不满足触发条件时返回 null（调用方继续走原字符流路径）。
   */
  static tryBlockBasedDiff(leftContent, rightContent, leftFile, rightFile, leftHeading, rightHeading, similarity, normalizedSimilarity, leftOffset, rightOffset) {
    const leftSegs = _DiffEngine.splitIntoSegments(leftContent);
    const rightSegs = _DiffEngine.splitIntoSegments(rightContent);
    if (leftSegs.length < 2 || rightSegs.length < 2)
      return null;
    const pairs = _DiffEngine.pairSegments(leftSegs, rightSegs);
    const matched = pairs.length;
    const total = Math.max(leftSegs.length, rightSegs.length);
    const matchRate = total === 0 ? 0 : matched / total;
    const pure = matched === leftSegs.length && matched === rightSegs.length;
    const exactMatches = pairs.filter(
      (p) => leftSegs[p.l].normalizedText === rightSegs[p.r].normalizedText
    );
    const matchedRawChars = exactMatches.reduce(
      (sum, p) => sum + leftSegs[p.l].rawText.length,
      0
    );
    const hasPartialOverlap = exactMatches.length >= 2 && matchedRawChars >= 200;
    if (!pure && !(matchRate >= 0.8 && normalizedSimilarity >= 0.85) && !hasPartialOverlap) {
      return null;
    }
    const usedR = new Set(pairs.map((p) => p.r));
    const rows = [];
    for (const p of pairs) {
      const lSeg = leftSegs[p.l];
      const rSeg = rightSegs[p.r];
      const lLins = lSeg.rawText.split("\n");
      const rLins = rSeg.rawText.split("\n");
      const n = Math.max(lLins.length, rLins.length);
      for (let k = 0; k < n; k++) {
        const lt = k < lLins.length ? lLins[k] : "";
        const rt = k < rLins.length ? rLins[k] : "";
        rows.push({
          left: {
            type: lt === "" ? "empty" : "unchanged",
            content: lt,
            leftLineNum: k < lLins.length ? lSeg.startLine + leftOffset + k : void 0,
            chunks: lt ? [{ type: "unchanged", content: lt }] : []
          },
          right: {
            type: rt === "" ? "empty" : "unchanged",
            content: rt,
            rightLineNum: k < rLins.length ? rSeg.startLine + rightOffset + k : void 0,
            chunks: rt ? [{ type: "unchanged", content: rt }] : []
          }
        });
      }
    }
    for (let i = 0; i < leftSegs.length; i++) {
      if (pairs.some((p) => p.l === i))
        continue;
      const seg = leftSegs[i];
      for (const lt of seg.rawText.split("\n")) {
        rows.push({
          left: {
            type: "removed",
            content: lt,
            leftLineNum: seg.startLine + leftOffset,
            chunks: [{ type: "removed", content: lt }]
          },
          right: { type: "empty", content: "" }
        });
      }
    }
    for (let j = 0; j < rightSegs.length; j++) {
      if (usedR.has(j))
        continue;
      const seg = rightSegs[j];
      for (const rt of seg.rawText.split("\n")) {
        rows.push({
          left: { type: "empty", content: "" },
          right: {
            type: "added",
            content: rt,
            rightLineNum: seg.startLine + rightOffset,
            chunks: [{ type: "added", content: rt }]
          }
        });
      }
    }
    const structuralDiff = true;
    markFoldableBlocks(rows, structuralDiff);
    return _DiffEngine.assembleResult(
      rows,
      leftContent.split("\n").length,
      rightContent.split("\n").length,
      {
        leftFile,
        rightFile,
        leftHeading,
        rightHeading,
        similarity,
        normalizedSimilarity,
        structuralDiff,
        leftOffset,
        rightOffset
      }
    );
  }
  /** 统一收尾：统计并构造 DiffResult / DiffSummary（字符流、行级回退、块级共用） */
  static assembleResult(rows, leftLineCount, rightLineCount, ctx) {
    let addedLines = 0;
    let removedLines = 0;
    let unchangedLines = 0;
    let modifiedCount = 0;
    for (const row of rows) {
      if (row.left.type === "removed")
        removedLines++;
      else if (row.right.type === "added")
        addedLines++;
      else
        unchangedLines++;
      if (rowHasCharDiff(row))
        modifiedCount++;
    }
    const result = {
      rows,
      structuralDiff: ctx.structuralDiff,
      similarity: ctx.similarity,
      normalizedSimilarity: ctx.normalizedSimilarity,
      leftFile: ctx.leftFile,
      rightFile: ctx.rightFile,
      leftHeading: ctx.leftHeading,
      rightHeading: ctx.rightHeading,
      leftContentOffset: ctx.leftOffset,
      rightContentOffset: ctx.rightOffset
    };
    const summary = {
      totalLeftLines: leftLineCount,
      totalRightLines: rightLineCount,
      addedLines,
      removedLines,
      unchangedLines,
      modifiedLines: modifiedCount,
      normalizedSimilarity: ctx.normalizedSimilarity,
      structuralDiff: ctx.structuralDiff
    };
    return { result, summary };
  }
  /**
   * 行级对齐回退实现（超大文本时调用，保留旧有行为）。
   */
  static computeDiffLineBased(leftContent, rightContent, leftFile, rightFile, leftHeading, rightHeading, similarity, leftOffset = 0, rightOffset = 0) {
    const leftLines = leftContent.split("\n");
    const rightLines = rightContent.split("\n");
    const leftNorm = normalizeTextForCompare(leftContent);
    const rightNorm = normalizeTextForCompare(rightContent);
    const { normalizedSimilarity, structuralDiff } = computeNormalizedSimilarity(
      leftNorm,
      rightNorm
    );
    const lineChanges = diffLines(leftContent, rightContent);
    const rows = [];
    let li = 0;
    let ri = 0;
    const splitLinesKeeping = (value) => {
      let t = value;
      if (t.endsWith("\n"))
        t = t.slice(0, -1);
      return t.split("\n");
    };
    for (const change of lineChanges) {
      const parts = splitLinesKeeping(change.value);
      if (change.added) {
        for (const l of parts) {
          rows.push({
            left: { type: "empty", content: "" },
            right: {
              type: "added",
              content: l,
              rightLineNum: ri + 1 + rightOffset,
              chunks: [{ type: "added", content: l }]
            }
          });
          ri++;
        }
      } else if (change.removed) {
        for (const l of parts) {
          rows.push({
            left: {
              type: "removed",
              content: l,
              leftLineNum: li + 1 + leftOffset,
              chunks: [{ type: "removed", content: l }]
            },
            right: { type: "empty", content: "" }
          });
          li++;
        }
      } else {
        for (const l of parts) {
          rows.push({
            left: { type: "unchanged", content: l, leftLineNum: li + 1 + leftOffset },
            right: {
              type: "unchanged",
              content: l,
              rightLineNum: ri + 1 + rightOffset
            }
          });
          li++;
          ri++;
        }
      }
    }
    addInlineCharDiffs(rows);
    markFoldableBlocks(rows, structuralDiff);
    return _DiffEngine.assembleResult(
      rows,
      leftLines.length,
      rightLines.length,
      { leftFile, rightFile, leftHeading, rightHeading, similarity, normalizedSimilarity, structuralDiff, leftOffset, rightOffset }
    );
  }
  /**
   * 生成合并预览：以左侧内容为基准，将右侧独有（added）行插入对应位置。
   * 已改用扁平化双向映射，可正确处理跨段落的重复内容。
   */
  static generateMergedPreview(leftContent, rightContent, _leftFile, _rightFile, opts, leftOffset = 0, rightOffset = 0) {
    const ignoreWs = opts?.ignoreWhitespace ?? false;
    const a = buildCleanMapping(leftContent, ignoreWs);
    const b = buildCleanMapping(rightContent, ignoreWs);
    if (a.clean.length > MAX_FLAT_CHARS || b.clean.length > MAX_FLAT_CHARS) {
      return _DiffEngine.generateMergedPreviewLineBased(
        leftContent,
        rightContent,
        leftOffset,
        rightOffset
      );
    }
    const changes = diffChars(a.clean, b.clean);
    const lines = [];
    let lp = 0;
    let rp = 0;
    for (const c of changes) {
      const len = c.value.length;
      if (!c.added && !c.removed) {
        if (len > 0) {
          const Ls = a.map[lp];
          const Le = a.map[lp + len - 1] + 1;
          for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
            lines.push({
              type: "same",
              text: ln.text,
              sourceLineNum: ln.lineNum + leftOffset,
              sourceSide: "left"
            });
          }
        }
        lp += len;
        rp += len;
      } else if (c.removed) {
        if (len > 0) {
          const Ls = a.map[lp];
          const Le = a.map[lp + len - 1] + 1;
          for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
            lines.push({
              type: "same",
              text: ln.text,
              sourceLineNum: ln.lineNum + leftOffset,
              sourceSide: "left"
            });
          }
        }
        lp += len;
      } else {
        if (len > 0) {
          const Rs = b.map[rp];
          const Re = b.map[rp + len - 1] + 1;
          for (const rn of splitRangeToLines(rightContent, Rs, Re)) {
            lines.push({
              type: "added",
              text: rn.text,
              sourceLineNum: rn.lineNum + rightOffset,
              sourceSide: "right"
            });
          }
        }
        rp += len;
      }
    }
    for (let idx = 0; idx < lines.length; idx++) {
      const l = lines[idx];
      if (l.type !== "added")
        continue;
      const lNorm = normalizeTextForCompare(l.text);
      if (lNorm === "")
        continue;
      for (let s = Math.max(0, idx - 2); s <= Math.min(lines.length - 1, idx + 2); s++) {
        const cand = lines[s];
        if ((cand.type === "same" || cand.type === "removed") && cand.sourceSide === "left" && normalizeTextForCompare(cand.text) === lNorm) {
          l.type = "same";
          l.sourceSide = "left";
          l.sourceLineNum = cand.sourceLineNum;
          break;
        }
      }
    }
    if (lines.length > 2) {
      const merged = [];
      let i = 0;
      while (i < lines.length) {
        const cur = lines[i];
        if (cur.type === "same" && cur.text === "") {
          let j = i;
          while (j < lines.length && lines[j].type === "same" && lines[j].text === "")
            j++;
          merged.push(cur);
          i = j;
        } else {
          merged.push(cur);
          i++;
        }
      }
      lines.length = 0;
      lines.push(...merged);
    }
    let addedCount = 0;
    let removedCount = 0;
    let sameCount = 0;
    for (const l of lines) {
      if (l.type === "added")
        addedCount++;
      else if (l.type === "removed")
        removedCount++;
      else
        sameCount++;
    }
    const leftNorm = normalizeTextForCompare(leftContent);
    const rightNorm = normalizeTextForCompare(rightContent);
    const { normalizedSimilarity } = computeNormalizedSimilarity(
      leftNorm,
      rightNorm
    );
    return {
      lines,
      stats: {
        addedCount,
        removedCount,
        sameCount,
        similarity: normalizedSimilarity
      }
    };
  }
  /** 合并预览的行级回退实现 */
  static generateMergedPreviewLineBased(leftContent, rightContent, leftOffset = 0, rightOffset = 0) {
    const changes = diffLines(leftContent, rightContent);
    const lines = [];
    let li = 0;
    let ri = 0;
    const splitLinesKeeping = (value) => {
      let t = value;
      if (t.endsWith("\n"))
        t = t.slice(0, -1);
      return t.split("\n");
    };
    for (const change of changes) {
      const parts = splitLinesKeeping(change.value);
      if (change.added) {
        for (const l of parts) {
          lines.push({
            type: "added",
            text: l,
            sourceLineNum: ri + 1 + rightOffset,
            sourceSide: "right"
          });
          ri++;
        }
      } else if (change.removed) {
        for (const l of parts) {
          lines.push({
            type: "same",
            text: l,
            sourceLineNum: li + 1 + leftOffset,
            sourceSide: "left"
          });
          li++;
        }
      } else {
        for (const l of parts) {
          lines.push({
            type: "same",
            text: l,
            sourceLineNum: li + 1 + leftOffset,
            sourceSide: "left"
          });
          li++;
          ri++;
        }
      }
    }
    for (let idx = 0; idx < lines.length; idx++) {
      const l = lines[idx];
      if (l.type !== "added")
        continue;
      const lNorm = normalizeTextForCompare(l.text);
      if (lNorm === "")
        continue;
      for (let s = Math.max(0, idx - 2); s <= Math.min(lines.length - 1, idx + 2); s++) {
        const cand = lines[s];
        if ((cand.type === "same" || cand.type === "removed") && cand.sourceSide === "left" && normalizeTextForCompare(cand.text) === lNorm) {
          l.type = "same";
          l.sourceSide = "left";
          l.sourceLineNum = cand.sourceLineNum;
          break;
        }
      }
    }
    if (lines.length > 2) {
      const merged = [];
      let i = 0;
      while (i < lines.length) {
        const cur = lines[i];
        if (cur.type === "same" && cur.text === "") {
          let j = i;
          while (j < lines.length && lines[j].type === "same" && lines[j].text === "")
            j++;
          merged.push(cur);
          i = j;
        } else {
          merged.push(cur);
          i++;
        }
      }
      lines.length = 0;
      lines.push(...merged);
    }
    let addedCount = 0;
    let removedCount = 0;
    let sameCount = 0;
    for (const l of lines) {
      if (l.type === "added")
        addedCount++;
      else if (l.type === "removed")
        removedCount++;
      else
        sameCount++;
    }
    const leftNorm = normalizeTextForCompare(leftContent);
    const rightNorm = normalizeTextForCompare(rightContent);
    const { normalizedSimilarity } = computeNormalizedSimilarity(
      leftNorm,
      rightNorm
    );
    return {
      lines,
      stats: {
        addedCount,
        removedCount,
        sameCount,
        similarity: normalizedSimilarity
      }
    };
  }
  /**
   * [渲染层 API] 计算两段文本的内容重叠区间（原始文本绝对偏移，闭开区间 [start, end)）。
   * 可直接用于编辑器 setDecorations / offsetToPos 做"保留排版的重复高亮"。
   * 返回的 leftRanges / rightRanges 为扁平匹配块，已自动跨段落（忽略换行）。
   */
  static computeContentOverlap(left, right, opts) {
    const ignoreWs = opts?.ignoreWhitespace ?? false;
    const a = buildCleanMapping(left, ignoreWs);
    const b = buildCleanMapping(right, ignoreWs);
    const leftRanges = [];
    const rightRanges = [];
    if (a.clean.length === 0 || b.clean.length === 0) {
      return { leftRanges, rightRanges };
    }
    const changes = diffChars(a.clean, b.clean);
    let lp = 0;
    let rp = 0;
    for (const c of changes) {
      const len = c.value.length;
      if (!c.added && !c.removed) {
        if (len > 0) {
          leftRanges.push([a.map[lp], a.map[lp + len - 1] + 1]);
          rightRanges.push([b.map[rp], b.map[rp + len - 1] + 1]);
        }
        lp += len;
        rp += len;
      } else if (c.removed) {
        lp += len;
      } else {
        rp += len;
      }
    }
    return { leftRanges, rightRanges };
  }
};

// 大纲重复检测/src/diff-modal.ts
var import_obsidian4 = require("obsidian");
var diffReadCache = /* @__PURE__ */ new Map();
var DIFF_READ_TTL = 1e4;
async function readFileCached(app, file) {
  const stat = file.stat;
  const key = file.path;
  const hit = diffReadCache.get(key);
  const now = Date.now();
  if (hit && hit.mtime === stat.mtime && now - hit.ts < DIFF_READ_TTL) {
    return hit.content;
  }
  const content = await app.vault.read(file);
  diffReadCache.set(key, { mtime: stat.mtime, content, ts: now });
  if (diffReadCache.size > 20) {
    for (const [k, v] of diffReadCache) {
      if (now - v.ts >= DIFF_READ_TTL)
        diffReadCache.delete(k);
    }
  }
  return content;
}
var DiffModal = class _DiffModal extends import_obsidian4.Modal {
  constructor(app, pluginRef, diffResult, summary, allTargets = [], onMerge, localHeading, localFile, allHeadingInfos) {
    super(app);
    this.mergePreviewContainer = null;
    this.diffContainerEl = null;
    this.currentIndex = 0;
    this.allTargets = [];
    this.onMergeCallback = null;
    /** 直接模式：绕过光标，直接传入左侧（本地）标题引用 */
    this.localHeadingInfo = null;
    this.localFile = null;
    /** 所有相关标题信息（用于合并预览） */
    this.allHeadingInfos = [];
    /** 显示模式 */
    this.displayMode = "all_highlighted";
    /** 布局：并排（side）或单栏统一（unified，移动端默认，无需左右并排） */
    this.viewLayout = import_obsidian4.Platform.isMobile ? "unified" : "side";
    /** 折叠状态：key = 行索引 */
    this.foldedBlocks = /* @__PURE__ */ new Set();
    this.pluginRef = pluginRef;
    this.diffResult = diffResult;
    this.diffSummary = summary;
    this.allTargets = allTargets;
    this.onMergeCallback = onMerge ?? null;
    this.localHeadingInfo = localHeading ?? null;
    this.localFile = localFile ?? null;
    this.allHeadingInfos = allHeadingInfos ?? [];
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("diff-modal");
    this.modalEl.addClass("diff-modal-root");
    try {
      if (this.diffResult?.structuralDiff) {
        this.renderStructuralBanner(contentEl);
      }
      const titleBar = contentEl.createDiv({ cls: "diff-modal-titlebar" });
      const infoCards = titleBar.createDiv({ cls: "diff-info-cards" });
      const leftCard = infoCards.createDiv({ cls: "diff-info-card diff-info-card-left" });
      leftCard.createSpan({ text: "\u6765\u6E90\u6587\u6863", cls: "diff-card-label" });
      leftCard.createDiv({ text: this.diffResult.leftFile, cls: "diff-card-file" });
      leftCard.createDiv({ text: this.diffResult.leftHeading, cls: "diff-card-heading" });
      leftCard.createDiv({ text: `\u6B63\u6587 ${this.diffSummary.totalLeftLines} \u884C`, cls: "diff-card-count" });
      const rightCard = infoCards.createDiv({ cls: "diff-info-card diff-info-card-right" });
      rightCard.createSpan({ text: "\u76EE\u6807\u6587\u6863", cls: "diff-card-label" });
      rightCard.createDiv({ text: this.diffResult.rightFile, cls: "diff-card-file" });
      rightCard.createDiv({ text: this.diffResult.rightHeading, cls: "diff-card-heading" });
      rightCard.createDiv({ text: `\u6B63\u6587 ${this.diffSummary.totalRightLines} \u884C`, cls: "diff-card-count" });
      const simBadges = titleBar.createDiv({ cls: "diff-sim-badges" });
      const simBadge = simBadges.createDiv({
        cls: `diff-similarity-badge diff-sim-title-badge ${this.diffResult.similarity >= 0.8 ? "sim-high" : this.diffResult.similarity >= 0.5 ? "sim-medium" : "sim-low"}`
      });
      simBadge.createSpan({
        text: `\u6807\u9898\u76F8\u4F3C\u5EA6: ${(this.diffResult.similarity * 100).toFixed(1)}%`
      });
      const titleThreshold = this.pluginRef?.settings?.similarityThreshold ?? 0.8;
      simBadge.setAttribute(
        "title",
        `\u4E24\u4E2A\u6807\u9898\u6587\u672C\u7684\u76F8\u4F3C\u7A0B\u5EA6\uFF08Dice \u7CFB\u6570\uFF09\u3002
\u5F53\u524D\u201C\u76F8\u4F3C\u6807\u9898\u201D\u5224\u5B9A\u9608\u503C\uFF1A\u2265 ${(titleThreshold * 100).toFixed(0)}%\uFF0C\u8FBE\u5230\u5373\u89C6\u4E3A\u76F8\u4F3C\u91CD\u590D\u6807\u9898\u3002
\u989C\u8272\u5206\u7EA7\uFF1A\u7EFF \u2265 80%\uFF5C\u6A59 \u2265 50%\uFF5C\u7EA2 < 50%\u3002`
      );
      const bodySim = this.diffResult.normalizedSimilarity;
      if (bodySim !== void 0) {
        const bodyBadge = simBadges.createDiv({
          cls: `diff-similarity-badge diff-body-similarity-badge sim-body-badge ${bodySim >= 0.8 ? "sim-high" : bodySim >= 0.5 ? "sim-medium" : "sim-low"}`
        });
        bodyBadge.createSpan({
          text: `\u5B57\u7B26\u5339\u914D\u5EA6: ${(bodySim * 100).toFixed(1)}%`
        });
        bodyBadge.setAttribute(
          "title",
          `\u4E24\u4E2A\u6807\u9898\u4E0B\u6B63\u6587\u7684\u6587\u672C\u5339\u914D\u7A0B\u5EA6\uFF08\u53BB\u7A7A\u767D/\u6362\u884C\u5F52\u4E00\u5316\u540E\u7684\u5B57\u7B26\u91CD\u5408\u7387\uFF0C\u57FA\u4E8E diff \u5B57\u7B26\u7EA7 LCS\uFF09\u3002
\u5B57\u7B26\u5339\u914D\u5EA6\u8D8A\u9AD8\uFF0C\u8BF4\u660E\u4E24\u6BB5\u6B63\u6587\u8D8A\u63A5\u8FD1\uFF1B
\u5F53\u6807\u9898\u4E0D\u540C\u4F46\u6B63\u6587\u5339\u914D\u5EA6\u5F88\u9AD8\u65F6\uFF0C\u591A\u4E3A\u201C\u6BB5\u843D\u62C6\u5206/\u5408\u5E76\u65B9\u5F0F\u4E0D\u540C\u201D\u7684\u8FD1\u91CD\u590D\u3002
\u989C\u8272\u5206\u7EA7\uFF1A\u7EFF \u2265 80%\uFF5C\u6A59 \u2265 50%\uFF5C\u7EA2 < 50%\u3002`
        );
        simBadges.createSpan({ cls: "diff-body-dupe-count diff-body-dupe-loading", text: "\u91CD\u590D\u5B57\u6570\uFF1A\u8BA1\u7B97\u4E2D\u2026" });
      }
      const collapseBtn = titleBar.createEl("button", {
        cls: "diff-collapse-btn",
        text: "\u25BE"
        // ▾ 展开中，点击收起
      });
      collapseBtn.setAttribute("aria-label", "\u6298\u53E0/\u5C55\u5F00\u9876\u90E8\u4FE1\u606F");
      collapseBtn.setAttribute("title", "\u6298\u53E0\u9876\u90E8\u4FE1\u606F\uFF08\u6587\u6863\u5361\u7247\u4E0E\u76F8\u4F3C\u5EA6\uFF09\uFF0C\u817E\u51FA\u66F4\u591A\u7A7A\u95F4\u663E\u793A diff");
      let topCollapsed = false;
      collapseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        topCollapsed = !topCollapsed;
        contentEl.classList.toggle("diff-top-collapsed", topCollapsed);
        collapseBtn.textContent = topCollapsed ? "\u25B8" : "\u25BE";
        collapseBtn.setAttribute("title", topCollapsed ? "\u5C55\u5F00\u9876\u90E8\u4FE1\u606F" : "\u6298\u53E0\u9876\u90E8\u4FE1\u606F\uFF08\u6587\u6863\u5361\u7247\u4E0E\u76F8\u4F3C\u5EA6\uFF09\uFF0C\u817E\u51FA\u66F4\u591A\u7A7A\u95F4\u663E\u793A diff");
      });
      const toolbar = contentEl.createDiv({ cls: "diff-toolbar" });
      const modeGroup = toolbar.createDiv({ cls: "diff-mode-group" });
      modeGroup.createSpan({ text: "\u89C6\u56FE\uFF1A", cls: "diff-mode-label" });
      const btnDiffsOnly = modeGroup.createEl("button", {
        cls: `diff-mode-btn ${this.displayMode === "diffs_only" ? "active" : ""}`,
        text: "\u4EC5\u5DEE\u5F02"
      });
      btnDiffsOnly.addEventListener("click", () => {
        this.displayMode = "diffs_only";
        this.updateModeButtons();
        this.renderCurrentView();
      });
      const btnAllHighlight = modeGroup.createEl("button", {
        cls: `diff-mode-btn ${this.displayMode === "all_highlighted" ? "active" : ""}`,
        text: "\u5168\u90E8\u9AD8\u4EAE"
      });
      btnAllHighlight.addEventListener("click", () => {
        this.displayMode = "all_highlighted";
        this.updateModeButtons();
        this.renderCurrentView();
      });
      if (this.allHeadingInfos.length >= 2) {
        const btnMergePreview = modeGroup.createEl("button", {
          cls: `diff-mode-btn ${this.displayMode === "merge_preview" ? "active" : ""}`,
          text: "\u5408\u5E76\u9884\u89C8"
        });
        btnMergePreview.addEventListener("click", () => {
          this.displayMode = "merge_preview";
          this.updateModeButtons();
          this.renderCurrentView();
        });
      }
      const statGroup = toolbar.createDiv({ cls: "diff-stat-group" });
      const statParts = [];
      statParts.push(`\uFF0B${this.diffSummary.addedLines} \u884C`);
      statParts.push(`\u2212${this.diffSummary.removedLines} \u884C`);
      statParts.push(`\u25CB${this.diffSummary.unchangedLines} \u884C`);
      if (this.diffSummary.modifiedLines && this.diffSummary.modifiedLines > 0) {
        statParts.push(`~${this.diffSummary.modifiedLines} \u7EC6\u5FAE\u5DEE\u5F02`);
      }
      if (this.diffSummary.normalizedSimilarity !== void 0) {
        statParts.push(`| \u5185\u5BB9\u76F8\u4F3C\u5EA6: ${(this.diffSummary.normalizedSimilarity * 100).toFixed(0)}%`);
      }
      const statSpan = statGroup.createSpan({
        text: statParts.join("  "),
        cls: "diff-stat-text"
      });
      if (this.diffSummary.normalizedSimilarity !== void 0) {
        statSpan.setAttribute(
          "title",
          `\u4E24\u6BB5\u6807\u9898\u6B63\u6587\u7684\u6587\u672C\u5339\u914D\u7A0B\u5EA6\uFF08\u53BB\u7A7A\u767D/\u6362\u884C\u5F52\u4E00\u5316\u540E\u7684\u5B57\u7B26\u91CD\u5408\u7387\uFF09\u3002
\u5185\u5BB9\u76F8\u4F3C\u5EA6\u8D8A\u9AD8\uFF0C\u8BF4\u660E\u4E24\u4E2A\u6807\u9898\u4E0B\u7684\u6B63\u6587\u8D8A\u63A5\u8FD1\uFF1B
\u5F53\u6807\u9898\u4E0D\u540C\u4F46\u5185\u5BB9\u76F8\u4F3C\u5EA6\u5F88\u9AD8\u65F6\uFF0C\u4F1A\u63D0\u793A\u201C\u6BB5\u843D\u7ED3\u6784\u5DEE\u5F02\u201D\u3002`
        );
      }
      const helpBtn = toolbar.createEl("button", {
        cls: "diff-toolbar-btn diff-help-btn",
        text: "\u24D8 \u76F8\u4F3C\u5EA6\u8BF4\u660E"
      });
      helpBtn.addEventListener("click", () => {
        this.toggleSimilarityHelp(contentEl, titleThreshold);
      });
      const layoutBtn = toolbar.createEl("button", {
        cls: "diff-toolbar-btn diff-layout-toggle",
        text: "\u4E0A\u4E0B\u6392\u5217"
      });
      layoutBtn.addEventListener("click", () => {
        if (!this.diffContainerEl)
          return;
        const stacked = this.diffContainerEl.classList.toggle("is-stacked");
        layoutBtn.textContent = stacked ? "\u5DE6\u53F3\u5E76\u6392" : "\u4E0A\u4E0B\u6392\u5217";
      });
      const fullscreenBtn = toolbar.createEl("button", {
        cls: "diff-toolbar-btn diff-fullscreen-toggle",
        text: "\u26F6 \u5168\u5C4F"
      });
      fullscreenBtn.setAttribute(
        "title",
        "\u5168\u5C4F diff \u533A\u57DF\uFF08\u9690\u85CF\u6587\u6863\u5361\u7247\u4E0E\u5E95\u90E8\u6309\u94AE\uFF0C\u628A\u7A7A\u95F4\u8BA9\u7ED9\u5B9E\u9645 diff \u5185\u5BB9\uFF09"
      );
      fullscreenBtn.addEventListener("click", () => {
        const fs = contentEl.classList.toggle("diff-diff-area-fullscreen");
        fullscreenBtn.textContent = fs ? "\u26F6 \u9000\u51FA\u5168\u5C4F" : "\u26F6 \u5168\u5C4F";
        fullscreenBtn.setAttribute(
          "title",
          fs ? "\u9000\u51FA\u5168\u5C4F diff \u533A\u57DF" : "\u5168\u5C4F diff \u533A\u57DF\uFF08\u9690\u85CF\u6587\u6863\u5361\u7247\u4E0E\u5E95\u90E8\u6309\u94AE\uFF0C\u628A\u7A7A\u95F4\u8BA9\u7ED9\u5B9E\u9645 diff \u5185\u5BB9\uFF09"
        );
      });
      const closeBtn = toolbar.createEl("button", {
        cls: "diff-toolbar-btn diff-toolbar-close",
        text: "\u2715 \u5173\u95ED"
      });
      closeBtn.setAttribute("title", "\u5173\u95ED\u5DEE\u5F02\u5BF9\u6BD4\u5F39\u7A97");
      closeBtn.addEventListener("click", () => this.close());
      const viewBtn = toolbar.createEl("button", {
        cls: "diff-toolbar-btn diff-view-toggle",
        text: this.viewLayout === "unified" ? "\u2630 \u5E76\u6392" : "\u25A4 \u7EDF\u4E00"
      });
      viewBtn.addEventListener("click", () => {
        this.viewLayout = this.viewLayout === "unified" ? "side" : "unified";
        viewBtn.textContent = this.viewLayout === "unified" ? "\u2630 \u5E76\u6392" : "\u25A4 \u7EDF\u4E00";
        this.renderCurrentView();
      });
      const diffContainer = contentEl.createDiv({ cls: "diff-container" });
      this.diffContainerEl = diffContainer;
      this.leftContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-left" });
      this.rightContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-right" });
      this.mergePreviewContainer = diffContainer.createDiv({ cls: "diff-merge-preview" });
      this.mergePreviewContainer.style.display = "none";
      this.unifiedContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-unified" });
      this.unifiedContainer.style.display = "none";
      this.renderCurrentView();
      void this.refreshCardCounts();
      this.setupScrollSync();
      const buttonBar = contentEl.createDiv({ cls: "diff-modal-buttons" });
      if (this.allTargets.length > 1) {
        const navDiv = buttonBar.createDiv({ cls: "diff-nav-buttons" });
        new import_obsidian4.Setting(navDiv).addButton((btn) => {
          btn.setButtonText("\u25C0 \u4E0A\u4E00\u4E2A").onClick(() => this.navigateTarget(-1));
        });
        navDiv.createSpan({
          text: ` ${this.currentIndex + 1} / ${this.allTargets.length} `,
          cls: "diff-nav-label"
        });
        new import_obsidian4.Setting(navDiv).addButton((btn) => {
          btn.setButtonText("\u4E0B\u4E00\u4E2A \u25B6").onClick(() => this.navigateTarget(1));
        });
      }
      new import_obsidian4.Setting(buttonBar).addButton((btn) => {
        btn.setButtonText("\u5408\u5E76\u53BB\u91CD").setCta().onClick(() => {
          this.close();
          if (this.onMergeCallback) {
            this.onMergeCallback();
          }
        });
      });
      new import_obsidian4.Setting(buttonBar).addButton((btn) => {
        btn.setButtonText("\u5173\u95ED").onClick(() => this.close());
      });
    } catch (e) {
      console.error("DiffModal render error:", e);
      contentEl.empty();
      contentEl.createDiv({ cls: "diff-error-fallback" }, (el) => {
        el.createEl("h3", { text: "\u5DEE\u5F02\u5BF9\u6BD4\u52A0\u8F7D\u5931\u8D25" });
        el.createEl("p", {
          text: e instanceof Error ? e.message : "\u672A\u77E5\u9519\u8BEF\uFF0C\u8BF7\u67E5\u770B\u63A7\u5236\u53F0\u83B7\u53D6\u8BE6\u7EC6\u4FE1\u606F\u3002"
        });
        el.createEl("pre", {
          text: e instanceof Error ? e.stack ?? "" : String(e),
          cls: "diff-error-detail"
        });
      });
    }
  }
  /** 渲染当前激活的视图 */
  renderCurrentView() {
    if (this.displayMode === "merge_preview") {
      this.leftContainer.style.display = "none";
      this.rightContainer.style.display = "none";
      this.unifiedContainer.style.display = "none";
      this.diffContainerEl.style.display = "flex";
      this.mergePreviewContainer.style.display = "block";
      this.renderMergePreview();
      return;
    }
    this.mergePreviewContainer.style.display = "none";
    this.diffContainerEl.style.display = "flex";
    if (this.viewLayout === "unified") {
      this.leftContainer.style.display = "none";
      this.rightContainer.style.display = "none";
      this.unifiedContainer.style.display = "block";
      this.renderUnifiedDiff();
    } else {
      this.unifiedContainer.style.display = "none";
      this.leftContainer.style.display = "block";
      this.rightContainer.style.display = "block";
      this.renderDiff();
    }
  }
  updateModeButtons() {
    const buttons = this.contentEl.querySelectorAll(".diff-mode-btn");
    buttons.forEach((btn) => {
      btn.toggleClass(
        "active",
        btn.textContent === "\u4EC5\u5DEE\u5F02" && this.displayMode === "diffs_only" || btn.textContent === "\u5168\u90E8\u9AD8\u4EAE" && this.displayMode === "all_highlighted" || btn.textContent === "\u5408\u5E76\u9884\u89C8" && this.displayMode === "merge_preview"
      );
    });
  }
  /**
   * 展开/收起「相似度说明」浮层，解释标题相似度与内容相似度的含义、判定阈值与颜色分级。
   */
  toggleSimilarityHelp(container, titleThreshold) {
    const existing = container.querySelector(".diff-similarity-help");
    if (existing) {
      existing.remove();
      return;
    }
    const hasContentSim = this.diffSummary.normalizedSimilarity !== void 0;
    const contentSimPct = hasContentSim ? (this.diffSummary.normalizedSimilarity * 100).toFixed(0) : "\u2014";
    const help = container.createDiv({ cls: "diff-similarity-help" });
    help.createEl("div", {
      cls: "diff-similarity-help-title",
      text: "\u76F8\u4F3C\u5EA6\u8BF4\u660E"
    });
    const list = help.createEl("ul", { cls: "diff-similarity-help-list" });
    list.createEl("li", {}, (li) => {
      li.createSpan({ cls: "diff-help-term", text: "\u6807\u9898\u76F8\u4F3C\u5EA6\uFF1A" });
      li.createSpan({
        text: `\u4E24\u4E2A\u6807\u9898\u6587\u672C\u7684\u76F8\u4F3C\u7A0B\u5EA6\uFF08Dice \u7CFB\u6570\uFF09\u3002\u5F53\u524D\u300C\u76F8\u4F3C\u6807\u9898\u300D\u5224\u5B9A\u9608\u503C\u4E3A \u2265 ${(titleThreshold * 100).toFixed(0)}%\uFF0C\u8FBE\u5230\u5373\u89C6\u4E3A\u76F8\u4F3C\u91CD\u590D\u6807\u9898\u3002`
      });
    });
    list.createEl("li", {}, (li) => {
      li.createSpan({ cls: "diff-help-term", text: "\u6B63\u6587\u76F8\u4F3C\u5EA6\uFF1A" });
      li.createSpan({
        text: `\u4E24\u6BB5\u6807\u9898\u6B63\u6587\u7684\u6587\u672C\u5339\u914D\u7A0B\u5EA6\uFF08\u5F53\u524D ${contentSimPct}%\uFF09\u3002\u8D8A\u9AD8\u8BF4\u660E\u6B63\u6587\u8D8A\u63A5\u8FD1\uFF1B\u6807\u9898\u4E0D\u540C\u4F46\u6B63\u6587\u5F88\u9AD8\u65F6\u4F1A\u63D0\u793A\u300C\u6BB5\u843D\u7ED3\u6784\u5DEE\u5F02\u300D\u3002`
      });
    });
    const legend = help.createEl("div", { cls: "diff-similarity-help-legend" });
    legend.createSpan({ text: "\u989C\u8272\u5206\u7EA7\uFF1A" });
    const high = legend.createSpan({ cls: "diff-help-chip sim-high", text: "\u7EFF \u2265 80%" });
    const med = legend.createSpan({ cls: "diff-help-chip sim-medium", text: "\u6A59 \u2265 50%" });
    const low = legend.createSpan({ cls: "diff-help-chip sim-low", text: "\u7EA2 < 50%" });
    help.createEl("div", {
      cls: "diff-similarity-help-tip",
      text: "\u63D0\u793A\uFF1A\u5224\u5B9A\u9608\u503C\u53EF\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u8C03\u6574\uFF08\u76F8\u4F3C\u5EA6\u68C0\u6D4B\u9608\u503C\uFF09\u3002"
    });
  }
  /**
   * 渲染段落结构差异提示横幅。
   * 当行级 diff 全是 added/removed，但去换行归一化后内容实际相同时显示。
   * @param container - 父容器
   * @param insertBeforeEl - 可选：插入到该元素之前（用于导航切换时重新插入到顶部）
   */
  renderStructuralBanner(container, insertBeforeEl) {
    const banner = container.createDiv({ cls: "diff-structural-banner" });
    const icon = banner.createSpan({ cls: "diff-structural-banner-icon" });
    icon.setText("\u{1F50D}");
    const body = banner.createDiv({ cls: "diff-structural-banner-body" });
    body.createEl("strong", {
      text: "\u6BB5\u843D\u7ED3\u6784\u5DEE\u5F02",
      cls: "diff-structural-banner-title"
    });
    const simPct = this.diffResult.normalizedSimilarity !== void 0 ? (this.diffResult.normalizedSimilarity * 100).toFixed(0) : "?";
    body.createSpan({
      text: `\u5185\u5BB9\u5B9E\u9645\u76F8\u540C\uFF08\u5B57\u7B26\u5339\u914D\u5EA6 ${simPct}%\uFF09\uFF0C\u4EC5\u6BB5\u843D\u62C6\u5206/\u5408\u5E76\u65B9\u5F0F\u4E0D\u540C\u3002\u5EFA\u8BAE\u4F7F\u7528\u300C\u5168\u90E8\u9AD8\u4EAE\u300D\u6A21\u5F0F\u67E5\u770B\u5B8C\u6574\u5185\u5BB9\u3002`,
      cls: "diff-structural-banner-desc"
    });
    const switchBtn = banner.createEl("button", {
      text: "\u5207\u6362\u5168\u90E8\u9AD8\u4EAE",
      cls: "diff-structural-banner-btn"
    });
    switchBtn.addEventListener("click", () => {
      this.displayMode = "all_highlighted";
      this.updateModeButtons();
      this.renderCurrentView();
    });
    if (insertBeforeEl && banner.parentElement) {
      banner.parentElement.insertBefore(banner, insertBeforeEl);
    }
  }
  setupScrollSync() {
    let syncing = false;
    this.leftContainer.addEventListener("scroll", () => {
      if (syncing || this.diffContainerEl?.classList.contains("is-stacked"))
        return;
      syncing = true;
      this.rightContainer.scrollTop = this.leftContainer.scrollTop;
      requestAnimationFrame(() => {
        syncing = false;
      });
    });
    this.rightContainer.addEventListener("scroll", () => {
      if (syncing || this.diffContainerEl?.classList.contains("is-stacked"))
        return;
      syncing = true;
      this.leftContainer.scrollTop = this.rightContainer.scrollTop;
      requestAnimationFrame(() => {
        syncing = false;
      });
    });
  }
  // ===== 渲染核心：Diff 视图 =====
  /** 仅差异模式下，该行是否可隐藏（完全未变 或 段落级近似重复） */
  isRowHideable(row) {
    if (this.displayMode !== "diffs_only")
      return false;
    if (row.left.type === "removed" || row.right.type === "added")
      return false;
    const isUnchanged = row.left.type === "unchanged" && row.right.type === "unchanged";
    if (isUnchanged && !this.rowHasCharDiff(row))
      return true;
    if (row.left.paragraphFoldable && row.right.paragraphFoldable)
      return true;
    return false;
  }
  renderDiff() {
    this.leftContainer.empty();
    this.rightContainer.empty();
    if (!this.diffResult || !Array.isArray(this.diffResult.rows)) {
      const errMsg = this.leftContainer.createDiv({ cls: "diff-error-inline" });
      errMsg.createSpan({ text: "\u26A0 \u5DEE\u5F02\u6570\u636E\u65E0\u6548\u6216\u4E3A\u7A7A" });
      return;
    }
    const rows = this.diffResult.rows;
    const MIN_FOLD_RUN = 2;
    let i = 0;
    while (i < rows.length) {
      const row = rows[i];
      if (this.isRowHideable(row)) {
        let j = i;
        while (j < rows.length && this.isRowHideable(rows[j]))
          j++;
        const count = j - i;
        const isPara = !!(rows[i].left.paragraphFoldable && rows[i].right.paragraphFoldable);
        if (count >= MIN_FOLD_RUN) {
          const expanded = this.foldedBlocks.has(i);
          this.renderFoldPlaceholder(i, count, isPara);
          if (expanded) {
            for (let k = i; k < j; k++) {
              this.renderLinePair(this.leftContainer, this.rightContainer, rows[k], k);
            }
          }
          i = j;
          continue;
        }
      }
      this.renderLinePair(this.leftContainer, this.rightContainer, row, i);
      i++;
    }
    requestAnimationFrame(() => this.bindLineClickHandlers());
  }
  /**
   * 渲染单栏统一 diff（移动端默认）：一个可滚动栏内同时展示两份文档，
   * 删除行标红（−）、新增行标绿（+）、相同行中性（行号）、细微差异标橙（≈）。
   */
  renderUnifiedDiff() {
    this.unifiedContainer.empty();
    if (!this.diffResult || !Array.isArray(this.diffResult.rows)) {
      this.unifiedContainer.createDiv({ cls: "diff-error-inline" }).createSpan({ text: "\u26A0 \u5DEE\u5F02\u6570\u636E\u65E0\u6548\u6216\u4E3A\u7A7A" });
      return;
    }
    const rows = this.diffResult.rows;
    const MIN_FOLD_RUN = 2;
    let i = 0;
    while (i < rows.length) {
      const row = rows[i];
      if (this.isRowHideable(row)) {
        let j = i;
        while (j < rows.length && this.isRowHideable(rows[j]))
          j++;
        const count = j - i;
        const isPara = !!(rows[i].left.paragraphFoldable && rows[i].right.paragraphFoldable);
        if (count >= MIN_FOLD_RUN) {
          const expanded = this.foldedBlocks.has(i);
          this.renderUnifiedFoldPlaceholder(i, count, isPara);
          if (expanded) {
            for (let k = i; k < j; k++) {
              this.emitUnifiedRow(rows[k], k);
            }
          }
          i = j;
          continue;
        }
      }
      this.emitUnifiedRow(row, i);
      i++;
    }
    requestAnimationFrame(() => this.bindLineClickHandlers());
  }
  /** 把一行 diff（可能含左/右两侧）展开为统一视图中的一行或多行 */
  emitUnifiedRow(row, index) {
    const L = row.left;
    const R = row.right;
    const isSame = L.type === "unchanged" && R.type === "unchanged";
    const hasChar = this.rowHasCharDiff(row);
    if (isSame) {
      if (hasChar) {
        this.renderUnifiedLine(L, "left", "modified", index);
        this.renderUnifiedLine(R, "right", "modified", index);
      } else {
        this.renderUnifiedLine(L, "left", "same", index);
      }
      return;
    }
    if (L.type === "removed" && R.type === "empty") {
      this.renderUnifiedLine(L, "left", "removed", index);
      return;
    }
    if (L.type === "empty" && R.type === "added") {
      this.renderUnifiedLine(R, "right", "added", index);
      return;
    }
    if (L.type === "removed" && R.type === "added") {
      this.renderUnifiedLine(L, "left", "removed", index);
      this.renderUnifiedLine(R, "right", "added", index);
      return;
    }
    if (L.type === "added" && R.type === "removed") {
      this.renderUnifiedLine(L, "left", "added", index);
      this.renderUnifiedLine(R, "right", "removed", index);
      return;
    }
    if (L.type !== "empty") {
      this.renderUnifiedLine(L, "left", L.type === "removed" ? "removed" : L.type === "added" ? "added" : "same", index);
    }
    if (R.type !== "empty") {
      this.renderUnifiedLine(R, "right", R.type === "added" ? "added" : R.type === "removed" ? "removed" : "same", index);
    }
  }
  /** 渲染统一视图中的单行，支持字符级高亮 + 点击跳转 */
  renderUnifiedLine(line, side, kind, _index) {
    if (line.type === "empty")
      return;
    const lineEl = this.unifiedContainer.createDiv({ cls: `diff-line diff-line-unified diff-line-${kind}` });
    const gutter = lineEl.createSpan({ cls: "diff-unified-gutter" });
    if (kind === "removed")
      gutter.setText("\u2212");
    else if (kind === "added")
      gutter.setText("+");
    else if (kind === "modified")
      gutter.setText("\u2248");
    else {
      const num = side === "left" ? line.leftLineNum : line.rightLineNum;
      gutter.setText(num !== void 0 ? String(num) : "");
    }
    const contentSpan = lineEl.createSpan({ cls: "diff-line-content" });
    const filePath = side === "left" ? this.diffResult.leftFile : this.diffResult.rightFile;
    const lineNum = side === "left" ? line.leftLineNum : line.rightLineNum;
    if (filePath && lineNum !== void 0) {
      contentSpan.dataset.diffFilePath = filePath;
      contentSpan.dataset.diffLine = String(lineNum);
      contentSpan.setAttribute("title", `${filePath} \u7B2C ${lineNum} \u884C \u2014 \u70B9\u51FB\u8DF3\u8F6C`);
    }
    const hasCharDiff = line.chunks && line.chunks.some((c) => c.type === "added" || c.type === "removed");
    if (hasCharDiff) {
      for (const chunk of line.chunks) {
        const span = contentSpan.createSpan({ cls: `diff-chunk diff-chunk-${chunk.type}` });
        span.setText(chunk.content);
      }
    } else {
      contentSpan.setText(line.content);
    }
  }
  /** 统一视图的折叠占位（单行，可点击展开/折叠） */
  renderUnifiedFoldPlaceholder(startIndex, hiddenCount, isParaFold) {
    const isFolded = this.foldedBlocks.has(startIndex);
    const paraCls = isParaFold ? " diff-fold-para-placeholder" : "";
    const line = this.unifiedContainer.createDiv({
      cls: `diff-line diff-line-unified diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`
    });
    const label = isFolded ? isParaFold ? `\u25BE \u5DF2\u5C55\u5F00 ${hiddenCount} \u884C\u8FD1\u4F3C\u91CD\u590D\u6BB5\u843D\uFF08\u70B9\u51FB\u6298\u53E0\uFF09` : `\u25BE \u5DF2\u5C55\u5F00 ${hiddenCount} \u884C\u76F8\u540C\u5185\u5BB9\uFF08\u70B9\u51FB\u6298\u53E0\uFF09` : isParaFold ? `\u25B8 \u5DF2\u9690\u85CF ${hiddenCount} \u884C\u8FD1\u4F3C\u91CD\u590D\u6BB5\u843D\uFF08\u70B9\u51FB\u5C55\u5F00\uFF09` : `\u25B8 \u5DF2\u9690\u85CF ${hiddenCount} \u884C\u76F8\u540C\u5185\u5BB9\uFF08\u70B9\u51FB\u5C55\u5F00\uFF09`;
    line.createSpan({ text: label, cls: "diff-fold-text" });
    const toggleFn = () => {
      if (isFolded)
        this.foldedBlocks.delete(startIndex);
      else
        this.foldedBlocks.add(startIndex);
      this.renderUnifiedDiff();
    };
    line.addEventListener("click", toggleFn);
  }
  /**
   * 判断一行是否存在字符级差异（用于 diffs_only 模式决定是否显示）
   */
  rowHasCharDiff(row) {
    const checkChunks = (chunks) => {
      if (!chunks)
        return false;
      return chunks.some((c) => c.type === "added" || c.type === "removed");
    };
    return checkChunks(row.left.chunks) || checkChunks(row.right.chunks);
  }
  /**
   * 判断段落级近似重复区域中的字符差异是否"显著"
   *
   * 在高度相似段落中，只有差异占比超过阈值的行才值得单独展示。
   * 阈值：差异字符数占该行总有效字符数的比例 > 15%
   */
  isSignificantCharDiff(row) {
    const THRESHOLD = 0.15;
    const checkSide = (line) => {
      if (!line.chunks || line.content.length === 0)
        return false;
      let diffChars2 = 0;
      let totalChars = 0;
      for (const chunk of line.chunks) {
        totalChars += chunk.content.length;
        if (chunk.type === "added" || chunk.type === "removed") {
          diffChars2 += chunk.content.length;
        }
      }
      if (totalChars === 0)
        totalChars = line.content.length;
      return totalChars > 0 && diffChars2 / totalChars > THRESHOLD;
    };
    return checkSide(row.left) || checkSide(row.right);
  }
  static {
    /** 各来源固定配色（按来源下标循环取用） */
    this.SOURCE_COLORS = [
      "#3b82f6",
      "#22c55e",
      "#f59e0b",
      "#ec4899",
      "#8b5cf6",
      "#14b8a6",
      "#ef4444",
      "#eab308"
    ];
  }
  getSourceColor(index) {
    return _DiffModal.SOURCE_COLORS[index % _DiffModal.SOURCE_COLORS.length];
  }
  /**
   * 渲染合并预览 — 直接调用真实的 N 路合并（与实际"合并去重"导出同一算法），
   * 保证"预览所见即导出所得"。并按来源为每行着色：无色 = 所有来源共有，
   * 彩色 = 仅该来源独有（即差异），肉眼即可分辨合并结果。
   */
  async renderMergePreview() {
    if (!this.mergePreviewContainer)
      return;
    const container = this.mergePreviewContainer;
    container.empty();
    if (this.allHeadingInfos.length < 2) {
      container.createEl("div", {
        cls: "diff-merge-empty",
        text: "\u4EC5\u68C0\u6D4B\u5230 1 \u4E2A\u6765\u6E90\uFF0C\u65E0\u9700\u5408\u5E76\u3002"
      });
      return;
    }
    const header = container.createDiv({ cls: "diff-merge-header" });
    header.createEl("span", {
      text: "\u{1F4CB} \u5408\u5E76\u9884\u89C8\uFF08\u5BFC\u51FA\u5C06\u751F\u6210\u4EE5\u4E0A\u6765\u6E90\u7684\u53BB\u91CD\u5408\u5E76\u6587\u4EF6\uFF1B\u5F69\u8272 = \u4EC5\u8BE5\u6765\u6E90\u72EC\u6709\u5185\u5BB9\uFF09",
      cls: "diff-merge-header-title"
    });
    const list = container.createEl("ul", { cls: "diff-merge-sources" });
    for (const info of this.allHeadingInfos) {
      list.createEl("li", { text: `${info.filePath}  \u203A  ${info.original}` });
    }
    const loading = container.createEl("div", {
      cls: "diff-merge-loading",
      text: "\u6B63\u5728\u751F\u6210\u5408\u5E76\u9884\u89C8\u2026"
    });
    try {
      const exporter = this.pluginRef?.mergeExporter;
      if (!exporter?.buildMergePreview) {
        loading.remove();
        container.createEl("div", {
          cls: "diff-merge-empty",
          text: "\u5408\u5E76\u5668\u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u751F\u6210\u9884\u89C8\u3002"
        });
        return;
      }
      const preview = await exporter.buildMergePreview(
        this.allHeadingInfos[0],
        this.allHeadingInfos
      );
      loading.remove();
      if (!preview) {
        container.createEl("div", {
          cls: "diff-merge-empty",
          text: "\u6570\u636E\u6E90\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u751F\u6210\u9884\u89C8\u3002"
        });
        return;
      }
      const headerText = container.createEl("pre", { cls: "diff-merge-header-text" });
      headerText.textContent = preview.headerText;
      this.renderMergeLegend(container, preview.sources, preview.baseIndex);
      this.renderMergeSummary(container, preview);
      const body = container.createEl("div", { cls: "diff-merge-body" });
      for (const seg of preview.segments) {
        if (seg.kind === "label") {
          const metaLine = body.createDiv({ cls: "diff-merged-line diff-merged-meta" });
          metaLine.createSpan({ cls: "diff-merged-text", text: seg.text });
          continue;
        }
        const lineEl = body.createDiv({ cls: "diff-merged-line" });
        if (seg.kind === "consensus") {
          lineEl.addClass("diff-merged-same");
        } else if (seg.kind === "conflict") {
          const color = this.getSourceColor(seg.source);
          lineEl.addClass("diff-merged-conflict");
          lineEl.style.borderLeftColor = color;
          lineEl.style.background = color + "2e";
        } else {
          const color = this.getSourceColor(seg.source);
          lineEl.addClass("diff-merged-unique");
          lineEl.style.borderLeftColor = color;
          lineEl.style.background = color + "1f";
        }
        lineEl.createSpan({ cls: "diff-merged-text", text: seg.text });
      }
    } catch (e) {
      loading.remove();
      container.createEl("div", {
        cls: "diff-merge-empty",
        text: `\u9884\u89C8\u751F\u6210\u5931\u8D25\uFF1A${e instanceof Error ? e.message : String(e)}`
      });
    }
  }
  /** 渲染来源配色图例 */
  renderMergeLegend(container, sources, baseIndex) {
    const legend = container.createEl("div", { cls: "diff-merge-legend" });
    legend.createSpan({ text: "\u56FE\u4F8B\uFF1A", cls: "diff-merge-legend-label" });
    sources.forEach((src, idx) => {
      const item = legend.createSpan({ cls: "diff-merge-legend-item" });
      const swatch = item.createSpan({ cls: "diff-merge-swatch" });
      swatch.style.background = this.getSourceColor(idx);
      const name = idx === baseIndex ? `\uFF08\u57FA\u51C6\uFF09${src.heading || src.filePath}` : src.heading || src.filePath;
      item.createSpan({ text: name });
    });
    const note = legend.createSpan({ cls: "diff-merge-legend-note" });
    note.setText("\uFF5C \u65E0\u8272 = \u6240\u6709\u6765\u6E90\u5171\u6709\uFF1B\u5F69\u8272 = \u4EC5\u8BE5\u6765\u6E90\u72EC\u6709\uFF08\u5373\u5DEE\u5F02\uFF09\uFF1B\u7EA2\u6846 = \u8DE8\u6765\u6E90\u51B2\u7A81");
  }
  /** #5 智能合并：渲染合并摘要条（来源数/共识行/各来源独有行/冲突块） */
  renderMergeSummary(container, preview) {
    const s = preview.summary;
    const bar = container.createEl("div", { cls: "diff-merge-summary" });
    const baseName = preview.sources[s.baseIndex]?.heading || preview.sources[s.baseIndex]?.filePath || "\u2014";
    const parts = [
      `\u6765\u6E90 ${s.totalSources} \u4E2A`,
      `\u57FA\u51C6\u300A${baseName}\u300B`,
      `\u5171\u8BC6 ${s.consensusLines} \u884C`
    ];
    s.uniqueLinesBySource.forEach((cnt, idx) => {
      if (idx === s.baseIndex)
        return;
      if (cnt > 0) {
        const nm = preview.sources[idx]?.heading || preview.sources[idx]?.filePath || `#${idx}`;
        parts.push(`\u300A${nm}\u300B\u72EC\u6709 ${cnt} \u884C`);
      }
    });
    if (s.conflictBlocks > 0)
      parts.push(`\u26A0\uFE0F \u51B2\u7A81 ${s.conflictBlocks} \u5904`);
    bar.setText(parts.join("\u3000|\u3000"));
  }
  /**
   * 渲染折叠占位行（"… 已折叠 N 行未变更内容 [展开]"）
   * @param isParaFold - 是否为段落级近似重复折叠
   */
  renderFoldPlaceholder(startIndex, hiddenCount, isParaFold = false) {
    const isFolded = this.foldedBlocks.has(startIndex);
    const paraCls = isParaFold ? " diff-fold-para-placeholder" : "";
    const leftLine = this.leftContainer.createDiv({
      cls: `diff-line diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`
    });
    const rightLine = this.rightContainer.createDiv({
      cls: `diff-line diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`
    });
    const label = isFolded ? isParaFold ? `\u25BE \u5DF2\u5C55\u5F00 ${hiddenCount} \u884C\u8FD1\u4F3C\u91CD\u590D\u6BB5\u843D\uFF08\u70B9\u51FB\u6298\u53E0\uFF09` : `\u25BE \u5DF2\u5C55\u5F00 ${hiddenCount} \u884C\u76F8\u540C\u5185\u5BB9\uFF08\u70B9\u51FB\u6298\u53E0\uFF09` : isParaFold ? `\u25B8 \u5DF2\u9690\u85CF ${hiddenCount} \u884C\u8FD1\u4F3C\u91CD\u590D\u6BB5\u843D\uFF08\u70B9\u51FB\u5C55\u5F00\uFF09` : `\u25B8 \u5DF2\u9690\u85CF ${hiddenCount} \u884C\u76F8\u540C\u5185\u5BB9\uFF08\u70B9\u51FB\u5C55\u5F00\uFF09`;
    leftLine.createSpan({ text: label, cls: "diff-fold-text" });
    rightLine.createSpan({ text: label, cls: "diff-fold-text" });
    const toggleFn = () => {
      if (isFolded) {
        this.foldedBlocks.delete(startIndex);
      } else {
        this.foldedBlocks.add(startIndex);
      }
      this.renderDiff();
    };
    leftLine.addEventListener("click", toggleFn);
    rightLine.addEventListener("click", toggleFn);
  }
  /**
   * 渲染单行差异对（左 + 右）
   */
  renderLinePair(leftPane, rightPane, row, index) {
    this.renderLine(leftPane, row.left, index, "left");
    this.renderLine(rightPane, row.right, index, "right");
  }
  /**
   * 渲染单个 diff 行，支持字符级高亮
   */
  renderLine(container, line, _index, side) {
    const lineEl = container.createDiv({ cls: "diff-line" });
    if (line.type === "empty") {
      lineEl.addClass("diff-line-empty");
      return;
    }
    switch (line.type) {
      case "added":
        lineEl.addClass("diff-line-added");
        break;
      case "removed":
        lineEl.addClass("diff-line-removed");
        break;
      case "unchanged":
        if (line.chunks && line.chunks.some((c) => c.type === "added" || c.type === "removed")) {
          lineEl.addClass("diff-line-modified");
        } else {
          lineEl.addClass("diff-line-unchanged");
        }
        break;
    }
    const numSpan = lineEl.createSpan({ cls: "diff-line-num" });
    const num = side === "left" ? line.leftLineNum : line.rightLineNum;
    numSpan.setText(num !== void 0 ? String(num) : "");
    const contentSpan = lineEl.createSpan({ cls: "diff-line-content" });
    const filePath = side === "left" ? this.diffResult.leftFile : this.diffResult.rightFile;
    const lineNum = side === "left" ? line.leftLineNum : line.rightLineNum;
    if (filePath && lineNum !== void 0) {
      contentSpan.dataset.diffFilePath = filePath;
      contentSpan.dataset.diffLine = String(lineNum);
      contentSpan.setAttribute("title", `${filePath} \u7B2C ${lineNum} \u884C \u2014 \u70B9\u51FB\u8DF3\u8F6C`);
    }
    const hasCharDiff = line.chunks && line.chunks.some((c) => c.type === "added" || c.type === "removed");
    if (hasCharDiff) {
      for (const chunk of line.chunks) {
        const span = contentSpan.createSpan({
          cls: `diff-chunk diff-chunk-${chunk.type}`
        });
        span.setText(chunk.content);
      }
    } else {
      contentSpan.setText(line.content);
    }
  }
  async navigateTarget(direction) {
    const newIndex = this.currentIndex + direction;
    if (newIndex < 0 || newIndex >= this.allTargets.length)
      return;
    this.currentIndex = newIndex;
    const target = this.allTargets[this.currentIndex];
    const remoteContent = await readFileCached(this.app, target.file);
    const remoteHeadingInfo = target.headingInfo;
    const remoteText = DiffEngine.extractHeadingContent(remoteContent, remoteHeadingInfo);
    let localText;
    let localFilePath;
    let localHeading;
    if (this.localHeadingInfo && this.localFile) {
      const localContent = await readFileCached(this.app, this.localFile);
      localText = DiffEngine.extractHeadingContent(localContent, this.localHeadingInfo);
      localFilePath = this.localFile.path;
      localHeading = this.localHeadingInfo.original;
    } else {
      const activeFile = this.app.workspace.getActiveFile();
      if (!activeFile)
        return;
      const localContent = await readFileCached(this.app, activeFile);
      const cursorHeading = this.pluginRef.getCurrentCursorHeading();
      if (!cursorHeading)
        return;
      localText = DiffEngine.extractHeadingContent(localContent, cursorHeading);
      localFilePath = activeFile.path;
      localHeading = cursorHeading.original;
    }
    const { result, summary } = DiffEngine.computeDiff(
      localText,
      remoteText,
      localFilePath,
      target.file.path,
      localHeading,
      remoteHeadingInfo.original,
      target.similarity,
      { ignoreWhitespace: this.pluginRef?.settings?.flatIgnoreWhitespace ?? false }
    );
    this.diffResult = result;
    this.diffSummary = summary;
    this.foldedBlocks.clear();
    const existingBanner = this.contentEl.querySelector(".diff-structural-banner");
    if (existingBanner)
      existingBanner.remove();
    if (result.structuralDiff) {
      const titleBar = this.contentEl.querySelector(".diff-modal-titlebar");
      if (titleBar instanceof HTMLElement) {
        this.renderStructuralBanner(this.contentEl, titleBar);
      }
    }
    const statText = this.contentEl.querySelector(".diff-stat-text");
    if (statText) {
      const parts = [];
      parts.push(`\uFF0B${summary.addedLines} \u884C`);
      parts.push(`\u2212${summary.removedLines} \u884C`);
      parts.push(`\u25CB${summary.unchangedLines} \u884C`);
      if (summary.modifiedLines && summary.modifiedLines > 0) {
        parts.push(`~${summary.modifiedLines} \u7EC6\u5FAE\u5DEE\u5F02`);
      }
      if (summary.normalizedSimilarity !== void 0) {
        parts.push(`| \u5185\u5BB9\u76F8\u4F3C\u5EA6: ${(summary.normalizedSimilarity * 100).toFixed(0)}%`);
      }
      statText.textContent = parts.join("  ");
    }
    const leftPath = this.contentEl.querySelector(".diff-info-card-left .diff-card-file");
    const rightPath = this.contentEl.querySelector(".diff-info-card-right .diff-card-file");
    const leftH = this.contentEl.querySelector(".diff-info-card-left .diff-card-heading");
    const rightH = this.contentEl.querySelector(".diff-info-card-right .diff-card-heading");
    if (leftPath)
      leftPath.textContent = result.leftFile;
    if (rightPath)
      rightPath.textContent = result.rightFile;
    if (leftH)
      leftH.textContent = result.leftHeading;
    if (rightH)
      rightH.textContent = result.rightHeading;
    void this.refreshCardCounts();
    const badge = this.contentEl.querySelector(".diff-sim-title-badge");
    if (badge) {
      const simPct = (result.similarity * 100).toFixed(1);
      const spanEl = badge.querySelector("span");
      if (spanEl)
        spanEl.textContent = `\u6807\u9898\u76F8\u4F3C\u5EA6: ${simPct}%`;
      badge.removeClass("sim-high sim-medium sim-low");
      badge.addClass(result.similarity >= 0.8 ? "sim-high" : result.similarity >= 0.5 ? "sim-medium" : "sim-low");
      const navThreshold = this.pluginRef?.settings?.similarityThreshold ?? 0.8;
      badge.setAttribute(
        "title",
        `\u4E24\u4E2A\u6807\u9898\u6587\u672C\u7684\u76F8\u4F3C\u7A0B\u5EA6\uFF08Dice \u7CFB\u6570\uFF09\u3002
\u5F53\u524D\u201C\u76F8\u4F3C\u6807\u9898\u201D\u5224\u5B9A\u9608\u503C\uFF1A\u2265 ${(navThreshold * 100).toFixed(0)}%\uFF0C\u8FBE\u5230\u5373\u89C6\u4E3A\u76F8\u4F3C\u91CD\u590D\u6807\u9898\u3002
\u989C\u8272\u5206\u7EA7\uFF1A\u7EFF \u2265 80%\uFF5C\u6A59 \u2265 50%\uFF5C\u7EA2 < 50%\u3002`
      );
    }
    this.renderCurrentView();
  }
  /**
   * 计算并更新卡片的“正文字数”——即该大纲标题下正文内容的字数统计，
   * 采用与侧边栏重复大纲一致的中文特征统计（utils.countChineseChars）。
   * 读取文件为异步操作，故本方法异步执行并就地更新 DOM。
   */
  async refreshCardCounts() {
    if (!this.app)
      return;
    let leftInfo = this.localHeadingInfo;
    let leftFile = this.localFile;
    if (!leftInfo || !(leftFile instanceof import_obsidian4.TFile)) {
      const activeFile = this.app.workspace.getActiveFile();
      const cursor = this.pluginRef?.getCurrentCursorHeading();
      if (activeFile instanceof import_obsidian4.TFile && cursor) {
        leftInfo = cursor;
        leftFile = activeFile;
      }
    }
    const target = this.allTargets[this.currentIndex];
    const rightInfo = target?.headingInfo;
    const rightFile = target?.file;
    const leftCount = this.contentEl.querySelector(".diff-info-card-left .diff-card-count");
    const rightCount = this.contentEl.querySelector(".diff-info-card-right .diff-card-count");
    const dupeCountEl = this.contentEl.querySelector(".diff-body-dupe-count");
    const compute = async (info, file) => {
      if (!info || !(file instanceof import_obsidian4.TFile))
        return null;
      try {
        const content = await readFileCached(this.app, file);
        const text = DiffEngine.extractHeadingContent(content, info);
        return {
          chars: countChineseChars(text),
          norm: normalizeTextForCompare(text)
        };
      } catch {
        return null;
      }
    };
    const [l, r] = await Promise.all([
      compute(leftInfo, leftFile),
      compute(rightInfo, rightFile)
    ]);
    if (leftCount)
      leftCount.textContent = `\u6B63\u6587\u5B57\u6570\uFF1A${l ? l.chars : "\u2014"}`;
    if (rightCount)
      rightCount.textContent = `\u6B63\u6587\u5B57\u6570\uFF1A${r ? r.chars : "\u2014"}`;
    let dupe = "\u2014";
    if (l && r) {
      const changes = diffChars(l.norm, r.norm);
      let common = 0;
      for (const p of changes) {
        if (!p.added && !p.removed)
          common += p.value.length;
      }
      dupe = String(common);
    }
    if (dupeCountEl) {
      dupeCountEl.textContent = `\u91CD\u590D\u5B57\u6570\uFF1A${dupe}`;
      dupeCountEl.removeClass("diff-body-dupe-loading");
    }
  }
  /**
   * 绑定 Diff 行点击跳转事件
   * 点击任意行的内容区域 → 打开对应文件并滚动到目标行号
   */
  bindLineClickHandlers() {
    const contentEls = this.contentEl.querySelectorAll(".diff-line-content[data-diff-file-path]");
    contentEls.forEach((el) => {
      const htmlEl = el;
      if (htmlEl.dataset.bound === "true")
        return;
      htmlEl.dataset.bound = "true";
      htmlEl.addEventListener("click", (evt) => {
        evt.stopPropagation();
        evt.preventDefault();
        const filePath = htmlEl.dataset.diffFilePath;
        const lineStr = htmlEl.dataset.diffLine;
        if (!filePath || !lineStr)
          return;
        const targetLine = parseInt(lineStr, 10);
        if (isNaN(targetLine))
          return;
        this.navigateToLine(filePath, targetLine - 1);
      });
      htmlEl.addClass("diff-line-clickable");
    });
  }
  /**
   * 跳转到指定文件的指定行（0-based）
   */
  async navigateToLine(filePath, line) {
    try {
      const abstractFile = this.app.vault.getAbstractFileByPath(filePath);
      if (!(abstractFile instanceof import_obsidian4.TFile)) {
        new import_obsidian4.Notice(`\u65E0\u6CD5\u627E\u5230\u6587\u4EF6\uFF1A${filePath}`);
        return;
      }
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(abstractFile, { active: true, eState: { line } });
      const view = this.app.workspace.getActiveViewOfType(import_obsidian4.MarkdownView);
      if (view) {
        setTimeout(() => {
          try {
            view.editor.setCursor({ line, ch: 0 });
            view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
          } catch (_e) {
          }
        }, 150);
      }
    } catch (e) {
      console.warn("Diff anchor navigation failed:", e);
      new import_obsidian4.Notice(`\u8DF3\u8F6C\u5931\u8D25\uFF1A${filePath}`);
    }
  }
  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
};

// 大纲重复检测/src/merge-exporter.ts
var import_obsidian5 = require("obsidian");

// 大纲重复检测/src/merge-engine.ts
var MergeEngine = class _MergeEngine {
  /**
   * Multi-way merge:
   * 1. Use base source as skeleton
   * 2. For each base line, check if it's common to ALL sources (公共行)
   * 3. Collect unique lines per source and insert them as blocks
   * 4. Remaining unique lines appended at end
   */
  /**
   * 多路合并（基于"锚点对齐"的贪心算法，复杂度 O(总行数)）：
   *  1. 以 base 来源为骨架逐行输出；
   *  2. 任意来源共有的"锚点行"只由 base 输出一次，其余来源对齐跳过；
   *  3. 某来源独有的行，就近插入到对应锚点之后，保持原有顺序；
   *  4. 多来源共享但 base 没有的行，只由最小下标来源输出一次（去重）。
   */
  static merge(sources, options) {
    return _MergeEngine.mergeSegments(sources, options).segments.map((s) => s.text).join("\n");
  }
  /**
   * 多路合并，返回带"来源 / 类型"标注的分段（供预览高亮与导出复用，同一算法）。
   * #5 智能合并：支持 autoPickBase 自动选行数最多的来源为基准，并返回合并摘要。
   */
  static mergeSegments(sources, options) {
    const n = sources.length;
    if (n === 0)
      return { segments: [], summary: { totalSources: 0, baseIndex: 0, consensusLines: 0, uniqueLinesBySource: [], conflictBlocks: 0 } };
    if (n === 1) {
      return {
        segments: sources[0].contentLines.map((t) => ({ text: t, source: 0, kind: "consensus" })),
        summary: { totalSources: 1, baseIndex: 0, consensusLines: sources[0].contentLines.length, uniqueLinesBySource: [0], conflictBlocks: 0 }
      };
    }
    let baseIndex = options.baseIndex;
    if (options.autoPickBase) {
      let best = baseIndex;
      let bestLen = sources[baseIndex].contentLines.length;
      for (let i = 0; i < n; i++) {
        const len = sources[i].contentLines.length;
        if (len > bestLen) {
          bestLen = len;
          best = i;
        }
      }
      baseIndex = best;
    }
    const lines = sources.map((s) => s.contentLines);
    const norm = lines.map((ls) => ls.map((l) => normalizeTextForCompare(l)));
    const occ = /* @__PURE__ */ new Map();
    for (let si = 0; si < n; si++) {
      for (let k = 0; k < norm[si].length; k++) {
        const key = norm[si][k];
        if (key === "")
          continue;
        if (!occ.has(key))
          occ.set(key, /* @__PURE__ */ new Set());
        occ.get(key).add(si);
      }
    }
    const ownersOf = (key) => {
      const s = occ.get(key);
      return s ? [...s] : [];
    };
    const pointers = new Array(n).fill(0);
    const out = [];
    const flushPending = (currentBaseKey) => {
      const collected = [];
      const advance = [];
      for (let si = 0; si < n; si++) {
        if (si === baseIndex)
          continue;
        const local = [];
        let advanced = 0;
        while (pointers[si] < norm[si].length) {
          const key = norm[si][pointers[si]];
          if (key === "") {
            pointers[si]++;
            advanced++;
            continue;
          }
          const owners = ownersOf(key);
          if (owners.includes(baseIndex)) {
            if (key === currentBaseKey) {
              pointers[si]++;
              advanced++;
              continue;
            }
            break;
          }
          const emit = owners.length === 1 || owners.length >= 2 && !owners.includes(baseIndex) && si === Math.min(...owners);
          if (emit) {
            local.push({ si, key, text: lines[si][pointers[si]] });
          }
          pointers[si]++;
          advanced++;
        }
        collected.push(...local);
        advance.push(() => {
        });
      }
      const conflictSources = new Set(collected.map((p) => p.si));
      const isConflict = conflictSources.size >= 2;
      for (const p of collected) {
        out.push({
          text: p.text,
          source: p.si,
          kind: isConflict ? "conflict" : "unique"
        });
      }
    };
    for (let bi = 0; bi < norm[baseIndex].length; bi++) {
      const key = norm[baseIndex][bi];
      const owners = ownersOf(key);
      const isConsensus = key === "" || owners.length === n;
      out.push({
        text: lines[baseIndex][bi],
        source: baseIndex,
        kind: isConsensus ? "consensus" : "unique"
      });
      flushPending(key);
    }
    const tailCollected = [];
    for (let si = 0; si < n; si++) {
      if (si === baseIndex)
        continue;
      while (pointers[si] < norm[si].length) {
        const key = norm[si][pointers[si]];
        if (key === "") {
          pointers[si]++;
          continue;
        }
        const owners = ownersOf(key);
        const emit = owners.length === 1 || owners.length >= 2 && !owners.includes(baseIndex) && si === Math.min(...owners);
        if (emit) {
          tailCollected.push({ si, text: lines[si][pointers[si]] });
        }
        pointers[si]++;
      }
    }
    const tailConflictSources = new Set(tailCollected.map((p) => p.si));
    const tailIsConflict = tailConflictSources.size >= 2;
    for (const p of tailCollected) {
      out.push({
        text: p.text,
        source: p.si,
        kind: tailIsConflict ? "conflict" : "unique"
      });
    }
    const useLabels = options.autoIncludeSourceLabel;
    const result = [];
    let openLabelSource = null;
    const closeLabel = () => {
      if (openLabelSource !== null) {
        result.push({ text: "", source: -1, kind: "label" });
        openLabelSource = null;
      }
    };
    for (const seg of out) {
      if (useLabels && seg.kind === "unique" && seg.source !== baseIndex) {
        if (openLabelSource !== seg.source) {
          closeLabel();
          result.push({
            text: _MergeEngine.makeSourceLabel(sources[seg.source], options.commentStyle),
            source: seg.source,
            kind: "label"
          });
          openLabelSource = seg.source;
        }
        result.push({ text: seg.text, source: seg.source, kind: "unique" });
      } else {
        closeLabel();
        result.push({ text: seg.text, source: seg.source, kind: seg.kind });
      }
    }
    closeLabel();
    const uniqueLinesBySource = new Array(n).fill(0);
    let consensusLines = 0;
    let conflictBlocks = 0;
    let prevConflict = false;
    for (const seg of out) {
      if (seg.kind === "consensus") {
        consensusLines++;
        prevConflict = false;
      } else if (seg.kind === "conflict") {
        uniqueLinesBySource[seg.source]++;
        if (!prevConflict) {
          conflictBlocks++;
          prevConflict = true;
        }
      } else {
        uniqueLinesBySource[seg.source]++;
        prevConflict = false;
      }
    }
    const summary = {
      totalSources: n,
      baseIndex,
      consensusLines,
      uniqueLinesBySource,
      conflictBlocks
    };
    return { segments: result, summary };
  }
  static makeSourceLabel(source, style) {
    const ref = `[[${source.filePath}#${source.heading}]]`;
    const label = `\u4EE5\u4E0B\u5185\u5BB9\u4EC5\u6765\u81EA ${ref}`;
    if (style === "hidden") {
      return `%% ${label} %%`;
    } else {
      return `> [!source]+ \u6765\u81EA ${ref}
> \u4EE5\u4E0B\u5185\u5BB9\u4EC5\u6765\u81EA\u6B64\u6765\u6E90`;
    }
  }
  /**
   * Generate YAML front matter for the merged file.
   */
  static generateFrontMatter(sources) {
    const lines = ["---"];
    lines.push("merged_headings:");
    for (const src of sources) {
      lines.push(`  - file: "${src.filePath}"`);
      lines.push(`    original: "${src.heading.replace(/"/g, '\\"')}"`);
    }
    lines.push("merged_at: " + (/* @__PURE__ */ new Date()).toISOString());
    lines.push("---");
    lines.push("");
    return lines.join("\n");
  }
};

// 大纲重复检测/src/merge-exporter.ts
var MergeExporter = class {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.headingIndex = plugin.headingIndex;
  }
  /**
   * 收集所有来源并触发合并（直接创建文件）
   */
  async mergeHeading(headingInfo, allRelated) {
    const { sources, options, fullContent, coreName } = await this.prepareMerge(headingInfo, allRelated);
    if (!sources || !fullContent)
      return;
    let fileName = `\u5408\u5E76\u5BA1\u6838-${coreName}.md`;
    let counter = 1;
    while (this.app.vault.getAbstractFileByPath(fileName)) {
      fileName = `\u5408\u5E76\u5BA1\u6838-${coreName} (${counter}).md`;
      counter++;
    }
    const newFile = await this.app.vault.create(fileName, fullContent);
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.openFile(newFile);
    new import_obsidian5.Notice(`\u5408\u5E76\u6587\u4EF6\u5DF2\u521B\u5EFA: ${fileName}`);
  }
  /**
   * 合并预览：先展示预览内容，用户确认后再创建文件
   */
  async previewAndMerge(headingInfo, allRelated) {
    const { sources, options, fullContent, coreName } = await this.prepareMerge(headingInfo, allRelated);
    if (!sources || !fullContent)
      return;
    new MergePreviewModal(
      this.app,
      fullContent,
      coreName,
      sources,
      async (editedContent) => {
        let fileName = `\u5408\u5E76\u5BA1\u6838-${coreName}.md`;
        let counter = 1;
        while (this.app.vault.getAbstractFileByPath(fileName)) {
          fileName = `\u5408\u5E76\u5BA1\u6838-${coreName} (${counter}).md`;
          counter++;
        }
        const newFile = await this.app.vault.create(fileName, editedContent);
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(newFile);
        new import_obsidian5.Notice(`\u5408\u5E76\u6587\u4EF6\u5DF2\u521B\u5EFA: ${fileName}`);
      }
    ).open();
  }
  /**
   * 准备合并数据（收集来源 + 执行合并算法）
   */
  async prepareMerge(headingInfo, allRelated) {
    const sources = [];
    for (const related of allRelated) {
      try {
        const file = this.app.vault.getAbstractFileByPath(related.filePath);
        if (!(file instanceof import_obsidian5.TFile))
          continue;
        const content = await this.app.vault.read(file);
        const headingContent = DiffEngine.extractHeadingContent(
          content,
          related
        );
        sources.push({
          filePath: related.filePath,
          heading: related.original,
          contentLines: headingContent.split("\n")
        });
      } catch (e) {
        console.warn(`\u8BFB\u53D6\u5931\u8D25 ${related.filePath}:`, e);
      }
    }
    const coreName = headingInfo.coreTitle.substring(0, 40).replace(/[\\/:*?"<>|]/g, "_");
    if (sources.length < 2) {
      new import_obsidian5.Notice("\u6570\u636E\u6E90\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u5408\u5E76\u3002");
      return {
        sources: null,
        options: null,
        fullContent: null,
        merged: null,
        mergedSegments: [],
        mergeResult: { segments: [], summary: {} },
        headerText: "",
        coreName
      };
    }
    const activeFile = this.app.workspace.getActiveFile();
    let baseIndex = 0;
    if (activeFile) {
      const idx = sources.findIndex((s) => s.filePath === activeFile.path);
      if (idx >= 0)
        baseIndex = idx;
    }
    const options = {
      baseIndex,
      commentStyle: this.plugin.settings.commentStyle ?? "hidden",
      autoIncludeSourceLabel: this.plugin.settings.autoIncludeSourceLabel ?? false,
      baseHeading: headingInfo.original,
      autoPickBase: true
      // #5 智能合并：自动选最全来源为基准
    };
    const mergeResult = MergeEngine.mergeSegments(sources, options);
    const mergedSegments = mergeResult.segments;
    const mergedContent = mergedSegments.map((s) => s.text).join("\n");
    const frontMatter = MergeEngine.generateFrontMatter(sources);
    const headerText = frontMatter + `# \u5408\u5E76\u5185\u5BB9\uFF1A${headingInfo.original}

`;
    const fullContent = headerText + mergedContent;
    return { sources, options, fullContent, merged: mergedContent, mergedSegments, mergeResult, headerText, coreName };
  }
  /**
   * 生成合并预览数据（不写文件）。供 diff 弹窗"合并预览"与合并确认弹窗复用，
   * 保证"预览所见即导出所得"。
   */
  async buildMergePreview(headingInfo, allRelated) {
    const prepared = await this.prepareMerge(headingInfo, allRelated);
    if (!prepared.sources || !prepared.fullContent || !prepared.merged)
      return null;
    return {
      fullContent: prepared.fullContent,
      merged: prepared.merged,
      segments: prepared.mergedSegments,
      summary: prepared.mergeResult.summary,
      headerText: prepared.headerText,
      sources: prepared.sources,
      coreName: prepared.coreName,
      baseIndex: prepared.options.baseIndex
    };
  }
  async showMergeSelector(headingInfo, allRelated) {
    await this.previewAndMerge(headingInfo, allRelated);
  }
};
var MergePreviewModal = class extends import_obsidian5.Modal {
  constructor(app, content, coreName, sources, onConfirm) {
    super(app);
    this.content = content;
    this.coreName = coreName;
    this.sources = sources;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("merge-preview-modal");
    contentEl.createEl("h2", { text: "\u5408\u5E76\u9884\u89C8" });
    contentEl.createEl("p", {
      text: `\u5373\u5C06\u521B\u5EFA\u6587\u4EF6\uFF1A\u5408\u5E76\u5BA1\u6838-${this.coreName}.md`,
      cls: "merge-preview-info"
    });
    if (this.sources.length > 0) {
      const list = contentEl.createEl("ul", { cls: "merge-preview-sources" });
      for (const src of this.sources) {
        list.createEl("li", { text: `${src.filePath}  \u203A  ${src.heading}` });
      }
    }
    contentEl.createEl("p", {
      text: "\u4F60\u53EF\u4EE5\u5728\u4E0B\u65B9\u7F16\u8F91\u5408\u5E76\u7ED3\u679C\uFF0C\u786E\u8BA4\u65E0\u8BEF\u540E\u70B9\u51FB\u300C\u786E\u8BA4\u521B\u5EFA\u300D\u3002\u5E26 %%\u2026%% \u7684\u884C\u662F\u5408\u5E76\u5143\u6570\u636E\uFF0C\u53EF\u5B89\u5168\u5220\u9664\u3002",
      cls: "merge-preview-desc"
    });
    const textarea = contentEl.createEl("textarea", {
      cls: "merge-preview-textarea"
    });
    textarea.value = this.content;
    textarea.rows = 30;
    const btnRow = contentEl.createDiv({ cls: "merge-preview-btns" });
    btnRow.createEl("button", {
      text: "\u590D\u5236"
    }, (btn) => {
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(textarea.value);
          new import_obsidian5.Notice("\u5DF2\u590D\u5236\u5408\u5E76\u5185\u5BB9");
        } catch {
          new import_obsidian5.Notice("\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u62E9\u6587\u672C\u590D\u5236");
        }
      });
    });
    btnRow.createEl("button", {
      text: "\u786E\u8BA4\u521B\u5EFA",
      cls: "mod-cta"
    }, (btn) => {
      btn.addEventListener("click", async () => {
        await this.onConfirm(textarea.value);
        this.close();
      });
    });
    btnRow.createEl("button", {
      text: "\u53D6\u6D88"
    }, (btn) => {
      btn.addEventListener("click", () => this.close());
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};

// 大纲重复检测/src/duplicate-browser-view.ts
var import_obsidian6 = require("obsidian");
var DUP_BROWSER_VIEW_TYPE = "heading-dup-browser";
var DuplicateBrowserView = class extends import_obsidian6.ItemView {
  constructor(leaf, headingIndex, plugin) {
    super(leaf);
    this.refreshTimer = null;
    this.currentFilter = "";
    this.currentSort = "count";
    /** 顶部统计卡片的类型筛选：all / exact / similar / ignored */
    this.activeTypeFilter = "all";
    this.collapsedState = /* @__PURE__ */ new Map();
    this.defaultCollapsed = true;
    this.allCollapsed = false;
    this.contentLengthCache = /* @__PURE__ */ new Map();
    // "filePath::line" -> charCount（跨刷新保留，避免重复读盘）
    /** Section 级别折叠状态：key = "exact" | "similar" */
    this.sectionCollapsed = /* @__PURE__ */ new Map([["exact", false], ["similar", false]]);
    /** 批量勾选：title -> 勾选的 HeadingInfo 数组（组内单个标题） */
    this.checkedMap = /* @__PURE__ */ new Map();
    /** 批量勾选的整组（用于整组忽略）："exact::<title>" 或 "similar::<groupKey>" */
    this.checkedGroups = /* @__PURE__ */ new Set();
    /** 多选模式是否开启（由「多选」按钮触发，默认关闭，复选框隐藏） */
    this.multiselectOn = false;
    /** 批量操作标签 DOM 引用（用于动态更新计数） */
    this.batchLabelEl = null;
    /** 渲染令牌：防止异步渲染竞态（多次 refresh 时只采用最后一次） */
    this.renderToken = 0;
    this.headingIndex = headingIndex;
    this.plugin = plugin;
  }
  getViewType() {
    return DUP_BROWSER_VIEW_TYPE;
  }
  getDisplayText() {
    return "\u91CD\u590D\u5927\u7EB2";
  }
  getIcon() {
    return "search";
  }
  async onOpen() {
    this.refresh();
  }
  refresh() {
    if (this.refreshTimer)
      clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.renderAsync(), 50);
  }
  /** 设置默认折叠状态（由插件主入口调用） */
  setDefaultCollapsed(collapsed) {
    this.defaultCollapsed = collapsed;
  }
  async renderAsync() {
    const myToken = ++this.renderToken;
    const container = this.containerEl.children[1];
    container.empty();
    if (this.multiselectOn)
      container.classList.add("hdd-multiselect");
    const header = container.createDiv({ cls: "hdd-browser-header" });
    header.createEl("h4", { text: "\u{1F4CB} \u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668", cls: "hdd-browser-title" });
    const searchRow = header.createDiv({ cls: "hdd-search-row" });
    const searchInput = searchRow.createEl("input", {
      type: "text",
      placeholder: "\u641C\u7D22\u6807\u9898...",
      cls: "hdd-search-input"
    });
    searchInput.value = this.currentFilter;
    let searchTimer = null;
    searchInput.addEventListener("input", () => {
      if (searchTimer)
        clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        this.currentFilter = searchInput.value;
        this.refresh();
      }, 300);
    });
    if (this.currentFilter) {
      searchRow.createEl("button", {
        text: "\u2715 \u6E05\u9664",
        cls: "hdd-browser-btn"
      }, (btn) => {
        btn.addEventListener("click", () => {
          this.currentFilter = "";
          this.refresh();
        });
      });
    }
    const btnRow = header.createDiv({ cls: "hdd-browser-btnrow" });
    btnRow.createEl("button", {
      text: "\u{1F504} \u5237\u65B0",
      cls: "hdd-browser-btn"
    }, (btn) => {
      btn.addEventListener("click", () => this.refresh());
    });
    btnRow.createEl("button", {
      text: this.currentSort === "count" ? "\u{1F4CA} \u6309\u6570\u91CF\u6392\u5E8F \u2713" : "\u{1F4CA} \u6309\u6570\u91CF\u6392\u5E8F",
      cls: "hdd-browser-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.currentSort = "count";
        this.refresh();
      });
    });
    btnRow.createEl("button", {
      text: this.currentSort === "name" ? "\u{1F524} \u6309\u540D\u79F0\u6392\u5E8F \u2713" : "\u{1F524} \u6309\u540D\u79F0\u6392\u5E8F",
      cls: "hdd-browser-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.currentSort = "name";
        this.refresh();
      });
    });
    btnRow.createEl("button", {
      text: "\u{1F528} \u91CD\u5EFA\u7D22\u5F15",
      cls: "hdd-browser-btn mod-cta"
    }, (btn) => {
      btn.addEventListener("click", async () => {
        btn.setText("\u6B63\u5728\u91CD\u5EFA...");
        btn.disabled = true;
        await this.plugin.rebuildIndex();
        btn.disabled = false;
        btn.setText("\u{1F528} \u91CD\u5EFA\u7D22\u5F15");
        this.refresh();
      });
    });
    const { exactGroups, similarGroups, filteredExactCount, filteredSimilarCount } = this.headingIndex.getDisplayGroups({
      filter: this.currentFilter || void 0,
      sortBy: this.currentSort
    });
    const totalExactDups = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
    const totalSimilarTitles = similarGroups.reduce((s, g) => s + g.size, 0);
    const totalAllHeadings = this.headingIndex.getAllHeadings().length;
    const ignoredCount = this.headingIndex.getIgnoredCount();
    const stats = container.createDiv({ cls: "hdd-browser-stats" });
    const statCards = [
      [`${exactGroups.size}`, `\u5B8C\u5168\u91CD\u590D\u7EC4`, "hdd-stat-exact"],
      [`${similarGroups.length}`, `\u76F8\u4F3C\u6807\u9898\u7EC4`, "hdd-stat-similar"],
      [`${totalAllHeadings}`, `\u5168\u5E93\u6807\u9898`, "hdd-stat-info"],
      [`${ignoredCount}`, `\u5DF2\u5FFD\u7565`, "hdd-stat-ignored"]
    ];
    if (exactGroups.size > 0) {
      const dupRate = (totalExactDups / totalAllHeadings * 100).toFixed(1);
      statCards.push([`${dupRate}%`, `\u91CD\u590D\u7387`, "hdd-stat-info"]);
    }
    const typeOfCard = {
      "\u5B8C\u5168\u91CD\u590D\u7EC4": "exact",
      "\u76F8\u4F3C\u6807\u9898\u7EC4": "similar",
      "\u5DF2\u5FFD\u7565": "ignored"
    };
    for (const [num, label, cls] of statCards) {
      const card = stats.createDiv({ cls: `hdd-stat-card ${cls}` });
      card.createEl("div", { text: num, cls: "hdd-stat-num" });
      card.createEl("div", { text: label, cls: "hdd-stat-label" });
      const mapType = typeOfCard[label];
      if (mapType) {
        card.classList.add("hdd-stat-clickable");
        if (this.activeTypeFilter === mapType) {
          card.classList.add("is-active-filter");
        }
        card.setAttribute("role", "button");
        card.setAttribute("aria-label", `\u6309${label}\u7B5B\u9009`);
        card.addEventListener("click", () => {
          this.activeTypeFilter = this.activeTypeFilter === mapType ? "all" : mapType;
          this.refresh();
        });
      }
    }
    const actionsRow = container.createDiv({ cls: "hdd-browser-btnrow hdd-browser-actionsrow" });
    actionsRow.createEl("button", {
      text: "\u{1F4C4} \u5BFC\u51FA Markdown \u62A5\u544A",
      cls: "hdd-browser-btn",
      attr: { title: "\u5BFC\u51FA\u6240\u6709\u91CD\u590D\u6807\u9898\u4E3A Markdown \u62A5\u544A" }
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.plugin.showAllDuplicates();
      });
    });
    actionsRow.createEl("button", {
      text: "\u{1F310} \u5BFC\u51FA HTML \u62A5\u544A",
      cls: "hdd-browser-btn",
      attr: { title: "\u5BFC\u51FA\u6240\u6709\u91CD\u590D\u6807\u9898\u4E3A HTML \u62A5\u544A\uFF08\u5E26\u6837\u5F0F\uFF09" }
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.plugin.exportHtmlReport();
      });
    });
    this.allCollapsed = false;
    actionsRow.createEl("button", {
      text: "\u229F \u5168\u90E8\u6298\u53E0",
      cls: "hdd-browser-btn",
      attr: { title: "\u4E00\u6B21\u6027\u6298\u53E0\u6216\u5C55\u5F00\u6240\u6709\u91CD\u590D\u7EC4\uFF08\u518D\u6B21\u70B9\u51FB\u5207\u6362\u72B6\u6001\uFF09" }
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.allCollapsed = !this.allCollapsed;
        const groups = container.querySelectorAll(".hdd-dup-group");
        groups.forEach((g) => {
          const header2 = g.querySelector(".hdd-group-header");
          if (header2 instanceof HTMLElement) {
            this.setGroupCollapsed(g, header2, this.allCollapsed);
          }
        });
        btn.textContent = this.allCollapsed ? "\u229E \u5168\u90E8\u5C55\u5F00" : "\u229F \u5168\u90E8\u6298\u53E0";
      });
    });
    this.checkedMap.clear();
    const batchRow = container.createDiv({ cls: "hdd-browser-btnrow hdd-batch-row" });
    this.batchLabelEl = batchRow.createSpan({
      text: "\u2610 \u6279\u91CF\u52FE\u9009\uFF1A",
      cls: "hdd-batch-label"
    });
    batchRow.createEl("button", {
      text: "\u5168\u9009",
      cls: "hdd-browser-btn hdd-batch-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.selectAll(container);
      });
    });
    batchRow.createEl("button", {
      text: "\u53D6\u6D88\u5168\u9009",
      cls: "hdd-browser-btn hdd-batch-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.deselectAll(container);
      });
    });
    batchRow.createEl("button", {
      text: "\u5168\u9009\u7EC4",
      cls: "hdd-browser-btn hdd-batch-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.selectAllGroups(container);
      });
    });
    const multiBtn = batchRow.createEl("button", {
      text: this.multiselectOn ? "\u2713 \u591A\u9009" : "\u591A\u9009",
      cls: "hdd-browser-btn hdd-batch-btn" + (this.multiselectOn ? " is-active" : "")
    });
    multiBtn.addEventListener("click", () => {
      this.multiselectOn = !this.multiselectOn;
      container.classList.toggle("hdd-multiselect", this.multiselectOn);
      multiBtn.textContent = this.multiselectOn ? "\u2713 \u591A\u9009" : "\u591A\u9009";
      multiBtn.classList.toggle("is-active", this.multiselectOn);
    });
    batchRow.createEl("button", {
      text: "\u4E00\u952E\u5408\u5E76\u52FE\u9009",
      cls: "hdd-browser-btn mod-cta hdd-batch-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.batchMergeChecked();
      });
    });
    batchRow.createEl("button", {
      text: "\u4E00\u952E\u5FFD\u7565\u52FE\u9009",
      cls: "hdd-browser-btn hdd-batch-btn"
    }, (btn) => {
      btn.addEventListener("click", () => {
        this.batchIgnoreChecked();
      });
    });
    const allInfos = [];
    for (const [, infos] of exactGroups)
      allInfos.push(...infos);
    await this.preloadContentLengths(allInfos);
    if (myToken !== this.renderToken)
      return;
    if (exactGroups.size === 0 && similarGroups.length === 0) {
      const empty = container.createDiv({ cls: "hdd-browser-empty" });
      if (this.currentFilter) {
        empty.createEl("div", { text: "\u{1F50D}", cls: "hdd-empty-icon" });
        empty.createEl("div", {
          text: `\u6CA1\u6709\u627E\u5230\u5305\u542B"${this.currentFilter}"\u7684\u91CD\u590D\u6807\u9898`,
          cls: "hdd-empty-title"
        });
        empty.createEl("p", {
          text: "\u8BF7\u5C1D\u8BD5\u5176\u4ED6\u641C\u7D22\u8BCD\u6216\u6E05\u9664\u641C\u7D22\u3002",
          cls: "hdd-browser-hint"
        });
      } else {
        empty.createEl("div", { text: "\u2728", cls: "hdd-empty-icon" });
        empty.createEl("div", {
          text: "\u6CA1\u6709\u53D1\u73B0\u91CD\u590D\u6216\u76F8\u4F3C\u7684\u6807\u9898",
          cls: "hdd-empty-title"
        });
        empty.createEl("p", {
          text: "\u5168\u5E93\u6807\u9898\u72B6\u6001\u826F\u597D\uFF0C\u6CA1\u6709\u91CD\u590D\u9879\u3002",
          cls: "hdd-browser-hint"
        });
      }
      if (ignoredCount > 0) {
        empty.createEl("p", {
          text: `\uFF08${ignoredCount} \u4E2A\u6807\u9898\u5DF2\u88AB\u5FFD\u7565\uFF09`,
          cls: "hdd-browser-hint"
        });
      }
      this.renderFooter(container);
      return;
    }
    const scroll = container.createDiv({ cls: "hdd-browser-scroll" });
    const showExact = this.activeTypeFilter === "all" || this.activeTypeFilter === "exact";
    if (exactGroups.size > 0 && showExact) {
      const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-exact" });
      const exactCol = this.sectionCollapsed.get("exact") ?? false;
      const exactToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle", text: exactCol ? "\u25B8" : "\u25BE" });
      sectionTitle.createSpan({ text: `\u{1F534} \u5B8C\u5168\u91CD\u590D (${exactGroups.size} \u7EC4)` });
      if (this.currentFilter) {
        sectionTitle.createSpan({
          text: ` \u2014 \u641C\u7D22: "${this.currentFilter}"`,
          cls: "hdd-filter-tag"
        });
      }
      const exactGroupContainer = scroll.createDiv({ cls: exactCol ? "hdd-section-collapsed" : "" });
      if (exactCol)
        exactGroupContainer.style.display = "none";
      sectionTitle.addEventListener("click", () => {
        const cur = this.sectionCollapsed.get("exact") ?? false;
        const next = !cur;
        this.sectionCollapsed.set("exact", next);
        exactToggle.textContent = next ? "\u25B8" : "\u25BE";
        exactGroupContainer.style.display = next ? "none" : "";
      });
      for (const [title, infos] of exactGroups) {
        this.renderExactGroup(exactGroupContainer, title, infos);
      }
    }
    const showSimilar = this.activeTypeFilter === "all" || this.activeTypeFilter === "similar";
    if (similarGroups.length > 0 && showSimilar) {
      const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-similar" });
      const simCol = this.sectionCollapsed.get("similar") ?? false;
      const simToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle", text: simCol ? "\u25B8" : "\u25BE" });
      sectionTitle.createSpan({ text: `\u{1F7E0} \u76F8\u4F3C\u6807\u9898\u7EC4 (${similarGroups.length} \u7EC4)` });
      const simGroupContainer = scroll.createDiv({ cls: simCol ? "hdd-section-collapsed" : "" });
      if (simCol)
        simGroupContainer.style.display = "none";
      sectionTitle.addEventListener("click", () => {
        const cur = this.sectionCollapsed.get("similar") ?? false;
        const next = !cur;
        this.sectionCollapsed.set("similar", next);
        simToggle.textContent = next ? "\u25B8" : "\u25BE";
        simGroupContainer.style.display = next ? "none" : "";
      });
      for (const group of similarGroups) {
        this.renderSimilarGroup(simGroupContainer, group);
      }
    }
    if (this.activeTypeFilter === "all" || this.activeTypeFilter === "ignored") {
      const ignoredTitles = this.headingIndex.getIgnoredTitles();
      if (ignoredTitles.length > 0 && (this.activeTypeFilter === "ignored" || this.activeTypeFilter === "all")) {
        const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-ignored" });
        const igCol = this.sectionCollapsed.get("ignored") ?? false;
        const igToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle", text: igCol ? "\u25B8" : "\u25BE" });
        sectionTitle.createSpan({ text: `\u26AA \u5DF2\u5FFD\u7565\u6807\u9898 (${ignoredTitles.length})` });
        const igContainer = scroll.createDiv({ cls: igCol ? "hdd-section-collapsed" : "" });
        if (igCol)
          igContainer.style.display = "none";
        sectionTitle.addEventListener("click", () => {
          const cur = this.sectionCollapsed.get("ignored") ?? false;
          const next = !cur;
          this.sectionCollapsed.set("ignored", next);
          igToggle.textContent = next ? "\u25B8" : "\u25BE";
          igContainer.style.display = next ? "none" : "";
        });
        for (const t of ignoredTitles) {
          const row = igContainer.createDiv({ cls: "hdd-ignored-row" });
          row.createSpan({ text: t, cls: "hdd-ignored-title" });
          row.createEl("button", {
            text: "\u6062\u590D",
            cls: "hdd-group-btn"
          }, (btn) => {
            btn.addEventListener("click", async (e) => {
              e.stopPropagation();
              await this.plugin.unignoreHeading(t);
              this.refresh();
            });
          });
        }
      }
    }
    this.renderFooter(container);
  }
  renderExactGroup(parent, title, infos) {
    const group = parent.createDiv({ cls: "hdd-dup-group hdd-exact-group" });
    const groupHeader = group.createDiv({ cls: "hdd-group-header" });
    const groupCb = groupHeader.createEl("input", {
      type: "checkbox",
      cls: "hdd-group-checkbox"
    });
    groupCb.addEventListener("click", (e) => e.stopPropagation());
    groupCb.addEventListener("change", () => {
      const key = `exact::${title}`;
      if (groupCb.checked)
        this.checkedGroups.add(key);
      else
        this.checkedGroups.delete(key);
      this.updateBatchLabel();
    });
    const hasUserToggle = this.collapsedState.has(title);
    const isCol = hasUserToggle ? !!this.collapsedState.get(title) : this.defaultCollapsed;
    if (!hasUserToggle) {
      this.collapsedState.set(title, this.defaultCollapsed);
    }
    const toggle = groupHeader.createSpan({
      cls: "hdd-toggle",
      text: isCol ? "\u25B8" : "\u25BE"
    });
    const titleEl = groupHeader.createSpan({
      cls: "hdd-group-title",
      title
    });
    titleEl.innerHTML = `"${this.highlight(title, this.currentFilter)}"`;
    const countEl = groupHeader.createSpan({
      cls: `hdd-group-count ${infos.length >= 3 ? "count-hot" : "count-warm"}`,
      text: `${infos.length} \u5904\u51FA\u73B0`
    });
    groupHeader.createSpan({
      cls: "hdd-similarity-badge hdd-sim-100",
      text: "100%",
      attr: { title: "\u6807\u9898\u5B8C\u5168\u4E00\u81F4" }
    });
    const actionBar = group.createDiv({ cls: "hdd-group-actions-row" });
    actionBar.createEl("button", {
      text: "\u5BF9\u6BD4",
      cls: "hdd-group-btn",
      attr: { title: "\u5BF9\u6BD4\u8FD9\u7EC4\u91CD\u590D\u6807\u9898\u7684\u6B63\u6587\u5DEE\u5F02" }
    }, (btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openDiffForGroup(title, infos);
      });
    });
    actionBar.createEl("button", {
      text: "\u5408\u5E76",
      cls: "hdd-group-btn mod-cta",
      attr: { title: "\u667A\u80FD\u5408\u5E76\u8FD9\u7EC4\u91CD\u590D\u6807\u9898\u4E0B\u7684\u5185\u5BB9\uFF08\u4FDD\u7559\u5168\u90E8\u6B63\u6587\uFF09" }
    }, (btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openMergeForGroup(title, infos);
      });
    });
    actionBar.createEl("button", {
      text: "\u5FFD\u7565",
      cls: "hdd-group-btn",
      attr: { title: "\u5FFD\u7565\u8FD9\u4E2A\u6807\u9898\uFF08\u4E0D\u518D\u68C0\u6D4B\u5176\u91CD\u590D\uFF09" }
    }, (btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.ignoreGroup(title, infos);
      });
    });
    const body = group.createDiv({ cls: "hdd-group-body" });
    if (isCol) {
      body.style.display = "none";
      actionBar.style.display = "none";
    }
    const fileList = body.createEl("ul", { cls: "hdd-file-list" });
    for (const info of infos) {
      const li = fileList.createEl("li", { cls: "hdd-file-item" });
      const cb = li.createEl("input", {
        type: "checkbox",
        cls: "hdd-checkbox"
      });
      cb.addEventListener("change", () => {
        if (cb.checked) {
          const list = this.checkedMap.get(title);
          if (list)
            list.push(info);
          else
            this.checkedMap.set(title, [info]);
        } else {
          const list = this.checkedMap.get(title);
          if (list) {
            const idx = list.findIndex((i) => i.filePath === info.filePath && i.position.startLine === info.position.startLine);
            if (idx >= 0)
              list.splice(idx, 1);
            if (list.length === 0)
              this.checkedMap.delete(title);
          }
        }
        this.updateBatchLabel();
      });
      li.createSpan({
        text: info.filePath,
        cls: "hdd-file-path"
      });
      li.createSpan({
        text: this.getContentLabel(info),
        cls: "hdd-file-line"
      });
      li.setAttribute("role", "button");
      li.setAttribute("tabindex", "0");
      li.setAttribute("aria-label", `\u8DF3\u8F6C\u5230 ${info.filePath} \u7B2C ${info.position.startLine + 1} \u884C`);
      const handleActivate = (e) => {
        const target = e.target;
        if (target.tagName === "INPUT")
          return;
        this.navigateToHeading(info);
        li.classList.remove("hdd-flash");
        void li.offsetWidth;
        li.classList.add("hdd-flash");
      };
      li.addEventListener("click", handleActivate);
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleActivate(e);
        }
      });
    }
    groupHeader.addEventListener("click", () => {
      const curState = this.collapsedState.get(title);
      const next = !curState;
      this.collapsedState.set(title, next);
      body.style.display = next ? "none" : "block";
      actionBar.style.display = next ? "none" : "flex";
      toggle.textContent = next ? "\u25B8" : "\u25BE";
    });
  }
  /** 程序化折叠/展开一个重复组（供"全部折叠/展开"按钮使用） */
  setGroupCollapsed(group, header, collapsed) {
    const body = group.querySelector(".hdd-group-body");
    const actionBar = group.querySelector(
      ".hdd-group-actions-row"
    );
    const toggle = header.querySelector(".hdd-toggle");
    if (body)
      body.style.display = collapsed ? "none" : "block";
    if (actionBar)
      actionBar.style.display = collapsed ? "none" : "flex";
    if (toggle)
      toggle.textContent = collapsed ? "\u25B8" : "\u25BE";
  }
  renderSimilarGroup(parent, group) {
    const groupDiv = parent.createDiv({ cls: "hdd-dup-group hdd-similar-group" });
    const titles = Array.from(group);
    const groupKey = titles.join("||");
    const groupHeader = groupDiv.createDiv({ cls: "hdd-group-header" });
    const groupCb = groupHeader.createEl("input", {
      type: "checkbox",
      cls: "hdd-group-checkbox"
    });
    groupCb.addEventListener("click", (e) => e.stopPropagation());
    groupCb.addEventListener("change", () => {
      const key = `similar::${groupKey}`;
      if (groupCb.checked)
        this.checkedGroups.add(key);
      else
        this.checkedGroups.delete(key);
      this.updateBatchLabel();
    });
    const hasUserToggle = this.collapsedState.has(groupKey);
    const isCol = hasUserToggle ? !!this.collapsedState.get(groupKey) : this.defaultCollapsed;
    if (!hasUserToggle) {
      this.collapsedState.set(groupKey, this.defaultCollapsed);
    }
    const toggle = groupHeader.createSpan({
      cls: "hdd-toggle",
      text: isCol ? "\u25B8" : "\u25BE"
    });
    const titleStr = titles.slice(0, 3).join(", ");
    const titleSpan = groupHeader.createSpan({
      cls: "hdd-group-title",
      title: titles.join(", ")
    });
    titleSpan.innerHTML = this.highlight(titleStr, this.currentFilter) + (titles.length > 3 ? ` +${titles.length - 3} \u66F4\u591A` : "");
    groupHeader.createSpan({
      cls: "hdd-group-count",
      text: `${titles.length} \u4E2A\u76F8\u4F3C\u6807\u9898`
    });
    const simPct = this.groupMaxSimilarity(titles);
    groupHeader.createSpan({
      cls: "hdd-similarity-badge hdd-sim-pct",
      text: `\u2248${simPct}%`,
      attr: { title: `\u7EC4\u5185\u6807\u9898\u6700\u9AD8\u76F8\u4F3C\u5EA6\u7EA6 ${simPct}%` }
    });
    const body = groupDiv.createDiv({ cls: "hdd-group-body" });
    if (isCol)
      body.style.display = "none";
    for (const title of titles) {
      const headingInfos = this.headingIndex.getExactDuplicates(title);
      if (headingInfos.length === 0)
        continue;
      const subGroup = body.createDiv({ cls: "hdd-similar-subgroup" });
      const subTitle = subGroup.createDiv({ cls: "hdd-similar-subtitle" });
      const subText = subTitle.createSpan({ cls: "hdd-similar-title-text" });
      subText.innerHTML = `"${this.highlight(title, this.currentFilter)}"`;
      subTitle.createSpan({ text: `${headingInfos.length} \u4E2A\u6587\u4EF6`, cls: "hdd-group-count" });
      const subActions = subGroup.createDiv({ cls: "hdd-group-actions-row hdd-sub-actions" });
      subActions.createEl("button", {
        text: "\u5BF9\u6BD4",
        cls: "hdd-group-btn",
        attr: { title: "\u5BF9\u6BD4\u8FD9\u7EC4\u91CD\u590D\u6807\u9898\u7684\u6B63\u6587\u5DEE\u5F02" }
      }, (btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openDiffForGroup(title, headingInfos);
        });
      });
      subActions.createEl("button", {
        text: "\u5408\u5E76",
        cls: "hdd-group-btn mod-cta",
        attr: { title: "\u667A\u80FD\u5408\u5E76\u8FD9\u7EC4\u91CD\u590D\u6807\u9898\u4E0B\u7684\u5185\u5BB9\uFF08\u4FDD\u7559\u5168\u90E8\u6B63\u6587\uFF09" }
      }, (btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openMergeForGroup(title, headingInfos);
        });
      });
      subActions.createEl("button", {
        text: "\u5FFD\u7565",
        cls: "hdd-group-btn",
        attr: { title: "\u5FFD\u7565\u8FD9\u4E2A\u6807\u9898\uFF08\u4E0D\u518D\u68C0\u6D4B\u5176\u91CD\u590D\uFF09" }
      }, (btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await this.ignoreSingle(title);
        });
      });
      const fileList = subGroup.createEl("ul", { cls: "hdd-file-list" });
      for (const info of headingInfos) {
        const li = fileList.createEl("li", { cls: "hdd-file-item" });
        li.createSpan({ text: info.filePath, cls: "hdd-file-path" });
        li.createSpan({
          text: this.getContentLabel(info),
          cls: "hdd-file-line"
        });
        li.setAttribute("role", "button");
        li.setAttribute("tabindex", "0");
        li.setAttribute("aria-label", `\u8DF3\u8F6C\u5230 ${info.filePath} \u7B2C ${info.position.startLine + 1} \u884C`);
        const handleActivate = () => {
          this.navigateToHeading(info);
          li.classList.remove("hdd-flash");
          void li.offsetWidth;
          li.classList.add("hdd-flash");
        };
        li.addEventListener("click", handleActivate);
        li.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleActivate();
          }
        });
      }
    }
    groupHeader.addEventListener("click", () => {
      const curState = this.collapsedState.get(groupKey);
      const next = !curState;
      this.collapsedState.set(groupKey, next);
      body.style.display = next ? "none" : "block";
      toggle.textContent = next ? "\u25B8" : "\u25BE";
    });
  }
  renderFooter(container) {
    const footer = container.createDiv({ cls: "hdd-browser-footer" });
    const totalHeadings = this.headingIndex.getAllHeadings().length;
    const totalFiles = this.app.vault.getMarkdownFiles().length;
    footer.createEl("span", {
      text: `\u603B\u8BA1: ${totalHeadings} \u4E2A\u6807\u9898 / ${totalFiles} \u4E2A\u6587\u4EF6`,
      cls: "hdd-browser-footer-text"
    });
    const ignoredCount = this.headingIndex.getIgnoredCount();
    if (ignoredCount > 0) {
      const hintLink = footer.createEl("span", {
        text: `  |  ${ignoredCount} \u4E2A\u6807\u9898\u5DF2\u5FFD\u7565 \u2014 \u70B9\u51FB\u7BA1\u7406`,
        cls: "hdd-browser-footer-link"
      });
      hintLink.addEventListener("click", () => {
        this.app.setting?.open();
        this.app.setting?.openTabById?.("heading-duplicate-detector");
      });
    }
  }
  // ===== 导航 =====
  navigateToHeading(info) {
    const file = this.app.vault.getAbstractFileByPath(info.filePath);
    if (!(file instanceof import_obsidian6.TFile)) {
      new import_obsidian6.Notice(`\u627E\u4E0D\u5230\u6587\u4EF6: ${info.filePath}`);
      return;
    }
    this.app.workspace.getLeaf("tab").openFile(file, {
      eState: { rename: "auto" }
    }).then(() => {
      const editor = this.app.workspace.activeEditor?.editor;
      if (editor) {
        editor.setCursor({ line: info.position.startLine, ch: 0 });
        editor.scrollIntoView({
          from: { line: info.position.startLine, ch: 0 },
          to: { line: info.position.startLine, ch: 0 }
        }, true);
      }
    });
  }
  openDiffForGroup(title, infos) {
    if (!infos || infos.length < 2) {
      new import_obsidian6.Notice("\u6CA1\u6709\u627E\u5230\u53EF\u5BF9\u6BD4\u7684\u91CD\u590D\u6807\u9898\uFF08\u9700\u8981\u81F3\u5C11 2 \u5904\u51FA\u73B0\uFF09\u3002");
      return;
    }
    this.plugin.openDirectContentDiff(infos);
  }
  openMergeForGroup(title, infos) {
    if (!infos || infos.length < 2) {
      new import_obsidian6.Notice("\u6CA1\u6709\u627E\u5230\u53EF\u5408\u5E76\u7684\u91CD\u590D\u6807\u9898\uFF08\u9700\u8981\u81F3\u5C11 2 \u5904\u51FA\u73B0\uFF09\u3002");
      return;
    }
    this.plugin.mergeExporter.previewAndMerge(infos[0], infos);
  }
  async ignoreGroup(title, infos) {
    await this.plugin.ignoreHeading(infos[0]);
    this.refresh();
  }
  async ignoreSingle(title) {
    const infos = this.headingIndex.getExactDuplicates(title);
    if (infos.length > 0) {
      await this.plugin.ignoreHeading(infos[0]);
      this.refresh();
    }
  }
  // ===== 内容字数 =====
  getContentLabel(info) {
    const cacheKey = `${info.filePath}::${info.position.startLine}`;
    const cached = this.contentLengthCache.get(cacheKey);
    if (cached !== void 0) {
      return `${cached} \u5B57`;
    }
    return "\u2014";
  }
  async preloadContentLengths(infos) {
    const fileGroups = /* @__PURE__ */ new Map();
    for (const info of infos) {
      const cacheKey = `${info.filePath}::${info.position.startLine}`;
      if (this.contentLengthCache.has(cacheKey))
        continue;
      const list = fileGroups.get(info.filePath);
      if (list)
        list.push(info);
      else
        fileGroups.set(info.filePath, [info]);
    }
    if (fileGroups.size === 0)
      return;
    const app = this.app;
    const jobs = [];
    for (const [filePath, groupInfos] of fileGroups) {
      const file = app.vault.getAbstractFileByPath(filePath);
      if (!(file instanceof import_obsidian6.TFile))
        continue;
      jobs.push(
        (async () => {
          let timer;
          const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), 4e3);
          });
          try {
            const content = await Promise.race([app.vault.read(file), timeout]);
            if (content == null)
              return;
            const lines = content.split("\n");
            for (const info of groupInfos) {
              const cacheKey = `${info.filePath}::${info.position.startLine}`;
              const startLine = (info.contentRange?.startLine ?? info.position.startLine) + 1;
              const endLine = info.contentRange?.endLine ?? lines.length - 1;
              const text = lines.slice(startLine, endLine + 1).join("\n");
              this.contentLengthCache.set(cacheKey, countChineseChars(text));
            }
          } catch {
          } finally {
            if (timer)
              clearTimeout(timer);
          }
        })()
      );
    }
    await Promise.all(jobs);
  }
  // ===== 批量操作 =====
  updateBatchLabel() {
    if (!this.batchLabelEl)
      return;
    const groupCount = this.checkedGroups.size;
    let itemCount = 0;
    for (const [, infos] of this.checkedMap) {
      itemCount += infos.length;
    }
    if (groupCount + itemCount > 0) {
      const parts = [];
      if (groupCount > 0)
        parts.push(`${groupCount} \u4E2A\u7EC4`);
      if (itemCount > 0)
        parts.push(`${itemCount} \u4E2A\u6807\u9898`);
      this.batchLabelEl.textContent = `\u2611 \u5DF2\u52FE\u9009 ${parts.join(" + ")}\uFF1A`;
    } else {
      this.batchLabelEl.textContent = `\u2610 \u6279\u91CF\u52FE\u9009\uFF1A`;
    }
  }
  selectAll(container) {
    this.multiselectOn = true;
    container.classList.add("hdd-multiselect");
    const checkboxes = container.querySelectorAll(".hdd-checkbox");
    checkboxes.forEach((cb) => {
      if (!cb.checked) {
        cb.checked = true;
        cb.dispatchEvent(new Event("change"));
      }
    });
  }
  selectAllGroups(container) {
    this.multiselectOn = true;
    container.classList.add("hdd-multiselect");
    const groupCbs = container.querySelectorAll(".hdd-group-checkbox");
    groupCbs.forEach((cb) => {
      if (!cb.checked) {
        cb.checked = true;
        cb.dispatchEvent(new Event("change"));
      }
    });
  }
  deselectAll(container) {
    this.multiselectOn = false;
    container.classList.remove("hdd-multiselect");
    const checkboxes = container.querySelectorAll(".hdd-checkbox");
    checkboxes.forEach((cb) => {
      if (cb.checked) {
        cb.checked = false;
        cb.dispatchEvent(new Event("change"));
      }
    });
    const groupCbs = container.querySelectorAll(".hdd-group-checkbox");
    groupCbs.forEach((cb) => {
      if (cb.checked) {
        cb.checked = false;
        cb.dispatchEvent(new Event("change"));
      }
    });
  }
  batchMergeChecked() {
    if (this.checkedMap.size === 0 && this.checkedGroups.size === 0) {
      new import_obsidian6.Notice("\u8BF7\u5148\u52FE\u9009\u8981\u5408\u5E76\u7684\u91CD\u590D\u7EC4\uFF08\u7EC4\u5934\u590D\u9009\u6846\uFF09\u6216\u6807\u9898\u3002");
      return;
    }
    const mergeTargets = /* @__PURE__ */ new Map();
    const pushTarget = (key, infos) => {
      if (!infos || infos.length < 2)
        return;
      if (!mergeTargets.has(key))
        mergeTargets.set(key, infos);
    };
    for (const key of this.checkedGroups) {
      if (key.startsWith("exact::")) {
        const title = key.slice("exact::".length);
        pushTarget(title, this.headingIndex.getExactDuplicates(title));
      } else if (key.startsWith("similar::")) {
        const groupKey = key.slice("similar::".length);
        for (const title of groupKey.split("||")) {
          pushTarget(title, this.headingIndex.getExactDuplicates(title));
        }
      }
    }
    for (const [title, infos] of this.checkedMap) {
      pushTarget(title, infos);
    }
    if (mergeTargets.size === 0) {
      new import_obsidian6.Notice("\u6CA1\u6709\u53EF\u5408\u5E76\u7684\u7EC4\uFF08\u6BCF\u7EC4\u81F3\u5C11\u9700\u8981 2 \u4E2A\u6587\u4EF6\uFF09\u3002");
      return;
    }
    const mergePromises = [];
    for (const [, infos] of mergeTargets) {
      mergePromises.push(
        this.plugin.mergeExporter.mergeHeading(infos[0], infos)
      );
    }
    Promise.all(mergePromises).then(() => {
      new import_obsidian6.Notice(`\u5DF2\u6279\u91CF\u5408\u5E76 ${mergeTargets.size} \u7EC4\u91CD\u590D\u6807\u9898\uFF01`);
      this.checkedGroups.clear();
      this.checkedMap.clear();
      this.updateBatchLabel();
      this.refresh();
    }).catch((err) => {
      new import_obsidian6.Notice("\u6279\u91CF\u5408\u5E76\u51FA\u9519\uFF0C\u8BF7\u67E5\u770B\u63A7\u5236\u53F0\u3002");
      console.error("\u6279\u91CF\u5408\u5E76\u9519\u8BEF:", err);
    });
  }
  async batchIgnoreChecked() {
    const ignorePromises = [];
    const seenCoreTitles = /* @__PURE__ */ new Set();
    const tryIgnore = (infos) => {
      const coreTitle = infos[0]?.coreTitle;
      if (!coreTitle || seenCoreTitles.has(coreTitle))
        return;
      if (this.headingIndex.isIgnored(coreTitle))
        return;
      seenCoreTitles.add(coreTitle);
      ignorePromises.push(this.plugin.ignoreHeading(infos[0]));
    };
    for (const key of this.checkedGroups) {
      if (key.startsWith("exact::")) {
        const title = key.slice("exact::".length);
        const infos = this.headingIndex.getExactDuplicates(title);
        if (infos.length > 0)
          tryIgnore(infos);
      } else if (key.startsWith("similar::")) {
        const groupKey = key.slice("similar::".length);
        for (const title of groupKey.split("||")) {
          const infos = this.headingIndex.getExactDuplicates(title);
          if (infos.length > 0)
            tryIgnore(infos);
        }
      }
    }
    for (const [, infos] of this.checkedMap) {
      tryIgnore(infos);
    }
    if (ignorePromises.length === 0) {
      new import_obsidian6.Notice("\u8BF7\u5148\u52FE\u9009\u8981\u5FFD\u7565\u7684\u91CD\u590D\u7EC4\uFF08\u7EC4\u5934\u590D\u9009\u6846\uFF09\u6216\u6807\u9898\u3002");
      return;
    }
    await Promise.all(ignorePromises);
    new import_obsidian6.Notice(`\u5DF2\u6279\u91CF\u5FFD\u7565 ${ignorePromises.length} \u4E2A\u6807\u9898\u7EC4\uFF01\u53EF\u5728 \u8BBE\u7F6E \u2192 \u5DF2\u5FFD\u7565\u6807\u9898 \u4E2D\u7BA1\u7406\u3002`);
    this.checkedGroups.clear();
    this.checkedMap.clear();
    this.updateBatchLabel();
    this.refresh();
  }
  async onClose() {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
  }
  /** 把 query 命中片段包 <mark> 高亮（搜索词为空或纯空白时原样返回） */
  highlight(text, query) {
    const q = query.trim();
    if (!q)
      return text;
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      const re = new RegExp(`(${esc})`, "gi");
      return text.replace(re, "<mark>$1</mark>");
    } catch {
      return text;
    }
  }
  /** 计算相似组里各标题两两之间的最大相似度（百分比，0-100），用于组头提示 */
  groupMaxSimilarity(titles) {
    let max = 0;
    for (let i = 0; i < titles.length; i++) {
      for (let j = i + 1; j < titles.length; j++) {
        const s = this.headingIndex.getSimilarity(titles[i], titles[j]);
        if (s > max)
          max = s;
      }
    }
    return Math.round(max * 100);
  }
};

// 大纲重复检测/src/cache-manager.ts
var CacheManager = class {
  constructor(plugin, headingIndex) {
    /** 缓存文件名（位于插件目录下） */
    this.cacheFileName = "heading-index-cache.json";
    this.plugin = plugin;
    this.headingIndex = headingIndex;
  }
  get dir() {
    return this.plugin.manifest.dir ?? null;
  }
  get cachePath() {
    const d = this.dir;
    return d ? `${d}/${this.cacheFileName}` : null;
  }
  /** 启动后加载缓存；优先独立文件，回退到 data.json 旧字段 */
  async load() {
    const start = performance.now();
    let cache = await this.readFile();
    if (!cache) {
      const data = await this.plugin.loadData() ?? {};
      cache = data?.headingIndexCache;
    }
    if (cache) {
      try {
        this.headingIndex.deserialize(cache);
        this.headingIndex.cacheLoadedFrom = "cache";
        this.headingIndex.lastCacheLoadDurationMs = Math.round(performance.now() - start);
        this.headingIndex.cacheHitCount++;
        this.headingIndex.setIgnoredTitlesFromHeadings(
          this.plugin.settings.ignoredHeadings ?? []
        );
        const s = this.plugin.settings;
        s.ignoredTitles = (s.ignoredHeadings ?? []).map(
          (h) => h.coreTitle || h.target
        );
        this.headingIndex.markReady();
        this.plugin.highlighter?.invalidate();
        console.log("Heading Duplicate Detector: \u5DF2\u52A0\u8F7D\u7F13\u5B58\u7D22\u5F15");
      } catch (e) {
        console.warn("\u52A0\u8F7D\u7F13\u5B58\u7D22\u5F15\u5931\u8D25:", e);
        this.headingIndex.cacheLoadedFrom = "rebuild";
        this.headingIndex.cacheMissCount++;
      }
    } else {
      this.headingIndex.cacheLoadedFrom = "none";
      this.headingIndex.cacheMissCount++;
    }
  }
  /** 序列化并写盘（含尺寸优化 + 清理旧 data.json 字段） */
  async save() {
    if (!this.cachePath)
      return;
    const serialized = this.headingIndex.serialize();
    const optimized = this.optimize(serialized);
    try {
      await this.plugin.app.vault.adapter.write(
        this.cachePath,
        JSON.stringify(optimized)
      );
      this.headingIndex.cacheSavedAt = Date.now();
    } catch (e) {
      console.warn("\u5199\u5165\u7D22\u5F15\u7F13\u5B58\u6587\u4EF6\u5931\u8D25:", e);
    }
    try {
      const existing = await this.plugin.loadData() ?? {};
      if ("headingIndexCache" in existing) {
        const cleaned = { ...existing };
        delete cleaned.headingIndexCache;
        await this.plugin.saveData(cleaned);
      }
    } catch {
    }
  }
  /** #11 可观测性：返回缓存文件大小（KB，未写盘返回 0） */
  async getCacheSizeKB() {
    if (!this.cachePath)
      return 0;
    try {
      if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
        const stat = await this.plugin.app.vault.adapter.stat(this.cachePath);
        return stat ? Math.round(stat.size / 1024 * 10) / 10 : 0;
      }
    } catch {
    }
    return 0;
  }
  async readFile() {
    if (!this.cachePath)
      return null;
    try {
      if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
        const raw = await this.plugin.app.vault.adapter.read(this.cachePath);
        return JSON.parse(raw);
      }
    } catch (e) {
      console.warn("\u8BFB\u53D6\u7D22\u5F15\u7F13\u5B58\u6587\u4EF6\u5931\u8D25:", e);
    }
    return null;
  }
  /**
   * 缓存尺寸优化：压缩每个标题的冗余条目数、限制相似组数量。
   * 防止缓存随仓库规模线性膨胀。
   */
  optimize(cache) {
    const MAX_ENTRIES_PER_TITLE = 50;
    const MAX_SIMILAR_GROUPS = 200;
    const result = { ...cache };
    const trim = (field) => {
      const map = result[field];
      if (map && typeof map === "object") {
        const m = map;
        for (const key of Object.keys(m)) {
          if (Array.isArray(m[key]) && m[key].length > MAX_ENTRIES_PER_TITLE) {
            m[key] = m[key].slice(0, MAX_ENTRIES_PER_TITLE);
          }
        }
      }
    };
    trim("coreToInfos");
    if (Array.isArray(result.similarGroups) && result.similarGroups.length > MAX_SIMILAR_GROUPS) {
      const groups = result.similarGroups;
      groups.sort((a, b) => b.length - a.length);
      result.similarGroups = groups.slice(0, MAX_SIMILAR_GROUPS);
    }
    return result;
  }
};

// 大纲重复检测/src/main.ts
var NoopHighlighter = class {
  constructor() {
    this.currentFilePath = "";
  }
  invalidate() {
  }
  updateSettings(_settings) {
  }
  createViewPlugin() {
    return [];
  }
  destroy() {
  }
};
var HeadingDuplicatePlugin = class extends import_obsidian7.Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this.statusBarItem = null;
    this.rebuildDebounceTimer = null;
    this.cacheSaveTimer = null;
    // 记录文件变更前已有的跨库重复标题，用于在重建后识别"新增"的重复
    this.pendingBeforeStates = /* @__PURE__ */ new Map();
    /**
     * 缺口 E2（v2.0.50）：手动输入检测。
     * 思路：记录上一个快照里"已是标题"的 coreTitle 集合，本帧 diff 出"新增标题行"，
     * 仅对新增且库里已收录的标题弹一次警告。避免键入过程中每行持续触发、也避免
     * 对文档既有的旧重复标题刷屏。
     */
    this.inputSnapshot = /* @__PURE__ */ new Map();
    // filePath → 已存在的标题 coreTitle 集合
    this.inputNotifiedRecently = /* @__PURE__ */ new Map();
  }
  async onload() {
    await this.loadSettings();
    this.headingIndex = new HeadingIndex(this.app);
    this.headingIndex.updateSettings({
      excludePatterns: this.settings.excludePatterns,
      similarityThreshold: this.settings.similarityThreshold,
      enableSimilarityDetection: this.settings.enableSimilarityDetection,
      enableAutoClean: this.settings.enableAutoClean,
      cleanSeparators: this.settings.cleanSeparators,
      maxClusteringItems: this.settings.maxClusteringItems,
      minTitleLength: this.settings.minTitleLength,
      maxHeadingLevel: this.settings.maxHeadingLevel,
      excludeSameFile: this.settings.excludeSameFile,
      ignoreFolderPatterns: this.settings.ignoreFolderPatterns,
      ignoreFilePatterns: this.settings.ignoreFilePatterns,
      ignoreTitlePatterns: this.settings.ignoreTitlePatterns,
      aliasMatching: this.settings.aliasMatching
    });
    this.highlighter = new NoopHighlighter();
    this.mergeExporter = new MergeExporter(this);
    this.cacheManager = new CacheManager(this, this.headingIndex);
    this.headingIndex.setStatusCallback((msg, progress) => {
      if (this.statusBarItem) {
        this.statusBarItem.setText(msg);
      }
    });
    this.headingIndex.onReadyChange(() => {
      const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
      for (const leaf of wcLeaves) {
        const v = leaf.view;
        v?.refresh?.();
      }
      this.refreshBrowserView();
      this.updateStatusBar();
    });
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.updateStatusBar();
      })
    );
    this.registerEvent(
      this.app.workspace.on("editor-paste", (evt, view) => {
        if (!this.settings.notifyOnPaste)
          return;
        const file = view?.file;
        if (!file)
          return;
        const text = evt.clipboardData?.getData("text/plain") ?? "";
        if (!text)
          return;
        this.handlePasteCheck(file, text);
      })
    );
    this.registerEvent(
      this.app.workspace.on("editor-change", (editor, view) => {
        if (!this.settings.notifyOnInput)
          return;
        const file = view?.file;
        if (!file)
          return;
        this.handleInputCheck(file, editor);
      })
    );
    this.updateDynamicStyles();
    this.registerView(
      WORD_COUNT_VIEW_TYPE,
      (leaf) => new WordCountView(leaf, this, this.headingIndex)
    );
    this.registerView(
      DUP_BROWSER_VIEW_TYPE,
      (leaf) => new DuplicateBrowserView(leaf, this.headingIndex, this)
    );
    this.addRibbonIcon("hash", "\u5927\u7EB2\u5B57\u6570\u7EDF\u8BA1", () => {
      this.activateWordCountView();
    });
    this.addRibbonIcon("search", "\u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668", () => {
      this.activateBrowserView();
    });
    this.addRibbonIcon("text-search", "\u641C\u7D22\u5927\u7EB2\u662F\u5426\u91CD\u590D", () => {
      this.openSearchModal();
    });
    this.statusBarItem = this.addStatusBarItem();
    this.statusBarItem.setText("\u5927\u7EB2\u68C0\u6D4B: \u5C31\u7EEA");
    this.statusBarItem.addClass("mod-clickable");
    this.statusBarItem.setAttribute("aria-label", "\u70B9\u51FB\u67E5\u770B\u7F13\u5B58\u72B6\u6001");
    this.statusBarItem.addEventListener("click", () => this.openCachePanel());
    this.addCommand({
      id: "compare-heading-content",
      name: "\u5BF9\u6BD4\u5927\u7EB2\u5185\u5BB9\uFF08Diff\uFF09",
      editorCallback: (editor, view) => {
        this.compareHeadingContent(editor, view);
      }
    });
    this.addCommand({
      id: "merge-duplicate-headings",
      name: "\u5408\u5E76\u91CD\u590D\u5927\u7EB2\u5185\u5BB9",
      editorCallback: (editor, view) => {
        this.mergeHeadingContent(editor, view);
      }
    });
    this.addCommand({
      id: "rebuild-heading-index",
      name: "\u91CD\u5EFA\u5927\u7EB2\u7D22\u5F15",
      callback: () => {
        this.rebuildIndex();
      }
    });
    this.addCommand({
      id: "show-all-duplicates",
      name: "\u751F\u6210\u91CD\u590D\u5927\u7EB2\u62A5\u544A",
      callback: () => {
        this.showAllDuplicates();
      }
    });
    this.addCommand({
      id: "export-html-report",
      name: "\u5BFC\u51FA HTML \u91CD\u590D\u62A5\u544A",
      callback: () => {
        this.exportHtmlReport();
      }
    });
    this.addCommand({
      id: "open-duplicate-browser",
      name: "\u6253\u5F00\u91CD\u590D\u5927\u7EB2\u6D4F\u89C8\u5668",
      callback: () => {
        this.activateBrowserView();
      }
    });
    this.addCommand({
      id: "search-heading-duplicate",
      name: "\u641C\u7D22\u5927\u7EB2\u662F\u5426\u91CD\u590D\uFF08\u624B\u52A8\u67E5\u8BE2\uFF09",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "F" }],
      callback: () => {
        this.openSearchModal();
      }
    });
    this.addCommand({
      id: "check-current-file-duplicates",
      name: "\u68C0\u67E5\u5F53\u524D\u6587\u4EF6\u91CD\u590D\u6807\u9898",
      callback: () => {
        this.checkCurrentFileDuplicates();
      }
    });
    this.addCommand({
      id: "ignore-heading-at-cursor",
      name: "\u5FFD\u7565\u5F53\u524D\u6807\u9898\uFF08\u4E0D\u518D\u6807\u8BB0\u4E3A\u91CD\u590D\uFF09",
      editorCallback: (editor, view) => {
        this.ignoreAtCursor(editor, view);
      }
    });
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        const file = view.file;
        if (!file)
          return;
        const cursor = editor.getCursor();
        const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
        if (!headingInfo)
          return;
        const status = this.headingIndex.getDuplicateStatus(headingInfo.coreTitle);
        if (this.headingIndex.isIgnored(headingInfo.coreTitle))
          return;
        menu.addSeparator();
        if (status !== "none") {
          menu.addItem((item) => {
            item.setTitle("\u5BF9\u6BD4\u5927\u7EB2\u5185\u5BB9").setIcon("columns").onClick(() => this.compareHeadingContent(editor, view));
          });
          menu.addItem((item) => {
            item.setTitle("\u5408\u5E76\u91CD\u590D\u5927\u7EB2").setIcon("combine").onClick(() => this.mergeHeadingContent(editor, view));
          });
          menu.addItem((item) => {
            item.setTitle("\u5FFD\u7565\u6B64\u6807\u9898").setIcon("circle-slash").onClick(() => this.ignoreHeading(headingInfo));
          });
        }
      })
    );
    this.registerDomEvent(document, "mouseover", (evt) => {
      const target = evt.target;
      if (!target)
        return;
      const lineEl = target.closest(".hdd-dup-line");
      if (!lineEl)
        return;
      const view = this.app.workspace.getActiveViewOfType(import_obsidian7.MarkdownView);
      if (!view?.file)
        return;
      const editorView = view.editor.cm;
      if (!editorView)
        return;
      let pos;
      try {
        pos = editorView.posAtDOM(lineEl);
      } catch {
        return;
      }
      if (pos === void 0 || pos === null)
        return;
      let line;
      try {
        line = editorView.state.doc.lineAt(pos);
      } catch {
        return;
      }
      const headingMatch = line.text.match(/^#{1,6}\s+(.+)$/);
      if (!headingMatch)
        return;
      const headingText = headingMatch[1].trim();
      const fileHeadings = this.headingIndex.getFileHeadings(view.file.path);
      let matchedHeading = null;
      for (const h of fileHeadings) {
        if (h.position.startLine === line.number - 1) {
          matchedHeading = h;
          break;
        }
      }
      if (!matchedHeading)
        return;
      const status = this.headingIndex.getDuplicateStatus(matchedHeading.coreTitle);
      if (status === "none")
        return;
      const allRelated = this.headingIndex.getAllRelated(matchedHeading.coreTitle);
      const others = allRelated.filter(
        (h) => !(h.filePath === view.file.path && h.position.startLine === matchedHeading.position.startLine)
      );
      let tooltip = status === "exact" ? `**\u5B8C\u5168\u91CD\u590D** - \u5728 ${others.length} \u4E2A\u5176\u4ED6\u6587\u4EF6\u4E2D\u51FA\u73B0\uFF1A

` : `**\u76F8\u4F3C\u6807\u9898** (\u76F8\u4F3C\u5EA6\u9608\u503C: ${(this.settings.similarityThreshold * 100).toFixed(0)}%)

`;
      for (const other of others.slice(0, 10)) {
        const similarity = this.headingIndex.getSimilarity(matchedHeading.coreTitle, other.coreTitle);
        tooltip += `- [[${other.filePath}]] \u2014 "${other.original}" (${(similarity * 100).toFixed(0)}%)
`;
      }
      if (others.length > 10) {
        tooltip += `
... \u8FD8\u6709 ${others.length - 10} \u5904`;
      }
      lineEl.setAttribute("data-hdd-tooltip", "true");
      lineEl.setAttribute(
        "title",
        tooltip.replace(/\*\*/g, "").replace(/\[\[|\]\]/g, "")
      );
    });
    this.registerDomEvent(document, "mousedown", (evt) => {
      const target = evt.target;
      if (!target)
        return;
      const btn = target.closest(".hdd-jump-btn");
      if (!btn)
        return;
      evt.preventDefault();
      evt.stopPropagation();
      const coreTitle = btn.getAttribute("data-hdd-core") ?? "";
      const filePath = btn.getAttribute("data-hdd-file") ?? "";
      const lineStr = btn.getAttribute("data-hdd-line") ?? "0";
      const line = parseInt(lineStr, 10);
      if (coreTitle && filePath && line > 0) {
        this.openDuplicateLocationMenu(coreTitle, filePath, line, evt);
      }
    });
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof import_obsidian7.TFile && file.extension === "md") {
          this.pendingBeforeStates.set(file.path, /* @__PURE__ */ new Set());
          this.headingIndex.updateFile(file).then(() => {
            this.scheduleSimilarRebuild();
          });
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof import_obsidian7.TFile && file.extension === "md") {
          this.captureBeforeState(file);
          this.headingIndex.updateFile(file).then(() => {
            this.scheduleSimilarRebuild();
            this.updateStatusBar();
          });
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof import_obsidian7.TFile && file.extension === "md") {
          this.headingIndex.removeFile(file.path);
          this.pendingBeforeStates.delete(file.path);
          this.scheduleSimilarRebuild();
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof import_obsidian7.TFile && file.extension === "md") {
          this.headingIndex.removeFile(oldPath);
          const before = this.pendingBeforeStates.get(oldPath);
          this.pendingBeforeStates.delete(oldPath);
          if (before)
            this.pendingBeforeStates.set(file.path, before);
          this.headingIndex.updateFile(file).then(() => {
            this.scheduleSimilarRebuild();
          });
        }
      })
    );
    this.app.metadataCache.on("resolved", () => {
      this.loadCachedIndex().then(() => {
        if (this.headingIndex.getAllHeadings().length === 0) {
          this.rebuildIndex().then(() => {
            this.updateStatusBar();
            this.forceRefreshViews();
          });
        } else {
          this.statusBarItem?.setText("\u5927\u7EB2\u68C0\u6D4B: \u4ECE\u7F13\u5B58\u52A0\u8F7D\u5B8C\u6210");
          this.updateStatusBar();
          this.forceRefreshViews();
        }
      });
    });
    this.addSettingTab(new HeadingDuplicateSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      this.activateWordCountView();
      this.activateBrowserView();
      const file = this.app.workspace.getActiveFile();
      this.highlighter.currentFilePath = file?.path ?? "";
      this.highlighter.invalidate();
    });
  }
  async onunload() {
    if (this.cacheSaveTimer) {
      clearTimeout(this.cacheSaveTimer);
      this.cacheSaveTimer = null;
    }
    await this.saveCachedIndex();
    this.highlighter.destroy();
    this.app.workspace.detachLeavesOfType(WORD_COUNT_VIEW_TYPE);
    this.app.workspace.detachLeavesOfType(DUP_BROWSER_VIEW_TYPE);
  }
  // ===== 设置管理 =====
  async loadSettings() {
    const data = await this.loadData();
    const cleanData = { ...data };
    delete cleanData.headingIndexCache;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, cleanData);
    if (!this.settings.highlightStyle)
      this.settings.highlightStyle = "background";
    if (!this.settings.customExactPrefix)
      this.settings.customExactPrefix = "\u3010\u91CD\u590D\u3011";
    if (!this.settings.customSimilarPrefix)
      this.settings.customSimilarPrefix = "\u3010\u76F8\u4F3C\u3011";
    if (!this.settings.ignoredTitles)
      this.settings.ignoredTitles = [];
    if (!this.settings.ignoredHeadings)
      this.settings.ignoredHeadings = [];
    if (this.settings.ignoredHeadings.length === 0 && this.settings.ignoredTitles.length > 0) {
      this.settings.ignoredHeadings = this.settings.ignoredTitles.map((title) => ({
        target: title,
        original: title,
        coreTitle: title,
        filePath: "",
        scope: "global",
        ignoredAt: Date.now()
      }));
    }
    if (this.settings.minTitleLength === void 0)
      this.settings.minTitleLength = 5;
    if (!this.settings.excludeRegexPatterns)
      this.settings.excludeRegexPatterns = [];
    if (this.settings.defaultCollapsed === void 0)
      this.settings.defaultCollapsed = true;
    if (this.settings.highlightInEditor === void 0)
      this.settings.highlightInEditor = true;
    if (this.settings.highlightCrossDuplicates === void 0)
      this.settings.highlightCrossDuplicates = true;
    if (this.settings.showJumpButton === void 0)
      this.settings.showJumpButton = true;
    if (this.settings.detectSameFileDuplicates === void 0)
      this.settings.detectSameFileDuplicates = true;
  }
  async saveSettings() {
    const settingsPlain = { ...this.settings };
    delete settingsPlain.headingIndexCache;
    await this.saveData(settingsPlain);
    if (this.headingIndex) {
      this.headingIndex.updateSettings({
        excludePatterns: this.settings.excludePatterns,
        excludeRegexPatterns: this.settings.excludeRegexPatterns,
        minTitleLength: this.settings.minTitleLength,
        maxHeadingLevel: this.settings.maxHeadingLevel,
        excludeSameFile: this.settings.excludeSameFile,
        detectSameFileDuplicates: this.settings.detectSameFileDuplicates,
        similarityThreshold: this.settings.similarityThreshold,
        enableSimilarityDetection: this.settings.enableSimilarityDetection,
        enableAutoClean: this.settings.enableAutoClean,
        cleanSeparators: this.settings.cleanSeparators,
        maxClusteringItems: this.settings.maxClusteringItems,
        ignoreFolderPatterns: this.settings.ignoreFolderPatterns,
        ignoreFilePatterns: this.settings.ignoreFilePatterns,
        ignoreTitlePatterns: this.settings.ignoreTitlePatterns,
        aliasMatching: this.settings.aliasMatching,
        frontmatterTitle: this.settings.frontmatterTitle
      });
      this.settings.ignoredTitles = this.settings.ignoredHeadings.map((h) => h.coreTitle || h.target);
      this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
    }
    if (this.highlighter) {
      this.highlighter.updateSettings({
        highlightStyle: this.settings.highlightStyle,
        highlightColorExact: this.settings.highlightColorExact,
        highlightColorSimilar: this.settings.highlightColorSimilar,
        customExactPrefix: this.settings.customExactPrefix,
        customSimilarPrefix: this.settings.customSimilarPrefix,
        enableAutoClean: this.settings.enableAutoClean,
        cleanSeparators: this.settings.cleanSeparators,
        highlightInEditor: this.settings.highlightInEditor,
        highlightCrossDuplicates: this.settings.highlightCrossDuplicates,
        showJumpButton: this.settings.showJumpButton
      });
    }
    const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
    for (const leaf of wcLeaves) {
      const view = leaf.view;
      if (view instanceof WordCountView) {
        view.updateMode(this.settings.wordCountMode);
      }
    }
    this.updateDynamicStyles();
  }
  /**
   * #9 微信摘录预设模式：一键套用/取消套用推荐配置。
   * 推荐配置针对微信摘录场景：分隔符含中文冒号/竖线/间隔号（不含空格，避免「第一章」被拆词误判），
   * 开启别名桥接与 frontmatter 标题识别，忽略「目录/参考」等常见非文章标题。
   */
  applyWechatPreset(enabled) {
    if (enabled) {
      this.settings.enableAutoClean = false;
      this.settings.cleanSeparators = "\uFF1A|\uFF5C\xB7\u2014\u2014\u2013";
      this.settings.aliasMatching = true;
      this.settings.frontmatterTitle = true;
      if (!this.settings.ignoreTitlePatterns.includes("^(\u76EE\u5F55|\u53C2\u8003|\u53C2\u8003\u8D44\u6599|\u5BFC\u8A00|\u524D\u8A00|\u540E\u8BB0)$")) {
        this.settings.ignoreTitlePatterns = [
          ...this.settings.ignoreTitlePatterns,
          "^(\u76EE\u5F55|\u53C2\u8003|\u53C2\u8003\u8D44\u6599|\u5BFC\u8A00|\u524D\u8A00|\u540E\u8BB0)$"
        ];
      }
    } else {
      const manual = this.settings.ignoreTitlePatterns.filter(
        (p) => p !== "^(\u76EE\u5F55|\u53C2\u8003|\u53C2\u8003\u8D44\u6599|\u5BFC\u8A00|\u524D\u8A00|\u540E\u8BB0)$"
      );
      this.settings.enableAutoClean = DEFAULT_SETTINGS.enableAutoClean;
      this.settings.cleanSeparators = DEFAULT_SETTINGS.cleanSeparators;
      this.settings.aliasMatching = DEFAULT_SETTINGS.aliasMatching;
      this.settings.frontmatterTitle = DEFAULT_SETTINGS.frontmatterTitle;
      this.settings.ignoreTitlePatterns = manual;
    }
  }
  // ===== 公开访问方法 =====
  getHeadingIndex() {
    return this.headingIndex;
  }
  getCurrentCursorHeading() {
    const view = this.app.workspace.getActiveViewOfType(import_obsidian7.MarkdownView);
    if (!view)
      return null;
    const cursor = view.editor.getCursor();
    return this.headingIndex.getHeadingAtCursor(
      view.file?.path ?? "",
      cursor.line
    );
  }
  // ===== 索引管理 =====
  /** 抽取正文首行在文件中的 0-based 行索引（diff 内部行号 + 该值 = 文件绝对 0-based 行） */
  contentStartOffset(info) {
    return info.contentRange?.startLine ?? info.position.startLine + 1;
  }
  async rebuildIndex() {
    this.statusBarItem?.setText("\u5927\u7EB2\u68C0\u6D4B: \u6B63\u5728\u91CD\u5EFA\u7D22\u5F15...");
    new import_obsidian7.Notice("\u6B63\u5728\u91CD\u5EFA\u5927\u7EB2\u7D22\u5F15...");
    await this.headingIndex.buildFull();
    this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
    await this.saveCachedIndex();
    this.highlighter.invalidate();
    this.statusBarItem?.setText("\u5927\u7EB2\u68C0\u6D4B: \u7D22\u5F15\u5DF2\u91CD\u5EFA");
    new import_obsidian7.Notice("\u5927\u7EB2\u7D22\u5F15\u91CD\u5EFA\u5B8C\u6210\uFF01");
  }
  /** v2.0.51：刷新所有打开的"大纲字数"视图（设置变更后即时生效） */
  refreshWordCountView() {
    this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE).forEach((leaf) => {
      const view = leaf.view;
      if (view && typeof view.refresh === "function") {
        view.refresh();
      }
    });
  }
  scheduleSimilarRebuild() {
    if (this.rebuildDebounceTimer) {
      clearTimeout(this.rebuildDebounceTimer);
    }
    this.rebuildDebounceTimer = setTimeout(async () => {
      const rebuilt = await this.headingIndex.rebuildIfDirty();
      if (rebuilt) {
        this.scheduleCacheSave();
      }
      this.highlighter.invalidate();
      this.notifyNewCrossDuplicates();
    }, 3e3);
  }
  /** 防抖写入缓存：多次重建合并为一次磁盘写入，降低大仓库频繁保存开销 */
  scheduleCacheSave() {
    if (this.cacheSaveTimer)
      clearTimeout(this.cacheSaveTimer);
    this.cacheSaveTimer = setTimeout(() => {
      this.cacheSaveTimer = null;
      this.saveCachedIndex();
    }, 8e3);
  }
  /** 记录某文件变更前已有的跨库重复标题（coreTitle 集合） */
  captureBeforeState(file) {
    const before = /* @__PURE__ */ new Set();
    for (const h of this.headingIndex.getFileHeadings(file.path)) {
      if (this.headingIndex.getCrossDuplicate(file.path, h.coreTitle)) {
        before.add(h.coreTitle);
      }
    }
    this.pendingBeforeStates.set(file.path, before);
  }
  /** 重建索引后，找出"本次变更新增"的跨库重复标题并弹通知 */
  notifyNewCrossDuplicates() {
    if (!this.settings.highlightCrossDuplicates)
      return;
    if (this.pendingBeforeStates.size === 0)
      return;
    for (const [filePath, beforeSet] of this.pendingBeforeStates) {
      const infos = this.headingIndex.getFileHeadings(filePath);
      const newOnes = [];
      for (const h of infos) {
        const cross = this.headingIndex.getCrossDuplicate(filePath, h.coreTitle);
        if (!cross)
          continue;
        if (beforeSet.has(h.coreTitle))
          continue;
        const other = this.findOtherFile(h.coreTitle, filePath, cross);
        newOnes.push({ coreTitle: h.coreTitle, status: cross, other });
      }
      if (newOnes.length > 0) {
        this.showCrossDuplicateNotice(filePath, newOnes);
      }
    }
    this.pendingBeforeStates.clear();
  }
  /** 在重复组中找一个"其它文件"的标题位置，用于跳转 */
  findOtherFile(coreTitle, filePath, status) {
    if (status === "exact") {
      return this.headingIndex.getExactDuplicates(coreTitle).find((i) => i.filePath !== filePath);
    }
    return this.headingIndex.getSimilarGroup(coreTitle).find((i) => i.filePath !== filePath);
  }
  /** 弹出跨库重复提醒通知，点击"查看"跳转到原文档对应标题 */
  showCrossDuplicateNotice(filePath, items) {
    const top = items[0];
    const other = top.other;
    const total = this.headingIndex.getExactDuplicates(top.coreTitle).length;
    const otherName = other ? other.filePath.split("/").pop() ?? other.filePath : "\u5176\u5B83\u6587\u6863";
    let msg;
    if (top.status === "exact") {
      const more = items.length > 1 ? `\uFF08\u672C\u6587\u4EF6\u53E6\u6709 ${items.length - 1} \u5904\u540C\u540D\u6807\u9898\uFF09` : "";
      msg = `\u2705 \u5DF2\u6536\u5F55\u8FC7\uFF1A\u300A${top.coreTitle}\u300B\u5728\u5E93\u91CC\u5171\u51FA\u73B0 ${total} \u5904${total > 1 ? `\uFF08\u5982\u300A${otherName}\u300B\uFF09` : ""}${more}`;
    } else {
      const more = items.length > 1 ? `\uFF08\u53E6\u6709 ${items.length - 1} \u5904\uFF09` : "";
      msg = `\u26A0\uFE0F \u76F8\u4F3C\u6807\u9898\uFF1A\u300A${top.coreTitle}\u300B\u4E0E\u300A${otherName}\u300B\u7B49\u76F8\u4F3C${more}`;
    }
    new import_obsidian7.Notice(msg, {
      actions: [
        {
          name: "\u67E5\u770B\u539F\u6587\u6863",
          callback: () => {
            if (other)
              this.jumpToHeading(other.filePath, other.position.startLine);
          }
        }
      ]
    });
  }
  /** 跳转到指定文件的某一行（标题处） */
  async jumpToHeading(filePath, line) {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof import_obsidian7.TFile))
      return;
    const existing = this.app.workspace.getLeavesOfType("markdown").find((l) => l.getViewState().state?.file === filePath);
    const leaf = existing ?? this.app.workspace.getLeaf(true);
    await leaf.openFile(file, { active: true });
    const view = leaf.view;
    if (view instanceof import_obsidian7.MarkdownView) {
      view.editor.setCursor({ line, ch: 0 });
      view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    }
    this.refreshWordCountView();
  }
  /**
   * 缺口 E：粘贴内容时，提取其中的标题行，逐一判定在库里是否已收录（跨文档重复），
   * 命中则弹一条**持久**通知（默认 8 秒），且每次粘贴独立判断、不做防抖合并，避免错过。
   */
  handlePasteCheck(file, text) {
    if (!this.headingIndex.isReady())
      return;
    const lines = text.split(/\r?\n/);
    const titles = [];
    const looksLikeTitle = (s) => {
      const t = s.trim();
      if (t.length < 5 || t.length > 120)
        return false;
      if (/[。！？!?；;：]\s*$/.test(t))
        return false;
      if (/[。！？!?]\s/.test(t))
        return false;
      const inner = t.replace(/^[《『"「]\s*/, "").replace(/[\s》』"」]+$/, "");
      return inner.length >= 3;
    };
    for (const line of lines) {
      const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
      if (m) {
        const title = m[2].trim();
        if (title.length >= (this.settings.minTitleLength ?? 1)) {
          titles.push(title);
          continue;
        }
      }
      if (!lines[0])
        continue;
      const firstNonEmpty = lines.map((l) => l.trim()).find((l) => l.length > 0) ?? "";
      if (line === firstNonEmpty && looksLikeTitle(line)) {
        const stripped = line.replace(/^[《『"「]\s*/, "").replace(/[\s》』"」]+$/, "").replace(/^\[(\s*.*?\s*)\]\([^)]+\)\s*$/, "$1");
        if (stripped.length >= (this.settings.minTitleLength ?? 1)) {
          titles.push(stripped);
        }
      }
    }
    if (titles.length === 0)
      return;
    const seen = /* @__PURE__ */ new Set();
    const collected = [];
    for (const t of titles) {
      if (seen.has(t))
        continue;
      seen.add(t);
      const hits = this.headingIndex.findCollectedElsewhere(file.path, t);
      if (hits.length > 0)
        collected.push(t);
    }
    if (collected.length === 0)
      return;
    const el = createEl("div", { cls: "hd-paste-notice" });
    if (collected.length === 1) {
      const t = collected[0];
      const hits = this.headingIndex.findCollectedElsewhere(file.path, t);
      const target = hits[0];
      const files = [...new Set(hits.map((h) => h.filePath.split("/").pop() ?? h.filePath))];
      const where = files.length <= 2 ? `\u300A${files.join("\u300B\u300A")}\u300B` : `\u5171 ${files.length} \u7BC7\u6587\u6863`;
      el.createSpan({
        text: `\u{1F4DA}\u300A${t}\u300B\u4F60\u4E4B\u524D\u5DF2\u6536\u5F55\u8FC7\uFF08\u5728${where}\uFF09\u3002\u8FD9\u6B21\u7C98\u8D34\u4E0D\u4F1A\u91CD\u590D\u521B\u5EFA\u3002`,
        cls: "hd-paste-notice-msg"
      });
      this.appendPasteActions(el, t, file, target);
    } else {
      const preview = collected.slice(0, 3).map((t) => `\u300A${t}\u300B`).join("\u3001");
      const tail = collected.length > 3 ? ` \u7B49 ${collected.length} \u4E2A` : `${collected.length} \u4E2A`;
      el.createSpan({
        text: `\u{1F4DA} \u8FD9 ${tail}\u6807\u9898\u4F60\u4E4B\u524D\u90FD\u6536\u5F55\u8FC7\uFF1A${preview}${collected.length > 3 ? " \u7B49" : ""}\u3002`,
        cls: "hd-paste-notice-msg"
      });
      const list = el.createEl("div", { cls: "hd-paste-notice-list" });
      for (const t of collected) {
        const hits = this.headingIndex.findCollectedElsewhere(file.path, t);
        const target = hits[0];
        const row = list.createEl("div", { cls: "hd-paste-notice-row" });
        row.createSpan({ text: `\u300A${t}\u300B`, cls: "hd-paste-notice-title" });
        this.appendPasteActions(row, t, file, target, true);
      }
    }
    new import_obsidian7.Notice(el, 8e3);
    this.updateStatusBar();
  }
  // coreTitle → 上次提示时间戳
  handleInputCheck(file, editor) {
    if (!this.headingIndex.isReady())
      return;
    const path = file.path;
    const prev = this.inputSnapshot.get(path) ?? /* @__PURE__ */ new Set();
    const text = editor.getValue();
    const lines = text.split(/\r?\n/);
    const cur = /* @__PURE__ */ new Set();
    for (const line of lines) {
      const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
      if (!m)
        continue;
      const title = m[2].trim();
      if (title.length < (this.settings.minTitleLength ?? 1))
        continue;
      const core = this.headingIndex.computeCoreTitle(title);
      if (core)
        cur.add(core);
    }
    const added = [];
    for (const core of cur) {
      if (!prev.has(core))
        added.push(core);
    }
    this.inputSnapshot.set(path, cur);
    if (added.length === 0)
      return;
    const now = Date.now();
    for (const core of added) {
      const last = this.inputNotifiedRecently.get(core) ?? 0;
      if (now - last < 3e3)
        continue;
      const hits = this.headingIndex.findCollectedElsewhere(path, core);
      if (hits.length === 0)
        continue;
      this.inputNotifiedRecently.set(core, now);
      const where = [
        ...new Set(hits.map((h) => h.filePath.split("/").pop() ?? h.filePath))
      ];
      const whereText = where.length <= 2 ? `\u300A${where.join("\u300B\u300A")}\u300B` : `\u5171 ${where.length} \u7BC7\u6587\u6863`;
      const el = createEl("div", { cls: "hd-paste-notice" });
      el.createSpan({
        text: `\u26A0\uFE0F \u4F60\u521A\u8F93\u5165\u7684\u300A${core}\u300B\u5E93\u91CC\u5DF2\u6536\u5F55\u8FC7\uFF08\u5728${whereText}\uFF09\u3002`,
        cls: "hd-paste-notice-msg"
      });
      this.appendPasteActions(el, core, file, hits[0]);
      new import_obsidian7.Notice(el, 8e3);
    }
    this.updateStatusBar();
  }
  /** #3 在粘贴提示里追加「查看原文档 / 忽略此标题」按钮 */
  appendPasteActions(parent, title, file, target, skipIgnore = false) {
    const actions = parent.createEl("span", { cls: "hd-paste-notice-actions" });
    const viewBtn = actions.createEl("button", { text: "\u67E5\u770B\u539F\u6587\u6863", cls: "hd-paste-btn" });
    viewBtn.addEventListener("click", () => {
      if (target)
        this.jumpToHeading(target.filePath, target.position.startLine);
    });
    if (!skipIgnore) {
      const ignoreBtn = actions.createEl("button", { text: "\u5FFD\u7565\u6B64\u6807\u9898", cls: "hd-paste-btn hd-paste-btn-warn" });
      ignoreBtn.addEventListener("click", async () => {
        const info = {
          original: title,
          normalized: normalize(title),
          coreTitle: this.headingIndex.computeCoreTitle(title),
          level: 1,
          filePath: file.path,
          position: { startLine: 0, startCol: 0, endLine: 0, endCol: 0 }
        };
        await this.ignoreHeading(info);
      });
    }
  }
  /** 缺口 E：状态栏常驻显示当前文档"已收录 N 处"，不依赖编辑器可见性 */
  updateStatusBar() {
    if (!this.statusBarItem)
      return;
    if (!this.settings.statusBarCollectedCount) {
      this.statusBarItem.setText("\u5927\u7EB2\u68C0\u6D4B: \u5C31\u7EEA");
      return;
    }
    if (!this.headingIndex.isReady()) {
      this.statusBarItem.setText("\u5927\u7EB2\u68C0\u6D4B: \u7D22\u5F15\u4E2D\u2026");
      return;
    }
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      this.statusBarItem.setText("\u{1F4DA} \u65E0\u6D3B\u52A8\u6587\u6863");
      return;
    }
    const infos = this.headingIndex.getFileHeadings(file.path);
    let count = 0;
    const matchedTitles = /* @__PURE__ */ new Set();
    for (const h of infos) {
      const hits = this.headingIndex.findCollectedElsewhere(file.path, h.original);
      if (hits.length > 0) {
        count++;
        matchedTitles.add(h.coreTitle);
      }
    }
    if (count === 0) {
      this.statusBarItem.setText("\u{1F4DA} \u672C\u6587\u6682\u65E0\u5DF2\u6536\u5F55\u6807\u9898");
    } else {
      this.statusBarItem.setText(`\u{1F4DA} \u672C\u6587 ${count} \u5904\u5DF2\u6536\u5F55\u8FC7`);
    }
  }
  /** 设置项切换 statusBarCollectedCount 时调用：立即刷新可见性 */
  updateStatusBarVisibility() {
    this.updateStatusBar();
  }
  /** 状态栏点击：弹可观测面板（来源/耗时/重建次数/命中率/缓存大小/统计） */
  async openCachePanel() {
    const idx = this.headingIndex;
    if (!idx.isReady()) {
      new import_obsidian7.Notice("\u5927\u7EB2\u7D22\u5F15\u5C1A\u672A\u5C31\u7EEA\u3002");
      return;
    }
    const stats = idx.getStats();
    const srcMap = {
      cache: "\u2705 \u547D\u4E2D\u7F13\u5B58\uFF08\u672A\u91CD\u5EFA\uFF09",
      rebuild: "\u{1F504} \u5168\u91CF\u91CD\u5EFA\uFF08\u7F13\u5B58\u5931\u6548/\u65E0\u7F13\u5B58\uFF09",
      none: "\u26AA \u65E0\u7F13\u5B58"
    };
    const source = srcMap[idx.cacheLoadedFrom] ?? "\u672A\u77E5";
    const savedAt = idx.cacheSavedAt ? new Date(idx.cacheSavedAt).toLocaleString("zh-CN") : "\uFF08\u672C\u6B21\u5C1A\u672A\u5199\u76D8\uFF09";
    const loadMs = idx.lastCacheLoadDurationMs ? `${idx.lastCacheLoadDurationMs} ms` : "\u2014";
    const rebuildMs = idx.lastRebuildDurationMs ? `${idx.lastRebuildDurationMs} ms` : "\u2014";
    const totalLookups = idx.cacheHitCount + idx.cacheMissCount;
    const hitRate = totalLookups > 0 ? `${Math.round(idx.cacheHitCount / totalLookups * 100)}%` : "\uFF08\u6682\u65E0\u6570\u636E\uFF09";
    const cacheSize = await this.cacheManager.getCacheSizeKB();
    const lines = [
      `\u7F13\u5B58\u6765\u6E90\uFF1A${source}`,
      `\u4E0A\u6B21\u5199\u76D8\uFF1A${savedAt}`,
      `\u7F13\u5B58\u5927\u5C0F\uFF1A${cacheSize} KB`,
      `\u672C\u6B21\u7F13\u5B58\u52A0\u8F7D\u8017\u65F6\uFF1A${loadMs}`,
      `\u4E0A\u6B21\u5168\u91CF\u91CD\u5EFA\u8017\u65F6\uFF1A${rebuildMs}`,
      `\u91CD\u5EFA\u6B21\u6570\uFF08\u672C\u6B21\u542F\u52A8\uFF09\uFF1A${idx.rebuildCount}`,
      `\u7F13\u5B58\u547D\u4E2D\u7387\uFF1A${hitRate}\uFF08\u547D\u4E2D ${idx.cacheHitCount} / \u672A\u547D\u4E2D ${idx.cacheMissCount}\uFF09`,
      `\u6807\u9898\u603B\u6570\uFF1A${stats.totalHeadings}`,
      `\u7CBE\u786E\u91CD\u590D\u7EC4\uFF1A${stats.exactDupGroups}`,
      `\u8DE8\u6587\u6863\u91CD\u590D\u6807\u9898\uFF1A${stats.crossDocTitles}`,
      `\u76F8\u4F3C\u7EC4\uFF1A${stats.similarGroups}`
    ];
    const el = createEl("div", { cls: "hd-cache-panel" });
    el.createSpan({ text: "\u{1F4CA} \u5927\u7EB2\u7D22\u5F15\u53EF\u89C2\u6D4B\u9762\u677F", cls: "hd-cache-panel-title" });
    const pre = el.createEl("pre", { cls: "hd-cache-panel-body", text: lines.join("\n") });
    const copyBtn = el.createEl("button", { text: "\u590D\u5236\u8BCA\u65AD\u4FE1\u606F", cls: "hd-paste-btn" });
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        new import_obsidian7.Notice("\u5DF2\u590D\u5236\u8BCA\u65AD\u4FE1\u606F\u5230\u526A\u8D34\u677F\u3002", 3e3);
      } catch {
        new import_obsidian7.Notice("\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u62E9\u6587\u672C\u3002", 3e3);
      }
    });
    new import_obsidian7.Notice(el, 12e3);
  }
  async loadCachedIndex() {
    await this.cacheManager.load();
  }
  async saveCachedIndex() {
    await this.cacheManager.save();
  }
  // ===== 视图管理 =====
  async activateWordCountView() {
    const { workspace } = this.app;
    let leaf = null;
    const leaves = workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = workspace.getRightLeaf(false);
      if (leaf) {
        await leaf.setViewState({
          type: WORD_COUNT_VIEW_TYPE,
          active: true
        });
      }
    }
    if (leaf) {
      workspace.revealLeaf(leaf);
    }
  }
  async activateBrowserView() {
    const { workspace } = this.app;
    let leaf = null;
    const leaves = workspace.getLeavesOfType(DUP_BROWSER_VIEW_TYPE);
    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = workspace.getRightLeaf(false);
      if (leaf) {
        await leaf.setViewState({
          type: DUP_BROWSER_VIEW_TYPE,
          active: true
        });
      }
    }
    if (leaf) {
      workspace.revealLeaf(leaf);
      const rebuilt = await this.headingIndex.rebuildIfDirty();
      if (rebuilt) {
        this.scheduleCacheSave();
        this.highlighter.invalidate();
      }
      const view = leaf.view;
      if (view instanceof DuplicateBrowserView) {
        view.setDefaultCollapsed(this.settings.defaultCollapsed);
      }
    }
  }
  /** 打开"搜索大纲是否重复"模态：手动粘贴/输入标题即时查询库内重复 */
  openSearchModal() {
    if (!this.headingIndex.isReady()) {
      new import_obsidian7.Notice("\u5927\u7EB2\u7D22\u5F15\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u5019\u518D\u8BD5\u3002");
      return;
    }
    new HeadingSearchModal(this.app, this.headingIndex, (info) => this.ignoreHeading(info)).open();
  }
  /** 刷新已打开的重复大纲浏览器视图（设置变更后即时生效） */
  refreshBrowserView() {
    const leaves = this.app.workspace.getLeavesOfType(DUP_BROWSER_VIEW_TYPE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof DuplicateBrowserView) {
        view.refresh();
      }
    }
  }
  /**
   * 强制刷新所有依赖索引的视图（字数视图 + 重复浏览器）。
   * 用于缓存加载/重建完成的收尾，避免"索引已就绪但视图因 ready 边沿
   * 时序竞争未被通知"而长期停留在未就绪/空状态。
   */
  forceRefreshViews() {
    const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
    for (const leaf of wcLeaves) {
      leaf.view?.refresh?.();
    }
    this.refreshBrowserView();
  }
  // ===== 命令实现 =====
  async checkCurrentFileDuplicates() {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new import_obsidian7.Notice("\u6CA1\u6709\u6253\u5F00\u7684\u6587\u4EF6\u3002");
      return;
    }
    const fileHeadings = this.headingIndex.getFileHeadings(file.path);
    if (fileHeadings.length === 0) {
      new import_obsidian7.Notice("\u5F53\u524D\u6587\u4EF6\u6CA1\u6709\u6807\u9898\u3002");
      return;
    }
    let dupCount = 0;
    let simCount = 0;
    for (const h of fileHeadings) {
      const status = this.headingIndex.getDuplicateStatus(h.coreTitle);
      if (status === "exact")
        dupCount++;
      if (status === "similar")
        simCount++;
    }
    new import_obsidian7.Notice(
      `\u5F53\u524D\u6587\u4EF6\uFF1A${dupCount} \u4E2A\u5B8C\u5168\u91CD\u590D\u6807\u9898\uFF0C${simCount} \u4E2A\u76F8\u4F3C\u6807\u9898\u3002`
    );
  }
  async compareHeadingContent(editor, view) {
    const file = view.file;
    if (!file) {
      new import_obsidian7.Notice("\u6CA1\u6709\u6253\u5F00\u7684\u6587\u4EF6\u3002");
      return;
    }
    const cursor = editor.getCursor();
    const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
    if (!headingInfo) {
      new import_obsidian7.Notice("\u8BF7\u5C06\u5149\u6807\u653E\u5728\u6807\u9898\u884C\u4E0A\u3002");
      return;
    }
    const allRelated = this.headingIndex.getAllRelated(headingInfo.coreTitle);
    const others = allRelated.filter(
      (h) => !(h.filePath === file.path && h.position.startLine === headingInfo.position.startLine)
    );
    if (others.length === 0) {
      new import_obsidian7.Notice("\u6CA1\u6709\u627E\u5230\u4E0E\u6B64\u6807\u9898\u91CD\u590D\u6216\u76F8\u4F3C\u7684\u6807\u9898\u3002");
      return;
    }
    try {
      const localContent = await this.app.vault.read(file);
      const localText = DiffEngine.extractHeadingContent(localContent, headingInfo);
      const targets = [];
      for (const other of others) {
        const otherFile = this.app.vault.getAbstractFileByPath(other.filePath);
        if (!(otherFile instanceof import_obsidian7.TFile))
          continue;
        const similarity = this.headingIndex.getSimilarity(
          headingInfo.coreTitle,
          other.coreTitle
        );
        targets.push({
          file: otherFile,
          headingInfo: other,
          similarity
        });
      }
      if (targets.length === 0) {
        new import_obsidian7.Notice("\u65E0\u6CD5\u8BFB\u53D6\u8FDC\u7A0B\u6587\u4EF6\u3002");
        return;
      }
      const firstTarget = targets[0];
      const remoteContent = await this.app.vault.read(firstTarget.file);
      const remoteText = DiffEngine.extractHeadingContent(
        remoteContent,
        firstTarget.headingInfo
      );
      const { result: diffResult, summary } = DiffEngine.computeDiff(
        localText,
        remoteText,
        file.path,
        firstTarget.file.path,
        headingInfo.original,
        firstTarget.headingInfo.original,
        firstTarget.similarity,
        { ignoreWhitespace: this.settings.flatIgnoreWhitespace },
        this.contentStartOffset(headingInfo),
        this.contentStartOffset(firstTarget.headingInfo)
      );
      const modal = new DiffModal(
        this.app,
        this,
        diffResult,
        summary,
        targets,
        () => {
          this.mergeExporter.previewAndMerge(headingInfo, allRelated);
        },
        headingInfo,
        // ← 编辑器模式：固定左侧（光标所在标题）引用，供卡片统计正文字数
        file,
        // ← 编辑器模式：固定左侧文件
        allRelated
      );
      modal.open();
    } catch (e) {
      console.error("Diff compare error:", e);
      const errMsg = e instanceof Error ? e.message : String(e);
      new import_obsidian7.Notice(`\u5DEE\u5F02\u5BF9\u6BD4\u5931\u8D25: ${errMsg}`);
    }
  }
  /**
   * 直接对比多个标题的章节内容（从浏览器面板触发，不依赖光标位置）。
   * @param headingInfos - 至少 2 个 HeadingInfo，第一个作为左侧基准
   */
  async openDirectContentDiff(headingInfos) {
    if (headingInfos.length < 2) {
      new import_obsidian7.Notice("\u81F3\u5C11\u9700\u8981 2 \u4E2A\u6807\u9898\u624D\u80FD\u5BF9\u6BD4\u5185\u5BB9\u3002");
      return;
    }
    try {
      const localInfo = headingInfos[0];
      const localFile = this.app.vault.getAbstractFileByPath(localInfo.filePath);
      if (!(localFile instanceof import_obsidian7.TFile)) {
        new import_obsidian7.Notice(`\u627E\u4E0D\u5230\u6587\u4EF6: ${localInfo.filePath}`);
        return;
      }
      const localContent = await this.app.vault.read(localFile);
      const localText = DiffEngine.extractHeadingContent(localContent, localInfo);
      const targets = [];
      for (let i = 1; i < headingInfos.length; i++) {
        const other = headingInfos[i];
        const otherFile = this.app.vault.getAbstractFileByPath(other.filePath);
        if (!(otherFile instanceof import_obsidian7.TFile))
          continue;
        const similarity = this.headingIndex.getSimilarity(
          localInfo.coreTitle,
          other.coreTitle
        );
        targets.push({
          file: otherFile,
          headingInfo: other,
          similarity
        });
      }
      if (targets.length === 0) {
        new import_obsidian7.Notice("\u65E0\u6CD5\u8BFB\u53D6\u4EFB\u4F55\u5BF9\u6BD4\u76EE\u6807\u6587\u4EF6\u3002");
        return;
      }
      const firstTarget = targets[0];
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
        { ignoreWhitespace: this.settings.flatIgnoreWhitespace },
        this.contentStartOffset(localInfo),
        this.contentStartOffset(firstTarget.headingInfo)
      );
      const modal = new DiffModal(
        this.app,
        this,
        diffResult,
        summary,
        targets,
        () => {
          this.mergeExporter.previewAndMerge(localInfo, headingInfos);
        },
        localInfo,
        // ← 直接模式：固定左侧引用
        localFile,
        // ← 直接模式：固定左侧文件
        headingInfos
        // ← 所有相关标题（用于合并预览）
      );
      modal.open();
    } catch (e) {
      console.error("Direct content diff error:", e);
      const errMsg = e instanceof Error ? e.message : String(e);
      new import_obsidian7.Notice(`\u5185\u5BB9\u5BF9\u6BD4\u5931\u8D25: ${errMsg}`);
    }
  }
  /**
   * 从字数视图角标触发对比：给定当前文件+起始行 + 其它文件命中列表，
   * 构造 HeadingInfo 序列并复用 openDirectContentDiff。
   * v2.0.48 字数视图「对比」按钮调用入口。
   */
  async openHeadingDiffFromView(filePath, startLine, hits) {
    if (!this.headingIndex.isReady()) {
      new import_obsidian7.Notice("\u5927\u7EB2\u7D22\u5F15\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u5019\u518D\u8BD5\u3002");
      return;
    }
    const localInfo = this.headingIndex.getHeadingAtCursor(filePath, startLine);
    if (!localInfo) {
      new import_obsidian7.Notice("\u65E0\u6CD5\u5B9A\u4F4D\u5F53\u524D\u6807\u9898\uFF0C\u53EF\u80FD\u5DF2\u88AB\u5220\u9664\u6216\u5FFD\u7565\u3002");
      return;
    }
    const all = [localInfo, ...hits];
    await this.openDirectContentDiff(all);
  }
  async mergeHeadingContent(editor, view) {
    const file = view.file;
    if (!file) {
      new import_obsidian7.Notice("\u6CA1\u6709\u6253\u5F00\u7684\u6587\u4EF6\u3002");
      return;
    }
    const cursor = editor.getCursor();
    const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
    if (!headingInfo) {
      new import_obsidian7.Notice("\u8BF7\u5C06\u5149\u6807\u653E\u5728\u6807\u9898\u884C\u4E0A\u3002");
      return;
    }
    const allRelated = this.headingIndex.getAllRelated(headingInfo.coreTitle);
    if (allRelated.length < 2) {
      new import_obsidian7.Notice("\u6CA1\u6709\u8DB3\u591F\u7684\u5173\u8054\u6807\u9898\u53EF\u5408\u5E76\u3002");
      return;
    }
    await this.mergeExporter.showMergeSelector(headingInfo, allRelated);
  }
  // ===== 忽略功能 =====
  async ignoreAtCursor(editor, view) {
    const file = view.file;
    if (!file)
      return;
    const cursor = editor.getCursor();
    const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
    if (!headingInfo) {
      new import_obsidian7.Notice("\u8BF7\u5C06\u5149\u6807\u653E\u5728\u6807\u9898\u884C\u4E0A\u3002");
      return;
    }
    await this.ignoreHeading(headingInfo);
  }
  async ignoreHeading(headingInfo) {
    const coreTitle = headingInfo.coreTitle;
    if (this.headingIndex.isIgnored(coreTitle)) {
      new import_obsidian7.Notice("\u6B64\u6807\u9898\u5DF2\u7ECF\u88AB\u5FFD\u7565\u4E86\u3002");
      return;
    }
    this.settings.ignoredTitles = [...this.settings.ignoredTitles, coreTitle];
    const entry = {
      target: coreTitle,
      original: headingInfo.original,
      coreTitle,
      filePath: headingInfo.filePath,
      scope: "global",
      ignoredAt: Date.now()
    };
    this.settings.ignoredHeadings.push(entry);
    this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
    await this.saveSettings();
    this.highlighter.invalidate();
    new import_obsidian7.Notice(`\u5DF2\u5FFD\u7565\u6807\u9898\uFF1A"${headingInfo.original}"`);
  }
  /** 取消忽略某个标题 */
  async unignoreHeading(coreTitle) {
    this.settings.ignoredTitles = this.settings.ignoredTitles.filter((t) => t !== coreTitle);
    this.settings.ignoredHeadings = this.settings.ignoredHeadings.filter(
      (h) => h.coreTitle !== coreTitle
    );
    this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
    await this.saveSettings();
    this.highlighter.invalidate();
    new import_obsidian7.Notice("\u5DF2\u53D6\u6D88\u5FFD\u7565\u6807\u9898");
  }
  /** 清除所有忽略的标题 */
  async clearIgnored() {
    this.settings.ignoredTitles = [];
    this.settings.ignoredHeadings = [];
    this.headingIndex.setIgnoredTitlesFromHeadings([]);
    await this.saveSettings();
    this.highlighter.invalidate();
    new import_obsidian7.Notice("\u5DF2\u6E05\u9664\u6240\u6709\u5FFD\u7565\u7684\u6807\u9898");
  }
  /** 获取已忽略的标题列表（用于设置页管理 UI） */
  getIgnoredHeadings() {
    return [...this.settings.ignoredHeadings];
  }
  // ===== 报告生成 =====
  showAllDuplicates() {
    const exactGroups = this.headingIndex.getExactGroups();
    const similarGroups = this.headingIndex.getSimilarGroups();
    const lines = [];
    lines.push(`# \u91CD\u590D\u5927\u7EB2\u68C0\u6D4B\u62A5\u544A`);
    lines.push(`_\u751F\u6210\u65F6\u95F4: ${(/* @__PURE__ */ new Date()).toLocaleString("zh-CN")}_`);
    lines.push("");
    const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
    lines.push(`## \u{1F4CA} \u7EDF\u8BA1\u6458\u8981`);
    lines.push(`- \u5B8C\u5168\u91CD\u590D\u7EC4: ${exactGroups.size} \u7EC4\uFF0C\u5171 ${totalExactHeadings} \u4E2A\u6807\u9898`);
    lines.push(`- \u76F8\u4F3C\u6807\u9898\u7EC4: ${similarGroups.length} \u7EC4`);
    lines.push(`- \u5168\u5E93\u6807\u9898\u603B\u6570: ${this.headingIndex.getAllHeadings().length}`);
    lines.push("");
    lines.push(`---`);
    lines.push("");
    lines.push(`## \u{1F534} \u5B8C\u5168\u91CD\u590D (${exactGroups.size} \u7EC4)`);
    lines.push("");
    for (const [title, infos] of exactGroups) {
      lines.push(`### "${title}" (\u51FA\u73B0 ${infos.length} \u6B21)`);
      for (const info of infos) {
        lines.push(`- [[${info.filePath}]] (\u7B2C ${info.position.startLine + 1} \u884C)`);
      }
      lines.push("");
    }
    if (similarGroups.length > 0) {
      lines.push(`---`);
      lines.push("");
      lines.push(`## \u{1F7E0} \u76F8\u4F3C\u6807\u9898\u7EC4 (${similarGroups.length} \u7EC4)`);
      lines.push("");
      for (const group of similarGroups) {
        const titles = Array.from(group);
        lines.push(`### \u76F8\u4F3C\u7EC4 (${titles.length} \u4E2A\u76F8\u4F3C\u6807\u9898)`);
        for (const title of titles) {
          lines.push(`- "${title}"`);
        }
        lines.push("");
      }
    }
    const content = lines.join("\n");
    const fileName = `\u91CD\u590D\u5927\u7EB2\u62A5\u544A-${Date.now()}.md`;
    this.app.vault.create(fileName, content).then((newFile) => {
      this.app.workspace.getLeaf("tab").openFile(newFile);
      new import_obsidian7.Notice("\u91CD\u590D\u62A5\u544A\u5DF2\u751F\u6210\uFF01");
    });
  }
  async exportHtmlReport() {
    const exactGroups = this.headingIndex.getExactGroups();
    const similarGroups = this.headingIndex.getSimilarGroups();
    const totalHeadings = this.headingIndex.getAllHeadings().length;
    const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
    const totalSimilarTitles = similarGroups.reduce((s, g) => s + g.size, 0);
    let html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>\u91CD\u590D\u5927\u7EB2\u68C0\u6D4B\u62A5\u544A</title>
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
<h1>\u{1F4CB} \u91CD\u590D\u5927\u7EB2\u68C0\u6D4B\u62A5\u544A</h1>
<p class="meta">\u751F\u6210\u65F6\u95F4: ${(/* @__PURE__ */ new Date()).toLocaleString("zh-CN")} | \u5168\u5E93\u6807\u9898\u603B\u6570: ${totalHeadings}</p>

<div class="stat-box">
<div class="stat-item"><div class="stat-num exact">${exactGroups.size}</div><div class="stat-label">\u5B8C\u5168\u91CD\u590D\u7EC4</div></div>
<div class="stat-item"><div class="stat-num exact">${totalExactHeadings}</div><div class="stat-label">\u91CD\u590D\u6807\u9898\u6570</div></div>
<div class="stat-item"><div class="stat-num similar">${similarGroups.length}</div><div class="stat-label">\u76F8\u4F3C\u6807\u9898\u7EC4</div></div>
<div class="stat-item"><div class="stat-num similar">${totalSimilarTitles}</div><div class="stat-label">\u76F8\u4F3C\u6807\u9898\u6570</div></div>
</div>

<h2>\u{1F534} \u5B8C\u5168\u91CD\u590D (${exactGroups.size} \u7EC4)</h2>
`;
    for (const [title, infos] of exactGroups) {
      html += `<div class="group-box"><h3>"${this.escapeHtml(title)}" \u2014 ${infos.length} \u6B21\u51FA\u73B0</h3><ul>`;
      for (const info of infos) {
        html += `<li><span class="file-link">${this.escapeHtml(info.filePath)}</span> (\u7B2C ${info.position.startLine + 1} \u884C)</li>`;
      }
      html += `</ul></div>
`;
    }
    if (similarGroups.length > 0) {
      html += `<h2>\u{1F7E0} \u76F8\u4F3C\u6807\u9898\u7EC4 (${similarGroups.length} \u7EC4)</h2>
`;
      for (const group of similarGroups) {
        const titles = Array.from(group);
        html += `<div class="group-box similar-group"><h3>${titles.length} \u4E2A\u76F8\u4F3C\u6807\u9898</h3><ul>`;
        for (const title of titles) {
          html += `<li>"${this.escapeHtml(title)}"</li>`;
        }
        html += `</ul></div>
`;
      }
    }
    html += `</body></html>`;
    const fileName = `\u91CD\u590D\u5927\u7EB2\u62A5\u544A-${Date.now()}.html`;
    const file = await this.app.vault.create(fileName, html);
    this.app.workspace.getLeaf("tab").openFile(file);
    new import_obsidian7.Notice("HTML \u62A5\u544A\u5DF2\u5BFC\u51FA\uFF01");
  }
  escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  // ===== 点击重复标题的跳转与交互 =====
  /** 跳转到指定标题所在的文件与行 */
  async navigateToHeading(info) {
    const file = this.app.vault.getAbstractFileByPath(info.filePath);
    if (!(file instanceof import_obsidian7.TFile))
      return;
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
    const view = leaf.view;
    if (view instanceof import_obsidian7.MarkdownView) {
      const editor = view.editor;
      const line = info.position.startLine;
      editor.setCursor({ line, ch: 0 });
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    }
    this.refreshWordCountView();
  }
  /**
   * 点击重复标题后弹出菜单：列出所有重复/相似位置，可点击跳转、对比或忽略。
   */
  openDuplicateLocationMenu(coreTitle, filePath, line, evt) {
    const related = this.headingIndex.getAllRelated(coreTitle);
    if (related.length === 0)
      return;
    const selfStartLine = line - 1;
    const isSelf = (h) => h.filePath === filePath && h.position.startLine === selfStartLine;
    const menu = new import_obsidian7.Menu();
    menu.addItem(
      (item) => item.setTitle(
        related.length === 1 ? "1 \u5904\u91CD\u590D / \u76F8\u4F3C" : `${related.length} \u5904\u91CD\u590D / \u76F8\u4F3C`
      ).setDisabled(true)
    );
    menu.addSeparator();
    for (const h of related) {
      menu.addItem((item) => {
        const loc = `${h.filePath} : \u7B2C ${h.position.startLine + 1} \u884C`;
        item.setTitle(isSelf(h) ? `\uFF08\u672C\u6587\uFF09${loc}` : loc);
        item.setIcon(isSelf(h) ? "dot" : "file");
        item.onClick(() => {
          this.navigateToHeading(h);
        });
      });
    }
    const status = this.headingIndex.getDuplicateStatus(coreTitle);
    if (status !== "none") {
      menu.addSeparator();
      const ordered = [...related].sort((a, b) => (isSelf(a) ? -1 : 0) - (isSelf(b) ? -1 : 0));
      menu.addItem(
        (item) => item.setTitle("\u5BF9\u6BD4\u5927\u7EB2\u5185\u5BB9").setIcon("columns").onClick(() => {
          this.openDirectContentDiff(ordered);
        })
      );
      menu.addItem(
        (item) => item.setTitle("\u5FFD\u7565\u6B64\u6807\u9898").setIcon("circle-slash").onClick(() => {
          const selfInfo = related.find(isSelf);
          if (selfInfo)
            this.ignoreHeading(selfInfo);
        })
      );
    }
    menu.showAtMouseEvent(evt);
  }
  // ===== CSS 动态样式 =====
  updateDynamicStyles() {
    const root = document.documentElement;
    root.style.setProperty("--hdd-exact-bg", this.settings.highlightColorExact);
    root.style.setProperty("--hdd-similar-bg", this.settings.highlightColorSimilar);
  }
};
