# 31 · M3-7：书架（01 最大的一件）+ 真 store 落地 + 冒烟替身结构补 header

> 阶段：M3。第八个 01 搬迁件，也是 01 里最大的一件（143.5KB / 闭包 48 文件）。
> 闸门：tsc 0 / 单测 86 全绿 / 生产构建成功 / 冒烟 20 个视图 20 通过（书架 414 节点 / 25.7KB）。

## 一、这一批真正的门槛不是文件数，是「中央状态 store」

书架 `onOpen` 第一句（第 211 行）是：

```ts
this.unsub = this.plugin.store.subscribe(() => this.refresh());
```

**没有 `?.`。** 所以 `plugin.store` 必须是真实例，不能是类型 shim。

M3-5 时我把 `ports/01/store.ts` 写成纯类型 shim（只留 `ChangelogState` 接口），当时是对的 —— 阅读日历只要状态形状。这一批按当时的约定**把它整份换成真文件**（3.7KB，含运行期 `ChangelogStore` 类），shim 白名单同步从 6 条回到 5 条。

`host.ts` 里造一个实例给宿主：`const store = new ChangelogStore()`。后面搬浏览器/右栏/仪表盘时共用这同一个 —— 三个视图"一处切月份、三处联动"才有意义。

## 二、`readingProfileRefresh` 是硬调用，必须实现

书架第 3082 行（改完阅读状态后）：

```ts
this.plugin.readingProfileRefresh(); // 联动刷新阅读画像视图
```

旧主类的实现是 `getLeavesOfType(READING_PROFILE_VIEW_TYPE)` 再逐个 `view.refresh()`。所以：

- `ChangelogAppPort.workspace` 新增 `getLeavesOfType(type): Array<{ view: unknown }>`（只读遍历，不创建 leaf）；
- `host.readingProfileRefresh()` 照旧逻辑走，但**不用 `instanceof`** —— 那个类在别的模块里，用 `instanceof` 会把两个模块的类型绑在一起；认"有 `refresh` 方法"即可。

## 三、`changeSource` 故意不给，但类型必须写出来

书架对后端的用法（3 处）全都判过空：`src?.getAllEntries`、`const getAllEntries = src?.getAllEntries` + `if (!getAllEntries) 降级文案`。所以后端没搬时书架会显示「高频访问榜为快照后端专属」，不是崩。

但**类型不能省**。这里踩了一个典型坑：

```ts
const src = this.plugin.changeSource;          // 若 changeSource 落在索引签名 any 上
const getAllEntries = src?.getAllEntries;      // → any
const entries = await getAllEntries();         // → any
entries.map((e) => ({ path: e.path }))         // → TS7006 × 4（e / x / a / b 全无类型）
```

修法：在 `ports/01/main.ts` shim 上显式声明 `changeSource?: ChangeSource`，`models.ts` 里补 `ChangeSource` / `FileHistory` / `FileVersion` / `SnapshotIndexEntry` 四个类型（逐字段抄旧定义）。

> `ChangeSource` 只声明**搬迁件真调用到的成员**（版本链、取全文、恢复/忽略版本、快照安全网、`getAllEntries`），全抄会把 `Period`/`VaultStateAtDate`/`StaleResult`/`StreakInfo`/`CochangeIndex` 五个未搬类型的依赖一起拉进来。并且成员一律写可选 —— 本仓根本没有 changeSource 实例，任何"必然存在"的签名都是假的。

## 四、冒烟替身的结构缺陷：少了 view-header

书架第一次跑冒烟的结果：

```
ok   vault-changelog-bookshelf      子节点   1 · DOM  0.4KB
     文字：书架视图加载失败: Cannot read properties of undefined (reading 'empty')
```

它"通过"了上一批新加的"至少画一个节点"断言（那个错误提示本身就是一个节点），但**实际是崩的**。

根因在替身，不在搬迁件：书架第 378 行是 `this.containerEl.children[1]` 取内容区 —— 真实 Obsidian 的 `containerEl` 结构是 `[view-header, view-content]`，而替身只塞了一个 contentEl，于是 `children[1]` 是 `undefined`。

修替身：`View` 里先建 `headerEl`（`.view-header`）再建 `contentEl`（`.view-content`），严格照真实结构。

修完同一份代码：

```
ok   vault-changelog-bookshelf      子节点 414 · DOM 25.7KB
     文字：书架 未读 10 · 在读 0 · 已读 0 ▸ 筛选与分组 标签筛选 字数区间 …
```

10 篇未读正好是合成库里的 10 篇笔记 —— 数字对得上，是真渲染。

> 这条和上一批的"0 节点通过"是同一类问题的两面：**闸门的替身也会失真**。"没报错"＋"有一个节点"都不足以证明视图可用，还得看它画出来的数字对不对。以后搬用到 `children[1]` / `containerEl` 直接操作的件，先确认替身结构。

## 五、搬迁账

`views/bookshelf-view.ts`（id `vault-changelog-bookshelf`「仓库书架」）

- 闭包 **48 文件**，新搬 **14 个**（约 143KB）：`backends/{diff,diff-guards}` + `core/{audit-log,bookshelf-scope,reading-note-stats}` + `ui/{action-toast,book-list-modal,file-history-modal,open-note,reading-detail-modal,version-sparkline,word-range-dist}` + `utils/word-count-core` + 视图本体。
- 样式 **98.3KB**（700 类名 / 1175 规则）—— 单件最大，但是 01 最后一个"大块"。
- 冒烟 414 节点 / 25.7KB。

| 项 | 结果 |
|---|---|
| `npx tsc --noEmit` | **0 错** |
| 单测 | **86 / 86** |
| 生产构建 | `main.js` 991.0KB · `styles.css` 699.8KB |
| 冒烟 | **20 / 20** |
| 整包样式重复率 | 9 / 3260 = **0.3%** |
| 视图进度 | 03 **12/12**；01 **8/22**；02 **0/17** |
| 已部署 | 测试库 |

## 六、这一批没做的（记账）

- `changeSource`（git / 快照后端）仍没搬：书架的版本链、历史、恢复、高频榜全部走降级分支。这是 01 剩下的最大一块**非视图**资产，`getFileHistory` / `restoreVersion` 一旦要真用，就得整条后端链（`backends/*` + `snapshot-index` + `period`）一起搬，建议单独立项。
- `settings.bookshelf` / `settings.ignoreFolders` 在 host 里还没有对应字段（靠索引签名返回 undefined，`inBookshelfScope` 走默认口径）—— 书架的范围筛选要用真值时得补进 `STATE_FIELDS`。
- 阅读画像的"生成示例笔记"仍会真写库，门面没开写能力（上一批遗留，待拍）。
