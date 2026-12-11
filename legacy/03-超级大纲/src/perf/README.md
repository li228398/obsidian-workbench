# perf · 03 性能基线工具

纯函数基准，不需要 Obsidian。

## 跑法（src 目录）

```powershell
node perf/bundle.mjs perf/out/utils.cjs
node perf/bench-headings.cjs perf/out/utils.cjs   # normalize→cleanTitle→computeAliasKeys
node perf/bench-dice.cjs perf/out/utils.cjs       # 相似聚类 dice（现状 vs bigram 预计算）
```

- `obsidian` 由 `perf/obsidian-stub.ts` 别名替换。
- `perf/out/` 是生成物，不入库。
- 只测纯函数；索引 IO / 视图渲染不在这里。

## 已有结论（2026-12-06）

`computeAliasKeys` 每个标题为 39 前缀 + 18 后缀各造 2 条 `new RegExp`：3 万标题 3.97s、8 万 10.67s；
正则预编译微基准 10.6×。详见 `豆包_UI审查产出-三插件视图\打包交付\05_代码缺陷审查\轨道E-3-03性能基线.md`。