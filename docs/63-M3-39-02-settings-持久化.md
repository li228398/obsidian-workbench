# 63 · M3-39 · 02 settings 持久化

## 一、背景

51 视图全部搬完后，收尾 02 设置持久化。此前 host 的 `loadData` 返空、`saveData` 空写，
02 所有设置改动只在会话内存生效、重开丢失。用户拍板：data.json 持久化（healthCenter 等
数据/缓存键）继续暂缓，**settings 先收尾**。

02 的 settings 写回链路（storage.ts，冻结镜像不动）：
`saveSettings(plugin, settings)` → `savePluginDataKey(plugin, 'highlight-blocks-settings', settings)`
→ `runExclusiveData` → `plugin.loadData()` + `plugin.saveData(data)`。所以只要 host 的
`loadData/saveData` 真实现，02 所有走 storage.ts 的写回（FunctionHubModal/TagManagementPanel/
savedSearchService/ThemeController 等）自动落内核，**搬迁件零改动**。

## 二、方案：整份 PluginSettings 存一个 state 键

02 设置约 50 键，其中 12 个是结构化对象/数组（tagColors/themes/heatmap/glacierSink/
metricThresholds/fsrsWeights/forestCollapsed/directionTags/tagAliases/savedSearches/hubPinned 等）。
内核 settings 桶只支持 8 种标量控件，装不下结构化字段；且 02 设置面板（SettingTab）未搬、
settingsSection 无消费方。故整份 `PluginSettings` 存**一个 state 键** `state.knowledge.pluginSettings`
（与 01「STATE_FIELDS 全走 state 桶」的务实口径一致），settings 桶留待设置面板搬家时再拆标量/结构化。

| 变更 | 处理 |
| --- | --- |
| host `settings` 初始化 | `{...DEFAULT_SETTINGS, ...state.pluginSettings}`，themes 保留 `Array.isArray` 保护 |
| host `loadData` | 返回 02 顶层键视图 `{ "highlight-blocks-settings": host.settings }` |
| host `saveData` | 只取 `highlight-blocks-settings` 写 state 桶，其余数据键暂缓 |
| host `saveSettings` | 软调用（TopographyModal `?.`）补齐，与 saveData 同源 |

## 三、四关

| 关 | 结果 |
| --- | --- |
| tsc | 0 错 |
| 单测 | 99 pass |
| 构建 | main.js 5056.8KB · styles.css 1530.2KB |
| 冒烟 | **51/51** |

## 四、诚实记账

- settings 持久化闭环已通（改设置 → saveSettings → state 桶 → 内核 persist → data.json → 重载读回），
  但 **jsdom 冒烟验证不了「落盘后重开还在」**（替身 saveData 不是真 Obsidian data.json），
  真实落盘待测试库手动重载验证：改一个设置 → 重载插件 → 确认还在。
- 数据键仍暂缓：`highlight-blocks-index`/`scan-records`/`data`/`memory-eco`/`healthCenter` 读不到旧值
  → cacheManager 的旧数据迁移（recoverMetaFromOldData 等）读 `loadData()` 只拿到 settings 键、
  走「无旧数据」跳过，不崩、不迁。这些是「数据持久化收尾」的后续账。
- `normalizePluginSettings` 的 schema 校验未接（host 直接 merge），坏字段由「测试库阶段」容忍，记缺口。
