# perf · 性能基线工具（E-1）

跑在 Node 里，只测**纯函数**，不需要 Obsidian。目的：让「优化了多少」有数字可对，而不是凭感觉。

## 跑一次

```powershell
cd build-config
node perf/bundle-scan.mjs perf/out/scanService.cjs   # 用 esbuild 打一个 CJS 包
node perf/bench-scan.cjs perf/out/scanService.cjs     # 同一份合成语料跑两组口径
```

输出一行一档：

```
files=1000 blocks/file=5 lines/file=115 anchors=5000 | now=200.0ms single-pass=7.4ms speedup=26.9x hits=5000/5000
```

- `now`：现状口径 `findCalloutRangeInFile(lines, id)`，每个块都把整个文件行数组扫一遍（O(块数×行数)）。
- `single-pass`：对照口径，单遍扫完收进 Map（O(行数)），块查询 O(1)。
- `hits`：两种口径命中数必须一致，否则说明对照实现不可信。

## 约定

- `obsidian` 由 `perf/obsidian-stub.ts` 别名替换，只补被测调用链用到的符号；缺什么补什么，别抄真实实现。
- `perf/out/` 是生成物，不入库。
- 只测纯函数：真机上的 IO、React 渲染、CSS 注入耗时**不在这里**，那些看插件「查看诊断」面板里的 `markPerf` 标签。