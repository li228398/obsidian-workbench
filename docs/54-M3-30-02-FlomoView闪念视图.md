# 54 · M3-30 · 02 FlomoView 闪念视图（06/17）

## 一、背景

M3-29 收尾后，02 剩余 12 个视图未搬。用户授权「从 BrowseView/FlomoView 继续」，本批先做
两个候选的 dry + 写面探测，再选型。结论：**先搬 FlomoView**，BrowseView 押后。

选型依据（写面探测）：

- **BrowseView 写面重**：`BatchActionBar` + `services/batchOrganizeService` 批量操作内部
  调 6 个 plugin 写面方法（`updateBlockInFile` / `retitleCalloutTheme` / `handleRate` /
  `toggleFavorite` / `setCardStatus` / `deleteBlock`，仅 `deleteBlock` 已在 M3-28 接）；
  另有 `ComposeArticleModal` / `ComposeBookModal` 点「生成笔记」走 `composeService` 的
  `vault.createFolder` + `vault.create`（第二档写面，未开）。需单独立项。
- **FlomoView 更轻**：无批量操作、无 Compose 直接渲染；写面只在**缓存元数据**（收藏/评分/
  复制次数/最近访问），不碰用户笔记。可直接搬。

## 二、搬迁

入口 `views/FlomoView/index.tsx`，闭包 **84 文件 → 新搬 34，已存在且字节一致 49**。
样式落点 `FlomoView.css`，已进 styles.css。

壳类 `FlomoViewWrapper` 的写面全部走 `BlockService`（M3-28 已搬）：

- `copyContent` → 剪贴板 + `getCacheManager().updateBlockMeta`（写 dynamic-data.json）；
- `updateMeta` / `toggleFavorite` / `setRating` → `getCacheManager().updateBlockMeta`
  （写缓存元数据，不改 markdown mtime）；
- `showEditModal` / `showDailyInspiration` / `showRandomRoamModal` / `openQuickCapture` /
  `promptDailyReviewIfNeeded` 全是 `?.` 软调用，host 未接 → 降级不崩。

主组件 `FlomoView.tsx` 的 `openCardMenu` 动作全部是排序/升降序（纯视图状态，零写面）。

## 三、通道缺陷（手工补搬）

`components/field-manor/io.ts` 第 4 行 `import type { PastureData } from './model'` 是
纯类型导入，通道对 `import type` 一律「擦掉、不追」，而 `model.ts` 从未进过任何闭包，
导致 tsc `TS2307: Cannot find module './model'`。

`model.ts` 是纯类型 + 纯函数文件（8776 字节，仅 `import type '../types'`，运行时零依赖），
**手工补搬**到 `ports/02/components/field-manor/model.ts`（字节一致，不改 io.ts）。

## 四、宿主 / 门面

无需扩。FlomoView 所需 plugin 成员 `blocks` / `getAllTags` / `openFileAtLine` / `settings`
全部就绪；`settings.flomoShowRelativeTime` 等字段走 DEFAULT_SETTINGS 默认值（有兜底）。

注册：`knowledge/index.ts` 加 `flomo-view` → `FlomoViewWrapper`，显示名「闪念」。

## 五、四关

| 关 | 结果 |
| --- | --- |
| tsc | 0 错（补搬 model.ts 后） |
| 单测 | 99 pass（与 M3-29 一致） |
| 构建 | main.js 3264.6KB · styles.css 1353.1KB（+FlomoView 35 件） |
| 冒烟 | **40/40**（39 → +1 FlomoView） |

## 六、诚实记账

- BrowseView 押后：需立项 `batchOrganizeService` 的 5 个 plugin 写面方法 +
  `vault.create` / `vault.createFolder`（Compose 撰写第二档），与本批 FlomoView 不同档。
- FlomoView 的缓存元数据写面（dynamic-data.json）依赖 `getCacheManager()` 单例，M3-24
  缓存链已就绪；真写落盘仍未实机验证（GUI 死路不变）。
- 遗留不变：settings 持久化、增量扫描、剩余 11 个 02 视图。
