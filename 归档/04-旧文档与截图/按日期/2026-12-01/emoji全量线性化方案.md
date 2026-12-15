# 三插件 emoji 全量线性化方案（2026-12-01）

> 用户决定：把 UI 里的 emoji **全换成线性图标**，理由是 emoji 在 iOS / Android / Windows 上字形不一致（有的显示成方块）。
> 这推翻了 2026-11-30「核实排除、不硬推」的旧判断——当时误判为"不刺眼且有语义功能"，用户明确指出双端一致性是更硬的理由。

## 一、盘点结论（实测）

| 插件 | 含 emoji 行 | 不同 emoji | 主要通道 |
|---|---|---|---|
| 高亮块 | 2411 | 301 | React JSX（254 处 `<span>emoji</span>` 文本节点 + 40 处 `icon="emoji"` prop + 85 处 `title: 'emoji 文案'`） |
| 更好的仓库 | ~400 | ~60 | DOM `setIcon` 已有 39 文件；少量 `icon: string` 通道 |
| 大纲 | 152 | 39 | DOM `setIcon` 已有 18 文件；`icon: string` 通道 |

**三个渲染通道**，必须分别处理：
1. **Obsidian Menu**：`setTitle("📥 收件箱")` → `setTitle("收件箱").setIcon("inbox")`
2. **React JSX**：`<span>📝</span>` → `<UiIcon emoji="📝" />`（内联 SVG）
3. **DOM 文本**：`createSpan({ text: "⚠️ 警告" })` → 去前缀 + `setIcon`

## 二、统一基础设施（已建）

高亮块 `src/components/Icons.tsx` 追加：
- `EMOJI_TO_ICON`：约 70 个 emoji → Lucide 图标名映射
- `LINE_PATHS`：对应 SVG path（viewBox 24×24，stroke 1.8）
- `UiIcon`：通用组件，`<UiIcon emoji="📝" size={64} />` 渲染线性 SVG 并双端一致；未映射的 emoji 降级为原文本（不丢内容）

`EmptyState` 已接入（`icon="📝"` 64px emoji → 线性图标）。

## 三、分批计划

### 批次 1 · 高亮块 · Obsidian Menu（本批）
`ShellHeader.tsx` 的 `ToolsMenuItem.title` 加 `icon` 字段 → `setTitle(it.title).setIcon(it.icon)`；
`m.icon`/`v.icon` 的 `${m.icon} ${m.label}` 拼串 → `setTitle(m.label).setIcon(映射)`。
涉及 1 文件、~12 菜单项。

### 批次 2 · 高亮块 · React JSX 文本节点
254 处 `>emoji<` → `<UiIcon emoji="emoji" size={16}/>`（用脚本按映射表批量替换，CRLF 安全；无映射的先降级原样输出）。
涉及 ~40 文件，需分批跑测试防回归。

### 批次 3 · 高亮块 · icon prop + title/label 数据
40 处 `icon="emoji"` 保持不动（已由 `EmptyState`/`UiIcon` 通道消费）；
85 处 `title: 'emoji 文案'` 去 emoji 前缀（文字本身表意，图标由组件提供）。

### 批次 4 · 大纲 + 更好的仓库
DOM `setIcon` 通道已成熟——把拼进 `setTitle`/`text` 的 emoji 前缀拆出来走 `setIcon`，内联 SVG 统一用 Obsidian Lucide。
涉及大纲 152 行 / vault ~400 行。

## 四、刻意不做

- **写入笔记正文的 emoji**（`📅 日期`、`[due::]`、用户内容里的 emoji）——那是数据/协议标记，不是 UI 图标，改了会破坏已有笔记和跨插件约定。
- **评分星级 `★☆`**——数值符号，跨端一致，不是彩色 emoji。
- **已用 setIcon 的 Lucide 图标**（如 `bookmark`）——本来就是线性图标。

## 五、验收判据

1. 真渲染亮暗双主题 + 390px：UI 里不再出现彩色 emoji（`dangerouslySetInnerHTML` 的 SVG path 渲染正确）
2. 三插件全量测试绿、typecheck 0 错
3. 未映射 emoji 降级为文本，不会变成空白/方块
4. 菜单项 `setIcon` 在 Obsidian 里图标可见（非 aria-hidden 误隐藏）
