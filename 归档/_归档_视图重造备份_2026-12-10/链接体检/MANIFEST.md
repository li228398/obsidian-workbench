# 链接体检重造 · 改前备份清单

- 备份时间：2026-12-11 07:46:28 +08:00
- 路线：A 样板先行（先标题链接，验证后推广无意义链接）
- 粒度：整份 styles.css 快照 + 三个视图 ts；出问题整模块回滚
- 红线：不动逻辑层/缓存/数据层/视图注册/命令菜单入口

| 文件 | 源路径 | 字节 | SHA256 |
| --- | --- | --- | --- |
| meaningless-link-view.ts | `src/meaningless-link-view.ts` | 31014 | e6f58ebd245824efbc896ef7b7477676f088fb3201f0eadcaa1369ffc14337b2 |
| link-checkup-view.ts | `src/link-checkup-view.ts` | 9879 | 24d9a754b1be49626da91415b7bc59aa8ea3ad370740c1172899535fa8c48ecf |
| styles.css | `src/styles.css` | 645019 | af69ee742ac366e359b4c1b4d55d6bc8dd64563e606aa4e528931682cd275756 |
| link-health-view.ts | `src/link-health-view.ts` | 29902 | 608e0f7fc750e9a40c133477c8b37c693f670c7526bbafd0f4100e95c00df8f6 |

## 回滚
把本目录四个文件覆盖回仓库 `obsidian 大纲/大纲重复检测/src/` 对应路径（styles.css → src/styles.css），重新构建即可。
