# perf · 01 性能基线工具

纯函数基准，不需要 Obsidian。

## 跑法（仓库根目录）

```powershell
node perf/bundle.mjs perf/out/diff.cjs
node perf/bench-diff.cjs perf/out/diff.cjs        # 整篇 diff + 字数统计
node perf/bench-diff-myers.cjs perf/out/diff.cjs  # 现状 O(n·m) DP vs Myers 原型
```

- `obsidian` 由 `perf/obsidian-stub.ts` 别名替换。
- `perf/out/` 是生成物，不入库。
- 只测纯函数；真机 DOM/IO 不在这里。

## 已有结论（2026-12-06）

`diffLines` / `diffLinesStructured` 是 `(n+1)×(m+1)` 的 `number[][]`：6000 行 1.88s + 205MB 堆；Myers 原型 12.5ms。详见
`豆包_UI审查产出-三插件视图\打包交付\05_代码缺陷审查\轨道E-2-01性能基线.md`。
## 索引读取基线（2026-12-07，V1-P1）

```powershell
node perf/bundle-index.mjs
node perf/out/index-bench.cjs --vault="D:\A总和插件开发仓库\obsidian 笔记和高亮块测试库" --synth=10000 --latency=0.8
```

`--latency` 给每次 `adapter.read` 加固定延迟，模拟移动端 / 网络库的每次读盘代价；`--synth` 合成 N 个文件 × 6 版本的分片索引。
测的是「冷启读索引」这一段（不含 DOM），并单独计 `normalizeIndex` / `rebuildDailyStats` / `rebuildMonthIndex`。

| 场景 | 分片串行读+解析 | 分片并发读+解析 | 整段 loadIndex |
| --- | --- | --- | --- |
| 真库 926 文件 / 252 桶（每次读 0.8ms） | 3840ms | **158ms** | 128ms |
| 合成 10k 文件 × 6 版本 / 21.5MB（每次读 0.8ms） | 3848ms | **208ms** | 327ms |

不带人为延迟时：真库 loadIndex 75ms；10k 合成 358ms（其中解析 21.5MB JSON ≈ 311ms、normalizeIndex 58ms、rebuildMonthIndex 50ms）。
切日走按月索引扫一天：30k 条的月桶里取一天 **3.2ms**。

结论：冷启的瓶颈不是 CPU 规整，而是**分片读盘的串行等待**（252 次 read 的延迟线性累加）。2026-12-07 已把 `SnapshotStore.loadIndex` 改为并发读 + 按桶名稳定顺序合并。
### 首次全量基线：那批「写完立刻删」的 blob（2026-12-07）

```powershell
node perf/out/index-bench.cjs --synth=10 --blob=2000
```

| 操作（每个 ≈4KB，串行） | 单次 | 10k 库外推 |
| --- | --- | --- |
| `writeBlob` | 2.23 ms | 22.3s |
| `removeBlob` | 1.26 ms | 12.6s |
| 合计 | 3.49 ms | **≈35s** |

旧行为：基线扫描给每个文件写一份基线 blob，扫描结束 `pruneRedundantBaselines` 立刻整批回收。
现在 `autoPruneBaselines` 开启时基线这一段直接不写（blob 留空），prune 只补 `recovered` 标记与当日统计回退，终态与旧行为一致。