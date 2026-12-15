# 轨道 B · 三插件数据层首轮只读审查

- 日期：2026-12-06
- 性质：**只读**。没改任何代码，没动任何数据文件。
- 代码基线：02 `高亮块插件仓库`、01 `新仓库变动插件`、03 `大纲重复检测`（03 HEAD `ca29d50`）
- 审查维度：写入原子性 / 损坏恢复 / 并发与锁 / 缓存失效 / 大库性能 / 隐私
- 说明：行号是本次快照，改动后可能位移；判断以文件现状为准。

---

## 一、一页结论

| 维度 | 02 高亮块 | 01 更好的仓库 | 03 大纲重复检测 |
| --- | --- | --- | --- |
| 缓存/数据落盘原子性 | **好**：统一 `AtomicFileWriter`，tmp + rename + 三类失败兜底 + 3 次重试 | **弱**：设置走原生 `saveData`；事件流、去重缓存直接 `adapter.write` | **较好**：索引缓存 tmp+rename；书签/作者收藏/忽略表用唯一 tmp 名 |
| 同文件并发 | **好**：按 filePath 串行队列 + 全局 data.json 锁 | 无（依赖调用方不并发） | 部分：索引缓存单点写；data.json 无锁 |
| 损坏恢复 | **有缺口**：读失败与「文件不存在」都返回 `null`，可能用空壳覆盖原文件 | **有缺口**：`loadSettings` 无 try/catch；坏 JSON 行为未兜底 | **较好**：缓存有「饥饿缓存」判定与重建守卫 |
| 版本化 / 备份 | 只有一次性迁移 `.bak`，无滚动备份 | 无 | 无（但有清缓存重建按钮） |
| 缓存失效 | **有缺口**：`loadDataCached` 是 WeakMap 永久缓存，外部改动不会失效 | 无明显长期缓存 | 索引缓存靠版本+指纹校验，另有后台补扫 |
| 性能 | 500ms 防抖 + 批量缓冲 + 分片，方向正确 | 事件流全量重写 JSON | 大库首启全量重建（历史实测 30s+），已做饥饿缓存防误载 |
| 隐私 | 诊断/日志含路径与文件名 | 错误日志面板含路径 | 报告含路径 |

一句话：**03 的缓存层是三插件里做得最扎实的；02 的写入层扎实但「读坏了怎么办」是缺口；01 在设置与事件流这两条落盘路径上最薄。**

---

## 二、02 高亮块

### 2.1 已经做对的部分（不用动）

- `src\utils\dataLock.ts:36-73`：全局串行锁，所有 `loadData → 修改 → saveData` 串起来；mutator 抛错时**不写盘**，锁链失败后仍可继续（`lock = run.then(()=>{}, ()=>{})`）。
- `src\cache\fileUtils.ts:33-47`：按 filePath 建 Promise 链，防「两个写共用 `${filePath}.tmp` 互相踩」——注释里记录了这个真实故障（复习批量写 analytics-data.json）。
- `fileUtils.ts:77-155`：tmp 写 → rename；Windows/OneDrive 下 `EEXIST` 先 remove 再 rename，`ENOENT` 退化为直接覆盖写目标；3 次重试指数退避。
- `fileUtils.ts:157-200`：读时若目标缺失但 `.tmp` 在，先校验 JSON 可解析再 rename 回目标，坏 tmp 才清掉——这是很好的「孤儿临时文件」恢复。
- `cacheManager.ts:1049-1073`：`shutdown()` 先清定时器再 `flushAllBuffers()` + `flushAll()`，退出不丢缓冲。

### 2.2 缺口（要处理的）

**B-A｜读失败与「文件不存在」被同一处理，可能用空壳覆盖原数据（最关键）**

- `fileUtils.ts:187-194`：`readJSON` 的 catch 一律 `return null`，`ENOENT` 也是 `null`。调用方无法区分「没这个文件」和「文件在但坏了」。
- `cacheManager.ts:726-738`：`loadDynamicData()` 拿到 `null` 就去 `migrateDynamicDataFromOld()`；若旧 data.json 里也没有，等于从默认结构起步。
- `cacheManager.ts:743-747`：`saveDynamicData()` 直接把内存对象写回同一个 `dynamic-data.json`（防抖 500ms）。
- **后果**：`dynamic-data.json` 若被同步/杀软写成半截，解析失败 → `null` → 空壳 → 下一次任意写触发保存 → **原文件被空壳覆盖，评分/日记/人生事件/复制次数全丢**。02 目前没有滚动备份（`bakJanitor.ts` 只是清理历史 `.bak-<ts>`，新写入不再生成备份；`blocks-cache.json.bak` 是迁移基线，仅此一份）。

**B-B｜内存数据缓存永不失效，外部写入会被旧值覆盖**

- `dataLock.ts:27-34`：`_dataCache` 是 `WeakMap<io, data>`，只在首次 `loadData` 后写入、在 `saveData` 后更新，**没有任何失效条件**。
- 触发场景：桌面端与移动端同时在线（Obsidian 同步）、或外部脚本改了 `data.json` → 本进程仍用旧快照做 read-modify-write → 覆盖对方刚写的内容。
- 同一类问题在 03 也有，但 03 的索引缓存有版本 + 指纹 + 覆盖率三重校验，能自愈；02 这里是无条件信任。

**B-C｜跨进程没有仲裁**

- `dataLock.ts` 的锁是**进程内 Promise 链**，只解决同一窗口内的并发；两端同时写 `data.json` 时后写者赢，无 `updatedAt`/设备标识判断。

**B-D｜防抖窗口内崩溃会丢最后 0.5s**

- `fileUtils.ts:17` `DEFAULT_DEBOUNCE_MS = 500`。正常退出有 flush（见 2.1），进程被杀 / 断电则丢最后一批。属可接受但应记录。

---

## 三、01 更好的仓库

### 3.1 现状

- 设置：`src\main.ts:2816-2818` `loadSettings()` 直接 `await this.loadData()`，**无 try/catch**；`main.ts:2907-2909` `saveSettings()` 直接 `saveData(this.settings)`，无锁、无防抖、无备份。
- 事件流：`src\events.ts:116` `await this.adapter.write(this.path, JSON.stringify(events, null, 2))` —— 全量重写、无临时文件。
- 去重缓存：`src\duplicate-detect.ts:187` `await adapter.write(cachePath, JSON.stringify(env))` —— 同上。
- 批量整理：`src\reorg-executor.ts:74` 先写 `backupPath`，`reorg-executor.ts:121` 再 `adapter.write(a.path, newContent)` 逐文件改写——**没有事务语义**，中途失败会留下「部分文件已改、部分没改」。
- 其它写入走 `vault.create / vault.modify`（笔记内容），由 Obsidian 负责。

### 3.2 缺口

**B-E｜坏 data.json 可能让整个插件加载失败**

- `loadSettings` 无兜底。`loadData()` 在坏 JSON 下是否抛错取决于 Obsidian 版本实现，但当前代码**任何异常都会冒泡到 `onload`**，结果是插件不加载、用户只看到「加载失败」。至少要 `try/catch` + 退化到默认设置 + 把坏文件改名留证。

**B-F｜事件流半截 JSON**

- `events.ts:116` 直写目标文件。事件多时（几千条）写入时间变长，被中断就是半截 JSON，下次读到会抛错，再被 B-E 放大。这里应复用「tmp + rename」。

**B-G｜批量改写的可中断性**

- `reorg-executor.ts` 有 backup 但无「已完成清单」，中断后无法自动续做或回滚；建议写一个 `reorg-journal.json`（记录已处理路径），失败可按日志回滚。

---

## 四、03 大纲重复检测

### 4.1 已经做对的部分

- `src\cache-manager.ts:114-145`：索引缓存唯一 tmp 名 → `exists` 判定 → remove → rename；rename 失败重试一次（Windows 杀软占用），彻底失败清 tmp。
- `cache-manager.ts:104-111`：**重建中拒绝保存**，避免把半个索引写盘被下次当完好缓存加载（注释记录 2026-10-24 的 62/605 事故）。
- `cache-manager.ts:50-99`：加载前做「饥饿缓存」校验（`isStarvedCache`），覆盖文件过少直接放弃并全量重建。
- `src\bookmark-store.ts:382-421`、`src\author-favorites.ts:272-296`、`src\book-entry-ignores.ts:170-193`：原子写且**tmp 名带时间戳+随机**，比固定 `.tmp` 更抗并发。
- `src\main.ts:3133-3140`：`cacheManager.save()` 有统一异常包裹（注释记为缺陷 X-3 修复），失败不炸主流程。

### 4.2 缺口

**B-H｜`remove → rename` 之间有空窗**

- `cache-manager.ts:119-126`：先 remove 目标再 rename。此刻断电 = 缓存文件不存在（不是损坏），下次启动走全量重建。**可接受**，但要写进文档，避免以后被当成 bug 改坏。

**B-I｜data.json 本身仍是原生 `saveData`**

- `src\main.ts:2086/2106` 迁移、`main.ts:2189` 保存设置，都是 `saveData`，无锁无备份。设置体量小、风险低，但和 02 一样存在「多端同时改」的覆盖问题。

**B-J｜大量 `writeFile` 出口分散**

- 03 的 `adapter.write` 26 处、`writeFile` 63 处，其中报告/导出类是「一次性产物」，坏了可重生成，不必全部上原子写；**只需要盘清哪些是「用户数据」哪些是「可再生缓存」**，避免误把力气花在可再生文件上。

---

## 五、三插件共同的问题

1. **同步冲突无仲裁**：三插件都靠 Obsidian `data.json`，两端同时写即后写者覆盖。要么接受（并在文档里写明），要么引入 `_rev` / `updatedAt` 字段做检测。**这是唯一需要你拍板是否要动的问题。**
2. **无滚动备份**：三者都没有「保留最近 3 份 data.json」的机制。加一个成本极低（每次成功写后复制为 `.bak-1..3` 轮转），但会占空间（02 的 data.json 可能几 MB）。
3. **日志隐私**：01 错误日志面板、02 诊断、03 报告都会带**文件路径**。正文是否入日志需分别确认；建议统一口径「只记路径 + 行号，不记正文」。

---

## 六、建议的四小批（每批独立可验证）

| 批次 | 内容 | 风险 | 是否需要先问 |
| --- | --- | --- | --- |
| **B-1** | 02 损坏保护：`readJSON` 区分 `missing / corrupt`；corrupt 时把原文件改名 `.corrupt-<ts>` 留证，再以默认结构启动，并**一次性 Notice** 告知用户 | 中（新增提示=行为变化） | **要**（提示文案与是否弹窗） |
| **B-2** | 02 缓存失效：`loadDataCached` 增加「stat 校验」（每次 read-modify-write 前比对 mtime+size，变了就重读） | 低 | 不用，纯内部 |
| **B-3** | 01 落盘加固：`loadSettings` try/catch + 坏文件改名留证；`events.ts` / `duplicate-detect.ts` 改 tmp+rename；`reorg-executor` 加 journal | 低—中 | 事件流格式不变，可不问；journal 属新增文件，要告知 |
| **B-4** | 跨端一致性实验：两进程各改一份 data.json，记录现状行为，再决定要不要引入 `_rev` 仲裁 | 无（只做实验） | 不用 |

**我的建议顺序**：B-1 → B-2 → B-3 → B-4。理由：B-1 是唯一「已经会丢数据」的路径；B-2 修的是丢数据的另一半（旧快照覆盖新数据）；B-3 是 01 的地基；B-4 只观察不改。

---

## 七、待你定夺

1. **B-1 的提示形态**：损坏时（a）静默改名留证不打扰；（b）一次性 Notice「数据文件损坏，已备份为 xxx，插件以空数据启动」；（c）弹模态要求用户选择「用备份 / 从空开始」。
2. **要不要滚动备份**：`data.json` 保留最近 3 份 `.bak` 轮转，代价是磁盘多占 2–3 倍。
3. **跨端冲突**是否值得引入 `_rev` 仲裁，还是明确「以最后写入为准」并在文档写清。
4. **日志隐私口径**：是否统一为「只记路径+行号，不记正文」。
