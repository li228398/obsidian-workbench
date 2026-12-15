# 通用模板与参考图

> 新建模板 / 新参考图**只放这里**（不再散落到各批次的 `生成的文档/`）。原件仍留在豆包交接包内，本目录是可随手打开的常用子集。

## 现有白模

| 文件 | 用途 |
|---|---|
| `样板-两型目录.html` / `.png` | **列表两型的母版**：A 单层级分组卡 / B 多层级下钻（含返回钮 + 面包屑 + 子夹行 + 文件行） |
| `白模-头部卡.html` | 头部卡四行结构与三槽（mode / grouping / scope） |
| `白模-列表与条目.html` | 条目行几何（定宽列、右对齐数字） |
| `样板-头卡与特制数据卡-v2.html` | 头卡 + 数据卡的组合版（指标带 / hero 档） |

## 片段模板

`片段模板.fragment` —— 可直接投给渲染脚本的最小骨架（三行卡 + 行流 + 左对比/右合并+⋯）。

## 出图命令（固定写法）

```powershell
node "C:\Users\22839\.codebuddy\skills\obsidian-visual-check\scripts\visual_check.cjs" render <片段>.fragment `
  --plugin outline --theme both --shell sidebar --width 380 --height 760 `
  --select ".hdd-group-header,.hdd-group-side,.hdd-file-item" --out after-380.png
```

- 一次跑 `--theme both`（暗 + 亮）比跑两次省一半。
- `--select` 只放**这批复核需要的 3–4 个选择器**；实测数字印在截图底部，直接看图读数。
- 容器片段必须带宽度约束（用真实滚动容器类 + `width:100%`），否则会量出溢出假数据。
- 宽屏用 `--shell main --width 1000/1200`；手机用 `--width 390`。
