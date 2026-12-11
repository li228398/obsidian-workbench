# Git 提交规范（按业务场景分类）

## 📋 业务场景分类

为了方便你快速识别不同类型的提交，我们采用三层分类：

### 1️⃣ 规则更新（Rules / Configuration）
- **特征**：涉及插件行为规则、配置项、过滤条件、扫描规则
- **影响范围**：仅逻辑规则，不涉及功能增减
- **示例**：
  - 修改高亮块识别规则
  - 调整扫描过滤配置
  - 更新主题配置
  - 修改评分规则

### 2️⃣ 插件修改（Plugin Modification）
- **特征**：涉及插件功能、UI、组件、视图的新增/修改/删除
- **影响范围**：直接面向用户的功能
- **示例**：
  - 新增视图或组件
  - 修改交互逻辑
  - 重构核心代码
  - 修复 Bug

### 3️⃣ 其它（Other）
- **特征**：工具链、文档、配置、依赖、构建等
- **影响范围**：间接支持插件开发
- **示例**：
  - 工作流脚本
  - 文档更新
  - 依赖升级
  - 构建配置

---

## 📝 提交格式

```
<type>(<scope>): <subject>

<body>

<footer>
```

### Type 类型一览

| Type | 业务分类 | 说明 | 示例 |
|------|----------|------|------|
| `feat` | 插件修改 | 新功能 | add memory forest view |
| `fix` | 插件修改 | Bug 修复 | fix crash on startup |
| `refactor` | 插件修改 | 代码重构 | extract View class |
| `style` | 插件修改 | 样式调整 | update card style |
| `perf` | 插件修改 | 性能优化 | optimize cache |
| `rules` | 规则更新 | 规则变更 | update highlight regex |
| `config` | 规则更新 | 配置变更 | add new theme option |
| `chore` | 其它 | 杂项 | update build script |
| `docs` | 其它 | 文档 | update README |
| `workflow` | 其它 | 工作流 | add backup script |
| `ci` | 其它 | CI/CD | update GitHub Actions |
| `revert` | 其它 | 回退 | revert previous commit |

### Scope 范围

| Scope | 说明 |
|-------|------|
| `core` | 核心逻辑（main.tsx, data, storage） |
| `views` | UI 视图和组件 |
| `cache` | 缓存系统 |
| `types` | 类型定义 |
| `styles` | 样式 |
| `regex` | 正则规则 |
| `theme` | 主题配置 |
| `mobile` | 移动端 |
| `memory` | 记忆森林 |
| `health` | 健康小镇 |
| `workflow` | 工作流脚本 |
| `memory-md` | 记忆文件 |
| `backup` | 备份系统 |

---

## 🎯 提交示例

### 规则更新
```bash
rules(regex): update block ID pattern to strict anchor
config(theme): add new glass theme
```

### 插件修改
```bash
feat(views): add memory forest tree detail drawer
fix(core): resolve plugin crash on startup
refactor(types): extract UserRating type definition
style(styles): adjust card border radius
perf(cache): optimize LRU cache eviction
```

### 其它
```bash
chore(workflow): create plugin backup script
docs: update plugin README
workflow(backup): add source code snapshot
memory-md: update daily log
```

---

## 🔍 查看命令

### 按业务分类查看
```bash
# 查看所有规则更新
git log --oneline --grep="^rules\|^config"

# 查看所有插件修改
git log --oneline --grep="^feat\|^fix\|^refactor\|^style\|^perf"

# 查看所有其它
git log --oneline --grep="^chore\|^docs\|^workflow\|^ci"
```

### 按范围查看
```bash
# 查看 views 相关
git log --oneline --grep="(views):"

# 查看 types 相关
git log --oneline --grep="(types):"

# 查看 workflow 相关
git log --oneline --grep="(workflow):"
```

### 按日期查看
```bash
# 查看最近一周
git log --oneline --since="1 week ago"

# 查看 2026 年 6 月的提交
git log --oneline --since="2026-06-01" --until="2026-06-30"
```

### 组合查询
```bash
# 查看 6 月的 feat 和 fix
git log --oneline --since="2026-06-01" --until="2026-06-30" --grep="^feat\|^fix"

# 查看 workflow 相关的所有修改
git log --oneline --grep="(workflow):" --stat
```

---

## 📊 提交历史统计

```bash
# 按 type 统计
git log --oneline | grep -oE "^[a-z]+" | sort | uniq -c

# 按 scope 统计
git log --oneline | grep -oE "\([a-z-]+\)" | sort | uniq -c
```

---

## 📋 提交规范原则

1. **Subject line**: 不超过 50 字符，结尾不加句号
2. **Body**: 72 字符换行
3. **Imperative mood**: 使用 "add" 而非 "added"
4. **Breaking changes**: 在 footer 添加 `BREAKING CHANGE:`
5. **关联任务**: 如有关联 Issue，在 footer 引用
6. **业务分类**: 选择最贴切的 type，确保易于检索
