# 配套 App · 验收报告

- 快照：`sample/snapshot.json`（1.58 MB，档位 normal）
- 库：`D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库`
- 时间：2026-12-31 09:40
- 结果：**68 通过 / 0 失败**


## 一、启动校验（规格 §3.3）
  ✅ JSON.parse 成功
  ✅ schemaVersion === 1  实际 1
  ✅ blockCount === blocks.length  333 / 333
  ✅ sha256 是 64 位十六进制
  ✅ 校验通过（ok=true）

## 二、体积分档（规格 §3.4）· 1.58 MB
  · 档位：normal（全功能）
  ✅ ≤5MB 应判为正常档  normal

## 三、验收基线
  ✅ 块数 333  实际 333
  ✅ 文档数 70  实际 70
  ✅ docCount 与 docs 一致
  ✅ 时间流日桶 161  实际 161
  ✅ 时间流 Σ 块 = 333
  · 最新一天：2026-10-18（1 块）
  ✅ 增量年桶 2  实际 2：2026, 2025
  ✅ 增量流 Σ 块 = 333
  · 2026 年：10 个月 / 296 块
  · 2025 年：6 个月 / 37 块
  ✅ 文件流条数 70  实际 70
  ✅ 文件流 Σ 块 = 333
  ✅ 文件 ctime 覆盖 70/70  实际 70/70

## 四、docs[] 字段（规格 §2.2）
  ✅ v3 必填 8 字段仍在（只增不删）
  ✅ v4 字段齐全（mode/omittedLines/segments/excerptChars）
  ✅ segments 形状合法（lineStart/lineEnd/text）
  ✅ textLength（原文）≥ excerptChars（保留）
  ✅ 拼接契约：text === segments.join('\n\n')
  ✅ 每段 text 行数 === lineEnd-lineStart+1
  ✅ omittedLines 是整数且保留行数 > 0
  ✅ 换行已归一为 \n（无 \r）
  ✅ docs 只含有高亮块的文档

## 五、context（规格 §3.2）
  · 有 context：333；context=null：0
  ✅ lineStart/lineEnd 是合法的 0-based 区间
  ✅ before / after ≤ 800 字（v4 单侧上限）
  ✅ sectionPath 是数组或缺失

## 六、抽 5 篇：全文完整 + 高亮位置正确
  · 库：D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库
  ✅ segments 快照自洽（行跨度/不重叠/重建一致）：260728仓库.md  1 段 · 保留 24 行 · 省略 41 行
  ✅ 高亮位置正确：260728仓库.md  1 处落段 / 1 块；错位 0
  ✅ segments 快照自洽（行跨度/不重叠/重建一致）：1.3.10市镇化（b）0万，0.md  1 段 · 保留 14 行 · 省略 9 行
  ✅ 高亮位置正确：1.3.10市镇化（b）0万，0.md  1 处落段 / 1 块；错位 0
  ✅ segments 快照自洽（行跨度/不重叠/重建一致）：进行重命名测试.md  1 段 · 保留 29 行 · 省略 7 行
  ✅ 高亮位置正确：进行重命名测试.md  2 处落段 / 2 块；错位 0
  ✅ segments 快照自洽（行跨度/不重叠/重建一致）：札记-09.md  1 段 · 保留 57 行 · 省略 0 行
  ✅ 高亮位置正确：札记-09.md  7 处落段 / 7 块；错位 0
  ✅ segments 快照自洽（行跨度/不重叠/重建一致）：闪念-06.md  1 段 · 保留 57 行 · 省略 0 行
  ✅ 高亮位置正确：闪念-06.md  8 处落段 / 8 块；错位 0

## 七、锚点漂移：不进高亮、不报错（规格 §7）
  ✅ blockRangesView 不抛异常
  ✅ context=null 的块不进高亮
  ✅ 行号越界的块不进高亮
  ✅ 失效块进 missed（不静默消失）
  · 正常块仍进入高亮：2 个
  ✅ renderViewHtml 不抛异常
  ✅ 漂移块没挂到任何行上

## 八、逐行渲染 / 目录 / 导出 / 跳转
  ✅ 每行都有 data-line  24 / 24 行
  ✅ 块区间行带 data-block
  ✅ 没有引入 markdown 解析器（输出里没有 <p>/<h1>）
  ✅ 首行 data-line 是原文绝对行号  20 vs abs[0]=20
  ✅ 目录能提取到标题  10.1.2欧洲现代地方分权(a)2万,0.md：2 条
  ✅ 导出 html 自包含（<style> 内联）
  ✅ 导出 html 含高亮行
  ✅ 多段文档导出含「省略 N 行」分隔条  5 处
  ✅ 导出 html 体积合理  7 KB
  ✅ obsidian://open 去掉 .md
  ✅ advanced-uri 带 line=N+1

## 九、搜索
  · 关键词：地方试点的制（取自块 hl-1749615436-vgw）
  ✅ 块正文搜索有结果  2 块
  ✅ 文档全文搜索有结果  2 篇
  ✅ 标签搜索有结果  11 块
  ✅ 空关键词返回空
  ✅ 无匹配返回空不报错

## 十、异常态（规格 §6）
  ✅ blockCount 不符 → ok=false
  ✅ blockCount 不符 → 保留上一份
  ✅ blockCount 不符 → 给出中文原因  数据文件损坏（blockCount 声明 999 ≠ 实际 333）
  ✅ 坏 JSON → ok=false 且不抛异常  数据文件损坏（JSON.parse 失败：Expected property name or '}' in JSON at position 2 (line 1 column 3)）
  ✅ sha256 非法 → ok=false
  ✅ schemaVersion>1 → 只读模式 + 提示更新
  ✅ docs 缺失 → 超大档

## 十一、warnings 不静默吞
  ✅ 快照里 warnings 是数组  0 条
  · （本次无 warning，属正常）

---

本脚本只读：不写库目录、不写插件目录、不写 App 源码。