#!/usr/bin/env node
/**
 * gen-atlas-v2 —— 生成全部视图的 v2 参考页
 *
 * 原则（回应"幻觉严重"的批评）：
 *  1) 视图名一律取 src/core/views/view-ids.ts 的真实 label，不许自编；
 *  2) 卡头/分组/列名一律取源码里出现过中文字面量（scripts/scan-view-strings.mjs 抽的）；
 *  3) 示例文件名取自真实库（scripts/extract-real.mjs 抽的 _real.json），不再编"项目/产品/需求文档.md"；
 *     数字仍是示意，页脚统一标注；
 *  4) 结构件全部来自 v2.css，与手工精修的三张（首页 / 卡片工作台 / 时光档案）同一套。
 *
 *   node scripts/gen-atlas-v2.mjs
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = "设计图集/2026-12-15-图集v2";
const viewsDir = join(dir, "views");
mkdirSync(viewsDir, { recursive: true });

/* 真实素材：去幻觉用。抽不到就退回空表，页面仍可生成。 */
const REAL = (() => {
  try {
    return JSON.parse(readFileSync(join(dir, "_real.json"), "utf8"));
  } catch {
    return { paths: [], books: [], todos: [], headings: [], tags: [] };
  }
})();
const REAL_PATHS = (REAL.paths || [])
  .filter((p) => p.length <= 26)
  .sort((a, b) => a.length - b.length)
  .slice(0, 40);
if (!REAL_PATHS.length) REAL_PATHS.push("0文件与归档/超级大纲·人工测试清单.md");

/** 把 HTML 里所有编造的 *.md 路径换成真实路径（同页内不重复，跨页轮换） */
function ground(html, seed = 0) {
  let i = seed % REAL_PATHS.length;
  return html.replace(/[\u4e00-\u9fa5A-Za-z0-9_\-（）()·《》/.]+\.md/g, (m) => {
    // 已经是真实路径就不动
    if (REAL_PATHS.includes(m)) return m;
    const p = REAL_PATHS[i % REAL_PATHS.length];
    i++;
    return p;
  });
}

/* ───────── 视图表（label 与 view-ids.ts 一致；heads 取自源码字面量） ───────── */
const V = [
  // 01 更好的仓库
  { id: "vault-changelog-ai-search", label: "高级搜索", mod: "changelog", arch: "table", sub: "全文 + 高亮双通道检索", kpi: [["命中笔记", "126", "篇"], ["命中高亮", "48", "条"], ["未读", "12", "篇"], ["本轮耗时", "0.8", "s"]], heads: ["未读", "在读", "已读", "清空", "展开"], note: "检索结果按状态分档；「清空」只清条件不关面板。" },
  { id: "vault-changelog-bookshelf", label: "仓库书架", mod: "changelog", arch: "group", sub: "按阅读状态排的书脊", kpi: [["已读", "83", "本"], ["在读", "9", "本"], ["未读", "31", "本"], ["优先", "6", "本"]], heads: ["在读", "未读", "已读", "优先", "评分", "阅读进度"], note: "三档并列，不做「更多」折叠——书架就该一眼看到底。" },
  { id: "vault-changelog-calendar", label: "变动日历", mod: "changelog", arch: "calendar", sub: "每天动了哪几篇", kpi: [["本月变动", "268", "次"], ["新增", "96", "篇"], ["改名", "14", "次"], ["空白天", "6", "天"]], heads: ["新增", "改名", "变动", "无变动"], note: "一天多格：圆点=新增，横条=修改；点格子进当天清单。" },
  { id: "vault-changelog-capture-inbox", label: "收件箱 · 待分流", mod: "changelog", arch: "group", sub: "收进来还没归位的东西", kpi: [["待分流", "18", "条"], ["空文件", "3", "个"], ["待废弃", "2", "个"], ["重复文件", "4", "对"]], heads: ["重复文件", "空文件", "待废弃", "忽略（从待清理隐藏）"], note: "一组一类问题；「忽略」只从本视图隐藏，不动文件。" },
  { id: "vault-changelog-card-workspace", label: "卡片工作台", mod: "changelog", arch: "workspace", sub: "四行卡（标题 / 摘要 / meta / 动作）", kpi: [], heads: [], note: "同容器卡片等宽；行内三段式，展开走虚线内嵌。" },
  { id: "vault-changelog-channel", label: "频道", mod: "changelog", arch: "split", sub: "按主题分的阅读流", kpi: [["频道", "12", "个"], ["未读", "26", "条"], ["今日更新", "8", "条"], ["已归档", "3", "个"]], heads: ["频道列表", "新建频道", "未读", "这篇笔记已经不在了"], note: "左频道右流；右栏只在点条目时展开，不常驻。" },
  { id: "vault-changelog-dashboard", label: "指挥中心", mod: "changelog", arch: "dashboard", sub: "库健康与冷热分区（统计看板）", kpi: [["在读", "9", "篇"], ["未读", "31", "篇"], ["已读", "83", "篇"], ["归档", "126", "篇"]], heads: ["库健康 · 文件冷区", "年度增长趋势", "变动文件冷热分区", "整理标记统计（本月变动笔记）", "收缩缓存"], note: "IA 结论：这里是「统计看板」不是入口中枢——与首页分工为「看板看趋势 / 首页看下一步」；与任务中心无重叠。" },
  { id: "vault-changelog-doc-dup", label: "重复片段", mod: "changelog", arch: "table", sub: "段级查重，跨文档也算", kpi: [["重复组", "23", "组"], ["跨文档", "14", "组"], ["本文档", "9", "组"], ["可合并", "7", "组"]], heads: ["跨文档", "本文档", "重新扫描", "加入待查片段"], note: "一行一组，展开看两处原文；合并动作放行尾，不抢焦点。" },
  { id: "vault-changelog-explorer", label: "变动浏览器", mod: "changelog", arch: "timeline", sub: "按月回看改动", kpi: [["本月", "268", "次"], ["本周", "62", "次"], ["今天", "12", "次"], ["空白天", "6", "天"]], heads: ["本月", "按月", "当天无变动", "点一下回头部"], note: "时间轴到底自动加载下一个月，不做「加载更多」按钮。" },
  { id: "vault-changelog-home", label: "首页", mod: "changelog", arch: "home", sub: "三模块中枢 · 今日行动 · 快捷入口", kpi: [], heads: [], note: "单列：深色标题带 → 泳道 → 晨报 → 今日行动 → 库脉搏 → 联动脉络 → 最近文件 → 快捷入口。" },
  { id: "vault-changelog-incomplete-notes", label: "未完成笔记", mod: "changelog", arch: "group", sub: "写到一半的，按缺口分组", kpi: [["未达标", "14", "篇"], ["未分组", "5", "篇"], ["已忽略", "8", "篇"], ["本周补齐", "6", "篇"]], heads: ["未达标", "未分组", "已忽略", "新建分组"], note: "「未达标」按缺口维度（缺摘要/缺标签/缺结论）再分一层。" },
  { id: "vault-changelog-knowledge-map", label: "知识地图", mod: "changelog", arch: "graph", main: "领域分布", sub: "领域分布与连线", kpi: [["领域", "8", "个"], ["划线", "1,284", "处"], ["摘录", "318", "条"], ["孤立点", "26", "个"]], heads: ["无领域", "划线", "摘录", "摘录划线", "评分"], note: "孤立点单独上色，点一下给「并入最近领域」建议。" },
  { id: "vault-changelog-outline-by-date", label: "时间跨文档大纲", mod: "changelog", arch: "timeline", sub: "按天把大纲条目串起来", kpi: [["有改动日", "42", "天"], ["条目", "368", "条"], ["待补", "12", "条"], ["跨文档", "6", "篇"]], heads: ["导入日", "新建大纲条目", "本文档 · 暂无条目", "那天有文件变动但没有大纲条目"], note: "有文件变动但没条目 = 灰底提示，不占正式行位。" },
  { id: "vault-changelog-panel", label: "变动面板", mod: "changelog", arch: "calendar", sub: "侧栏里的一周速览", kpi: [["本周", "62", "次"], ["今天", "12", "次"], ["最忙", "周三", ""], ["平均", "9", "次/天"]], heads: ["周一", "周二", "周三", "周四"], note: "窄面板只给一周 + 今天高亮，不塞第二个月。" },
  { id: "vault-changelog-property-tree", label: "属性浏览器", mod: "changelog", arch: "split", sub: "按属性值反查笔记", kpi: [["属性", "14", "个"], ["取值", "96", "种"], ["已用", "12", "个"], ["空值", "3", "个"]], heads: ["筛选", "显示", "数字", "日期", "日期时间"], note: "左属性清单右取值清单；类型图标区分数字/日期，不写文字。" },
  { id: "vault-changelog-reading-calendar", label: "读书日历", mod: "changelog", arch: "calendar", sub: "每天读了多少", kpi: [["已读", "83", "本"], ["在读", "9", "本"], ["今日进度", "76", "%"], ["连续", "18", "天"]], heads: ["已读", "在读", "阅读进度", "未读"], note: "格子双信号：圆点=当天读过，横条=进度推进。" },
  { id: "vault-changelog-reading-profile", label: "阅读画像", mod: "changelog", arch: "dashboard", sub: "你偏读什么、读到哪", kpi: [["已读", "83", "本"], ["优先", "6", "本"], ["平均", "42", "分钟/次"], ["回看", "12", "本"]], heads: ["普通", "优先", "去书架", "生成示例笔记"], note: "画像只陈述事实（读了多少、偏哪类），不给「你应该多读」这种评判。" },
  { id: "vault-changelog-staging", label: "增量导出 · 暂存区", mod: "changelog", arch: "table", sub: "准备导出的这一批", kpi: [["待导出", "42", "篇"], ["新增", "18", "篇"], ["修改", "21", "篇"], ["净字数", "+8,640", "字"]], heads: ["新增", "修改", "改名", "已删除"], note: "变更类型用色点不用色块；行内可展开 diff，默认收起。" },
  { id: "vault-changelog-sync-refs", label: "同步块管理", mod: "changelog", arch: "table", sub: "引用关系与失效检查", kpi: [["引用", "318", "处"], ["正被引用", "192", "处"], ["仅一次", "126", "处"], ["失效", "4", "处"]], heads: ["普通段落", "高亮块引用", "引用最多", "只看失效"], note: "「只看失效」是开关不是分档，失效项永远置顶一次。" },
  { id: "vault-changelog-tag-tree", label: "标签树浏览器", mod: "changelog", arch: "tree", sub: "标签层级与字数汇总", kpi: [["标签", "96", "个"], ["独占", "31", "个"], ["已读", "412", "篇"], ["总字数", "38.4", "万"]], heads: ["独占", "聚焦：未打开笔记", "本标签及全部后代文件总字数合计", "正在统计…"], note: "字数按父含子合计，标注写清「含后代」，别让人误会。" },
  { id: "vault-changelog-task-center", label: "全局中枢", mod: "changelog", arch: "group", sub: "跨模块待办，按日期分组（= 全局任务中心）", kpi: [["今天", "4", "项"], ["未来 7 天", "9", "项"], ["待办", "18", "项"], ["已完成", "42", "项"]], heads: ["今天", "未来 7 天", "待办", "已完成", "无日期"], note: "IA 结论：这就是你说的「全局任务中心」，独立成视图保留；建议 displayName 从「全局中枢」改为「任务中心」，避开首页「中枢」撞词。" },
  { id: "vault-changelog-underlines", label: "文档标记", mod: "changelog", arch: "table", sub: "划线 / 删除线两套标记", kpi: [["划线", "1,284", "处"], ["删除线", "126", "处"], ["本文件", "18", "处"], ["未命名", "0", "处"]], heads: ["划线", "删除线", "全选", "复制选中"], note: "两种标记同表不同列，不拆两个视图。" },

  // 02 高亮块花园
  { id: "browse-view", label: "浏览", mod: "knowledge", arch: "table", sub: "全部文档，按创建/修改排", kpi: [["文档", "412", "篇"], ["未分类", "31", "篇"], ["本周新增", "8", "篇"], ["总字数", "38.4", "万"]], heads: ["全部文档", "未分类", "创建时间", "修改时间", "按增量"], note: "排序器在表头，点了就地切换，不弹面板。" },
  { id: "field-manor-view", label: "大河田野", mod: "knowledge", arch: "dashboard", sub: "采集 → 复筛 → 良田 → 产出", kpi: [["田野", "42", "条"], ["待复筛", "18", "条"], ["良田", "96", "条"], ["已产出", "31", "篇"]], heads: ["田野（收件箱）", "复筛（良田）", "引用素材池（集市）", "采集", "待复筛", "产出"], note: "流程带永远显示当前位置；五站不可跳级，但可回退。" },
  { id: "flomo-view", label: "闪念", mod: "knowledge", arch: "timeline", sub: "一条一条的时间流", kpi: [["闪念", "268", "条"], ["今天", "6", "条"], ["被引用", "42", "条"], ["平均", "86", "字"]], heads: ["时间流", "动态流", "复制次数", "字数", "更新时间"], note: "默认时间流；动态流是「谁改了什么」，两者不混排。" },
  { id: "friend-view", label: "朋友", mod: "knowledge", arch: "group", sub: "对话记录与口袋", kpi: [["最近", "20", "场"], ["口袋", "6", "个"], ["收尾", "12", "场"], ["没接", "4", "场"]], heads: ["口袋", "回看最近 20 场", "去做了", "收尾", "没接"], note: "「没接」也是有效状态，别当失败隐藏。" },
  { id: "growth-trajectory-view", label: "时光档案", mod: "knowledge", arch: "growth", sub: "时间 / 成长 / 记录 三主旨", kpi: [], heads: [], note: "当日合计 → 记录清单树 → 插件使用（新）→ 活跃度 → 记忆复习，纵向一条线读完。" },
  { id: "health-center-view", label: "小镇居民", mod: "knowledge", arch: "dashboard", sub: "每篇笔记是一个居民", kpi: [["人口", "412", "位"], ["优质", "38", "位"], ["未评分", "126", "位"], ["老龄化", "9", "位"]], heads: ["人口", "社区", "建镇", "优质", "老龄化", "未评分"], note: "居民卡是唯一用拟人隐喻的地方，其余视图保持工具语气。" },
  { id: "highlight-blocks-sidebar-view", label: "高亮侧栏", mod: "knowledge", arch: "split", sub: "当前文件的高亮块", kpi: [["本文件", "18", "块"], ["未分类", "6", "块"], ["今日新增", "3", "块"], ["已引用", "9", "块"]], heads: ["当前文件", "未分类", "范围切换", "我在哪、切过去变什么"], note: "右栏窄面：范围切换放下拉，别做三段 tab 挤成一排。" },
  { id: "highlight-blocks-view", label: "今日工作台", mod: "knowledge", arch: "dashboard", sub: "今天该做什么 + 全部模块入口", kpi: [["待处理", "12", "项"], ["今日新增", "26", "块"], ["复习", "38", "张"], ["入口", "9", "个"]], heads: ["今日工作台", "侧边栏", "记忆森林", "大河田野", "写作台", "回忆之境"], note: "入口是平铺卡片不是列表——每张卡带一句「点了会发生什么」。" },
  { id: "lighthouse-sidebar-view", label: "灯塔检索", mod: "knowledge", arch: "split", sub: "边写边搜，命中即跳", kpi: [["命中", "26", "条"], ["本次输入", "4", "字"], ["历史", "12", "次"], ["延迟", "60", "ms"]], heads: ["灯塔检索", "当前文件", "找不到"], note: "检索框常驻顶部；结果按命中强度排，不按时间。" },
  { id: "memoria-view", label: "闪念灵感", mod: "knowledge", arch: "kanban", sub: "灵感按成熟度分三列", kpi: [["灵感", "268", "条"], ["待写", "18", "条"], ["在写", "6", "条"], ["成文", "31", "篇"]], heads: ["闪念", "批量操作", "更多操作", "加入预设方向"], note: "三列：待写 / 在写 / 成文；拖拽可跨列，不做弹窗确认。" },
  { id: "memory-eco-view", label: "记忆森林", mod: "knowledge", arch: "dashboard", sub: "记忆的活跃度与复习队列", kpi: [["记忆", "318", "条"], ["本周复习", "42", "张"], ["遗忘", "12", "张"], ["连续", "18", "天"]], heads: ["全年活跃度", "月度活跃度", "今天", "已收藏"], note: "热力与复习队列同屏：上面看趋势，下面看今天要做哪几张。" },
  { id: "mine-view", label: "矿脉", mod: "knowledge", arch: "group", sub: "值得挖的段落，按文件分组", kpi: [["富矿", "64", "段"], ["候选", "318", "段"], ["已采", "42", "段"], ["推荐线", "86", "分"]], heads: ["富矿", "在候选段里只看这个文件的段落", "本组没有过推荐线的段落", "跳转到原文"], note: "「富矿」= 过推荐线的段；分组到文件，组头给段数。" },
  { id: "recycle-bin-view", label: "回收站", mod: "knowledge", arch: "table", sub: "删掉但还能捞回来的", kpi: [["条目", "42", "条"], ["近重复", "6", "组"], ["零引用", "26", "条"], ["可回退", "42", "条"]], heads: ["未知文件", "近重复", "零引用", "只把这一块移入回收站（可回退）"], note: "单块删除与整篇删除分开呈现，避免误操作。" },
  { id: "reference-manager-view", label: "引用视图", mod: "knowledge", arch: "table", sub: "谁引用了谁，哪里断了", kpi: [["引用", "318", "处"], ["失效", "4", "处"], ["一处多引", "26", "处"], ["已修复", "12", "处"]], heads: ["修复失效引用", "引用 1 次就 70+", "未发现需要修复的失效引用", "今天", "昨天"], note: "失效引用置顶；修完立刻从列表消失，不留在原地变灰。" },
  { id: "star-map-view", label: "星图", mod: "knowledge", arch: "graph", main: "关系图", sub: "高亮块之间的关系图", kpi: [["节点", "318", "个"], ["连线", "642", "条"], ["孤星", "26", "个"], ["星云", "8", "团"]], heads: ["放大", "缩小", "适配整图", "星云光带", "节点挤成一团"], note: "缩放控件固定在右下；节点过密时按星云聚合，不一味缩小。" },
  { id: "stats-view", label: "统计视图", mod: "knowledge", arch: "dashboard", sub: "本月概览与全年活跃", kpi: [["本月", "268", "条"], ["上旬", "96", "条"], ["中旬", "88", "条"], ["下旬", "84", "条"]], heads: ["本月概览", "全年活跃度", "主题", "标签", "样本不足"], note: "样本不足时只显示「样本不足」，不画空图。" },
  { id: "writing-desk-view", label: "写作台", mod: "knowledge", arch: "split", sub: "左引用池，右当前文档", kpi: [["当前文档", "1,240", "字"], ["可用素材", "96", "条"], ["已插入", "12", "条"], ["田野", "42", "条"]], heads: ["当前文档", "插入引用到光标", "复制嵌入引用", "时间", "清除搜索"], note: "秋赭系；素材卡 2×2 内嵌数据，不铺满整栏。" },

  // 03 超级大纲
  { id: "vault-changelog-long-scroll", label: "变动长卷", mod: "changelog", arch: "chronicle", sub: "S 档规划视图：一条竖线读完整月", kpi: [], heads: [], note: "规划视图，尚未在 view-ids.ts 注册；施工时新增 id 并接入变动数据。章节 = 时间片，卷首/卷尾固定。" },

  { id: "author-summary-view", label: "作者汇总", mod: "outline", arch: "table", sub: "按作者汇总书目与字数", kpi: [["作者", "26", "位"], ["书籍", "42", "本"], ["条目", "1,286", "条"], ["总字数", "18.6", "万"]], heads: ["作者", "书籍", "字数", "章节"], note: "作者行可展开到书目，再展开到章节，最多两层。" },
  { id: "book-entry-view", label: "短书籍", mod: "outline", arch: "group", sub: "短篇/小册的入口", kpi: [["短书", "18", "本"], ["已读", "12", "本"], ["在读", "3", "本"], ["平均", "8,600", "字"]], heads: ["已读", "在读", "未读", "新建"], note: "短书单独一处，不混进正书书架——否则书架永远读不完。" },
  { id: "duplicate-task-board", label: "重复标题任务", mod: "outline", arch: "group", sub: "同名标题的清理队列", kpi: [["逾期", "3", "项"], ["今天", "4", "项"], ["本周", "9", "项"], ["已清", "26", "项"]], heads: ["逾期 3 天", "今天", "本周", "已归位"], note: "行内可展开「这几处为什么重复」；清理动作永远在行尾，不抢标题。" },
  { id: "folder-outline-view", label: "书籍大纲", mod: "outline", arch: "tree", sub: "文件夹 → 章节 → 小节", kpi: [["书籍", "42", "本"], ["章节", "1,286", "条"], ["缺小节", "18", "条"], ["已收藏", "26", "条"]], heads: ["章节", "缺小节", "已收藏", "展开", "收起"], note: "层线要看得见；缩进每级 14px，不做逐级递增的大缩进。" },
  { id: "heading-bookmarks-view", label: "大纲收藏", mod: "outline", arch: "group", sub: "钉住的标题", kpi: [["收藏", "26", "条"], ["本周新增", "4", "条"], ["已失效", "2", "条"], ["跨文档", "9", "条"]], heads: ["收藏", "跨文档", "已失效", "跳转"], note: "失效收藏留着并标灰，别静默删——用户会以为丢了。" },
  { id: "heading-dup-browser", label: "重复大纲", mod: "outline", arch: "table", sub: "标题层面查重", kpi: [["重复组", "18", "组"], ["跨文档", "9", "组"], ["本文档", "9", "组"], ["可合并", "6", "组"]], heads: ["跨文档", "本文档", "重复标题", "合并"], note: "与「重复片段」分工：这里管标题，那里管段落正文。" },
  { id: "heading-word-count", label: "大纲字数", mod: "outline", arch: "table", sub: "按层级看字数分布", kpi: [["总字数", "18.6", "万"], ["一级", "8.2", "万"], ["二级", "6.4", "万"], ["三级", "4.0", "万"]], heads: ["一级", "二级", "三级", "字数", "占比"], note: "层级色阶只到三级，再深就用缩进表示。" },
  { id: "link-checkup-view", label: "链接体检", mod: "outline", arch: "table", sub: "内链外链一次扫", kpi: [["链接", "642", "条"], ["失效", "18", "条"], ["内链", "512", "条"], ["外链", "130", "条"]], heads: ["失效", "内链", "外链", "重新扫描"], note: "体检结果分「必须修 / 建议修 / 可忽略」，不一股脑报红。" },
  { id: "link-health-view", label: "标题链接健康度", mod: "outline", arch: "dashboard", sub: "标题被引用的密度", kpi: [["健康", "86", "%"], ["孤儿", "26", "条"], ["高被引", "12", "条"], ["待补", "18", "条"]], heads: ["健康度", "孤儿标题", "高被引", "待补链接"], note: "健康度只报一个百分比 + 三个最有用的切片，不堆雷达图。" },
  { id: "meaningless-link-view", label: "无意义链接体检", mod: "outline", arch: "table", sub: "指回自己、空指向、只指一次", kpi: [["可疑", "26", "条"], ["自引用", "8", "条"], ["空链接", "4", "条"], ["仅一次", "14", "条"]], heads: ["自引用", "空链接", "仅一次", "忽略"], note: "「忽略」记在本机，别每次重扫又冒出来。" },
  { id: "outline-board-view", label: "大纲看板", mod: "outline", arch: "kanban", sub: "待写 / 在写 / 完成", kpi: [["待写", "18", "条"], ["在写", "6", "条"], ["完成", "42", "条"], ["本周动", "26", "条"]], heads: ["待写", "在写", "完成"], note: "看板列宽三等分；卡片只放标题 + 一句摘要 + 字数。" },
  { id: "outline-health-center-view", label: "体检中心", mod: "outline", arch: "dashboard", sub: "大纲的整体体检报告", kpi: [["体检项", "12", "项"], ["通过", "9", "项"], ["待修", "3", "项"], ["评分", "86", "分"]], heads: ["体检项", "通过", "待修", "建议"], note: "一屏只放「不合格的项 + 一句怎么修」，合格项折起来。" }
];

/* ───────── 每个视图的示意条目（贴各自的业务词汇，避免 51 页长得一样） ───────── */
const SAMPLES = {
  "vault-changelog-ai-search": ["插件重构/视图注册表.md", "设计/四季视觉方向.md", "工作日志/2026-12-15.md", "设计图集/README.md"],
  "vault-changelog-bookshelf": ["《深度工作》", "《被讨厌的勇气》", "《卡片笔记写作法》", "《写作这回事》"],
  "vault-changelog-calendar": ["12-15 新增 3 篇", "12-14 改 8 处", "12-12 改名 2 处", "12-09 新增 5 篇"],
  "vault-changelog-capture-inbox": ["未命名 3.md", "副本 副本 方案.md", "空文件 12.md", "草稿-废弃.md"],
  "vault-changelog-channel": ["插件重构", "读书笔记", "周报", "灵感池"],
  "vault-changelog-dashboard": ["文件冷区 42 篇", "年度增长 +268", "热区 12 篇", "整理标记 26 处"],
  "vault-changelog-doc-dup": ["第 3 段 ↔ 另一篇第 7 段", "开头两段重复", "结语重复", "同一张表出现两次"],
  "vault-changelog-explorer": ["12-15 改动 12 处", "12-14 改动 8 处", "12-13 改动 5 处", "12-12 改动 9 处"],
  "vault-changelog-incomplete-notes": ["缺摘要 6 篇", "缺标签 4 篇", "缺结论 4 篇", "未分组 5 篇"],
  "vault-changelog-knowledge-map": ["插件架构", "视图设计", "阅读方法", "时间管理", "写作"],
  "vault-changelog-outline-by-date": ["12-15 新增 4 条目", "12-14 补 2 条目", "12-12 重排章节", "12-09 导入书目"],
  "vault-changelog-panel": ["周一 6 次", "周二 9 次", "周三 14 次", "周四 8 次"],
  "vault-changelog-property-tree": ["状态 · 在读", "评分 · 4", "类型 · 书摘", "来源 · 微信", "日期 · 12-15"],
  "vault-changelog-reading-calendar": ["12-15 读 42 分钟", "12-14 读 26 分钟", "12-12 读完 1 本", "12-09 读 18 分钟"],
  "vault-changelog-reading-profile": ["偏读方法论", "平均 42 分钟/次", "回看 12 本", "优先 6 本"],
  "vault-changelog-staging": ["插件重构/视图注册表.md", "工作日志/2026-12-15.md", "设计/四季视觉方向.md", "设计图集/README.md"],
  "vault-changelog-sync-refs": ["高亮块 #a13 → 3 处", "段落 #b07 → 1 处", "高亮块 #c22 → 0 处（失效）", "段落 #d04 → 2 处"],
  "vault-changelog-tag-tree": ["#插件 (42)", "#设计 (31)", "#阅读 (26)", "#周报 (18)"],
  "vault-changelog-task-center": ["整理周会资料", "把首页晨报压到 4 行", "复验右键建块入口", "补交接快照的未决段"],
  "vault-changelog-underlines": ["第 2 节 · 划线 3 处", "第 4 节 · 删除线 1 处", "结论段 · 划线 2 处", "附录 · 划线 1 处"],
  "browse-view": ["工作/插件重构.md", "学习/读书笔记.md", "日常/周报.md", "灵感/创意.md"],
  "field-manor-view": ["田野 42 条", "待复筛 18 条", "良田 96 条", "已产出 31 篇"],
  "flomo-view": ["今天 14:20 · 一条闪念", "今天 09:05 · 读书摘", "昨天 22:10 · 灵感", "昨天 18:40 · 待办"],
  "friend-view": ["口袋 · 读书", "口袋 · 工作", "最近 20 场对话", "没接的 4 场"],
  "health-center-view": ["优质居民 38 位", "未评分 126 位", "老龄化 9 位", "新搬来 12 位"],
  "highlight-blocks-sidebar-view": ["视图分层：三档入口", "四季令牌：夏季纸底", "交接机制：快照三件套", "图集 v2：按原稿重做"],
  "highlight-blocks-view": ["待处理 12 项", "今日新增 26 块", "复习 38 张", "入口 9 个"],
  "lighthouse-sidebar-view": ["命中 26 条", "历史检索 12 次", "最近：视图注册", "最近：四季令牌"],
  "memoria-view": ["待写：视图分层", "在写：图集 v2", "成文：交接机制", "待写：季节分配"],
  "memory-eco-view": ["本周复习 42 张", "遗忘 12 张", "连续 18 天", "收藏 26 条"],
  "mine-view": ["插件重构.md · 6 段富矿", "设计笔记.md · 3 段富矿", "周报.md · 2 段富矿", "读书笔记.md · 5 段富矿"],
  "recycle-bin-view": ["删除的草稿 12 条", "近重复 6 组", "零引用 26 条", "可回退 42 条"],
  "reference-manager-view": ["失效 4 处", "一处多引 26 处", "引用最多：视图注册表", "已修复 12 处"],
  "star-map-view": ["插件架构（中心）", "视图设计", "阅读方法", "写作", "时间管理"],
  "stats-view": ["本月 268 条", "上旬 96 条", "中旬 88 条", "下旬 84 条"],
  "writing-desk-view": ["《深度工作》第 3 章 · 6 段", "田野：插件重构 42 条", "闪念：视图分层 12 条", "读书笔记：卡片系统 8 段"],
  "author-summary-view": ["作者 A · 6 本", "作者 B · 4 本", "作者 C · 3 本", "作者 D · 2 本"],
  "book-entry-view": ["《小册：写作》", "《小册：卡片》", "《小册：复习》", "《小册：检索》"],
  "duplicate-task-board": ["完善产品需求文档", "设计用户反馈表", "整理周会资料", "阅读《深度工作》第三章"],
  "folder-outline-view": ["第一卷 · 3 章", "第二卷 · 5 章", "附录 · 2 节", "索引"],
  "heading-bookmarks-view": ["第 3 章 · 卡片系统", "第 5 章 · 复盘", "附录 · 术语", "第 2 章 · 收集"],
  "heading-dup-browser": ["「总结」出现 4 次", "「参考」出现 3 次", "「待办」出现 6 次", "「引言」出现 2 次"],
  "heading-word-count": ["一级 8.2 万字", "二级 6.4 万字", "三级 4.0 万字", "合计 18.6 万字"],
  "link-checkup-view": ["失效内链 12 条", "失效外链 6 条", "重定向 4 条", "正常 620 条"],
  "link-health-view": ["健康度 86%", "孤儿标题 26 条", "高被引 12 条", "待补 18 条"],
  "meaningless-link-view": ["自引用 8 条", "空链接 4 条", "仅指一次 14 条", "已忽略 6 条"],
  "outline-board-view": ["视图分层", "图集 v2", "交接机制", "季节分配", "移动端适配"],
  "outline-health-center-view": ["缺二级 3 项", "层级跳跃 2 项", "标题过长 4 项", "重复标题 6 项"],
};

/* ───────── 通用行 ───────── */
const ROW_META = ["12 条 · 今天", "8 条 · 昨天", "26 条 · 本周", "4 条 · 3 天前"];

function rows(v, n = 4) {
  const s = SAMPLES[v.id] || v.heads;
  return s.slice(0, n).map((t, i) => ({ t, m: "示意 · " + ROW_META[i % ROW_META.length] }));
}

function lineRow(r, i) {
  return `<div class="line">
        <span class="check"${i === 9 ? ' style="border-color:#9aae8a;background:#e6ecdc"' : ""}></span>
        <div class="line-main">
          <div class="line-t">${r.t}</div>
          <div class="line-m">${r.m}</div>
        </div>
        <button class="line-go">跳转 ↗</button>
      </div>`;
}

function kpiBlock(v) {
  if (!v.kpi.length) return "";
  return `<div class="strip strip-4" style="margin-top:16px">
      ${v.kpi
        .map(
          ([l, n, u]) => `<div class="cell"><span class="cell-l"><span class="dot"></span>${l}</span><span class="cell-n">${n}<small style="font-size:12px;color:var(--ink2)">${u ? " " + u : ""}</small></span></div>`
        )
        .join("\n      ")}
    </div>`;
}

function tableBlock(v) {
  const items = rows(v, 6);
  const cols = ["条目", "状态", "字数", "最近"];
  const body = items.map((r, i) => {
    const st = v.heads[i % v.heads.length];
    return `<tr>
        <td><span class="ck"></span></td>
        <td><div class="nm">${r.t}</div><div class="sub">${r.m}</div></td>
        <td><span class="tag${i % 3 === 1 ? " tag-quiet" : i % 3 === 2 ? " tag-lake" : ""}">${st}</span></td>
        <td class="num">${(1280 - i * 180).toLocaleString()} 字</td>
        <td class="num">${12 - i}/${12}</td>
      </tr>`;
  });
  return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th style="width:26px"></th><th>${cols[0]}</th><th>${cols[1]}</th><th style="text-align:right">${cols[2]}</th><th style="text-align:right">${cols[3]}</th></tr></thead>
      <tbody>${body.join("\n")}</tbody>
    </table></div>`;
}

function groupBlock(v) {
  const s = SAMPLES[v.id] || v.heads;
  return v.heads
    .slice(0, 3)
    .map((h, gi) => {
      const tone = gi === 0 ? "overdue" : gi === 1 ? "today" : "week";
      const slice = [s.slice(0, 2), s.slice(2, 3), s.slice(3, 4)][gi] || s.slice(0, 1);
      const list = (slice.length ? slice : s.slice(0, 2)).map((t, i) => lineRow({ t, m: "示意 · " + ROW_META[(gi + i) % 4] }, i));
      return `<div class="group" data-tone="${tone}" style="margin-top:${gi === 0 ? 12 : 16}px">
        <div class="ghead" data-tone="${tone}">
          <span class="ghead-i">${gi === 0 ? "⚠" : gi === 1 ? "☀" : "≡"}</span><span class="ghead-t">${h}</span>
          <span class="count" data-tone="${tone}">${list.length} 项</span>
        </div>
        ${list.join("\n")}
      </div>`;
    })
    .join("\n");
}

function treeBlock(v) {
  const s = SAMPLES[v.id] || v.heads;
  const gs = v.heads.slice(0, 3);
  return `<div class="tree">${gs
    .map(
      (g, i) => `<div class="tnode">▤ ${g} <span class="r">${5 - i} 条 · ${1280 - i * 300} 字</span></div>
        <div class="tkids">${s
          .slice(i, i + 3)
          .map((t, j) => `<div class="tkid">${t} <span class="r">${320 - j * 60} 字</span></div>`)
          .join("")}</div>`
    )
    .join("\n")}</div>
    <div class="foot"><span><span class="chev"></span>收起</span><span class="r">共 12 条 · 3,480 字</span></div>`;
}

function calendarBlock(v) {
  const cells = [];
  for (let i = 0; i < 28; i++) {
    const on = [2, 3, 5, 8, 9, 12, 15, 16, 19, 22, 25, 26].includes(i);
    cells.push(`<div class="d"${on ? ' data-on="1"' : ""}><b>${i + 1}</b><div class="dotline">${on ? `<i></i>${i % 3 === 0 ? '<i data-k="2"></i>' : ""}` : ""}</div></div>`);
  }
  return `<div class="cal">
      ${["一", "二", "三", "四", "五", "六", "日"].map((d) => `<div class="wd">${d}</div>`).join("")}
      ${cells.join("")}
    </div>
    <div class="legend"><span><span class="dot"></span>当天有记录</span><span><span class="dot dot-clay"></span>有新增/改名</span></div>`;
}

function timelineBlock(v) {
  const s = SAMPLES[v.id] || v.heads;
  return `<div class="tl">${s
    .slice(0, 5)
    .map(
      (h, i) => `<div class="tl-item"><div class="tl-when">12-${String(15 - i).padStart(2, "0")} · ${8 + i}:0${i}</div>
        <div class="tl-what">${h}</div>
        <div class="line-m">示意 · ${3 + i} 处改动</div></div>`
    )
    .join("")}</div>`;
}

function kanbanBlock(v) {
  const cols = v.heads.slice(0, 3);
  const s = SAMPLES[v.id] || v.heads;
  return `<div class="kan">${cols
    .map(
      (c, ci) => `<div class="kan-col">
        <div class="kan-h"><span class="dot${ci === 1 ? " dot-clay" : ci === 2 ? " dot-lake" : ""}"></span>${c}<span class="count">${6 - ci * 2}</span></div>
        ${s
          .slice(ci, ci + 2)
          .map((t, j) => `<div class="kan-c">${t}<div class="sub">示意 · ${320 - j * 80} 字</div></div>`)
          .join("")}
      </div>`
    )
    .join("")}</div>`;
}

function graphBlock(v) {
  const pts = [
    [50, 46],
    [22, 24],
    [78, 22],
    [18, 72],
    [82, 70],
    [50, 82],
  ];
  const labels = SAMPLES[v.id] || v.heads;
  return `<div class="graph">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <line x1="50" y1="46" x2="22" y2="24" stroke="#d8d2c3" stroke-width=".3"/>
        <line x1="50" y1="46" x2="78" y2="22" stroke="#d8d2c3" stroke-width=".3"/>
        <line x1="50" y1="46" x2="18" y2="72" stroke="#d8d2c3" stroke-width=".3"/>
        <line x1="50" y1="46" x2="82" y2="70" stroke="#d8d2c3" stroke-width=".3"/>
        <line x1="50" y1="46" x2="50" y2="82" stroke="#d8d2c3" stroke-width=".3"/>
      </svg>
      ${pts
        .map(
          ([x, y], i) => `<div class="node" data-big="${i === 0 ? 1 : 0}" style="left:${x}%;top:${y}%"><i></i><b>${labels[i] || "节点"}</b></div>`
        )
        .join("")}
    </div>
    <div class="legend"><span><span class="dot"></span>主节点</span><span><span class="dot dot-clay"></span>孤立点</span></div>`;
}

function dashboardBlock(v) {
  return `<div class="card" style="margin-top:16px">
      <div class="chead"><span class="chead-t">${v.heads[1] || "趋势"}</span><span class="chead-s">按周</span><span class="chead-r">近 12 周</span></div>
      <div class="chart">${Array.from({ length: 12 })
        .map((_, i) => `<i data-q="${i % 4 === 0 ? 1 : 0}" style="height:${28 + ((i * 13) % 62)}%"></i>`)
        .join("")}</div>
      <div class="legend"><span><span class="dot"></span>本周</span><span><span class="dot dot-clay"></span>峰值</span></div>
    </div>`;
}

function splitBlock(v) {
  return `<div class="split">
      <div class="rail">
        ${v.heads
          .slice(0, 5)
          .map((h, i) => `<div class="rail-item"${i === 0 ? ' data-on="1"' : ""}>${h}<span class="n">${12 - i * 2}</span></div>`)
          .join("")}
      </div>
      <div class="split-body">
        <div class="search" style="margin-bottom:10px">⌕ 搜索…</div>
        ${tableBlock(v)}
      </div>
    </div>`;
}

function bodyByArch(v) {
  switch (v.arch) {
    case "table":
      return tableBlock(v);
    case "group":
      return groupBlock(v);
    case "tree":
      return treeBlock(v);
    case "calendar":
      return calendarBlock(v);
    case "timeline":
      return timelineBlock(v);
    case "kanban":
      return kanbanBlock(v);
    case "graph":
      return graphBlock(v);
    case "dashboard":
      return dashboardBlock(v);
    case "split":
      return splitBlock(v);
    default:
      return tableBlock(v);
  }
}

function sideBlock(v) {
  const heads = v.heads.slice(0, 5);
  return `<div class="card">
      <div class="chead"><span class="chead-t">筛选与操作</span><span class="chead-s">与列表联动，不占第二栏</span><span class="chead-r">本页 42 条</span></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px">
        <span class="tag">全部</span>${heads.map((h) => `<span class="tag tag-quiet">${h}</span>`).join("")}
      </div>
      <div style="margin-top:12px"><div class="search">⌕ 搜索…</div></div>
      <div class="strip" style="margin-top:12px">
        <div class="cell"><span class="cell-l"><span class="dot"></span>条目</span><span class="cell-n">42</span></div>
        <div class="cell"><span class="cell-l"><span class="dot dot-clay"></span>待办</span><span class="cell-n">12</span></div>
        <div class="cell"><span class="cell-l"><span class="dot dot-lake"></span>已完成</span><span class="cell-n">30</span></div>
        <div class="cell"><span class="cell-l">更新</span><span class="cell-n" style="font-size:13px">刚刚</span></div>
      </div>
      <div class="actions"><button class="btn btn-primary">主操作</button><button class="btn">导出本页</button><button class="btn btn-ghost">批量处理</button></div>
    </div>`;
}

function secondCard(v) {
  const s = SAMPLES[v.id] || v.heads;
  const row = (t, meta, btn = "跳转 ↗", dotCls = "") =>
    `<div class="line" style="padding:9px 0"><span class="dot ${dotCls}"></span><div class="line-main"><div class="line-t">${t}</div><div class="line-m">${meta}</div></div><button class="line-go">${btn}</button></div>`;
  switch (v.arch) {
    case "table":
      return `<div class="card">
        <div class="chead"><span class="chead-t">行内展开</span><span class="chead-s">点一行就在下面铺开，不弹窗</span><span class="chead-r">示意</span></div>
        <div class="line" style="margin-top:8px">
          <span class="check"></span>
          <div class="line-main"><div class="line-t">${s[0]}</div><div class="line-m">${v.heads[0]} · 1,280 字</div></div>
          <button class="line-go">跳转 ↗</button>
        </div>
        <div class="detail">
          <b>▤ 变化摘要</b>
          <ul><li>新增 3 段，删除 1 段</li><li>净字数 +420</li></ul>
        </div>
      </div>`;
    case "calendar":
      return `<div class="card">
        <div class="chead"><span class="chead-t">当天清单</span><span class="chead-s">点格子后这里换成那一天</span><span class="chead-r">12-15 · 4 条</span></div>
        ${s.slice(0, 3).map((t, i) => row(t, `示意 · ${8 + i}:1${i}`, "打开 ↗")).join("")}
      </div>`;
    case "timeline":
      return `<div class="card">
        <div class="chead"><span class="chead-t">本月分布</span><span class="chead-s">按周看疏密</span><span class="chead-r">4 周</span></div>
        <div class="chart">${Array.from({ length: 12 }).map((_, i) => `<i data-q="${i % 4 === 0 ? 1 : 0}" style="height:${26 + ((i * 17) % 64)}%"></i>`).join("")}</div>
      </div>`;
    case "dashboard":
      return `<div class="card">
        <div class="chead"><span class="chead-t">${v.heads[2] || "切片"}</span><span class="chead-s">一张卡只说一件事</span></div>
        ${row(s[0], "示意 · 占比 32%", "查看 →", "dot-clay")}
        ${row(s[1], "示意 · 占比 28%", "查看 →")}
      </div>`;
    case "graph":
      return `<div class="card">
        <div class="chead"><span class="chead-t">孤立点</span><span class="chead-s">没连上任何邻居的</span><span class="chead-r">26 个</span></div>
        ${["未命名草稿 12", "截图-2026-12-15", "无标题剪贴"].map((t) => row(t, "示意 · 0 连线", "并入 ↗", "dot-clay")).join("")}
      </div>`;
    default:
      return `<div class="card">
        <div class="chead"><span class="chead-t">${v.heads[3] || "补充"}</span><span class="chead-s">与主区同源</span></div>
        ${s.slice(0, 2).map((t) => row(t, "示意")).join("")}
      </div>`;
  }
}

const CTRL_WORDS = /^(放大|缩小|适配整图|清空|展开|收起|刷新|新建|全选|复制选中|重新扫描|只看失效|看缘由|去书架)$/;
function mainTitle(v) {
  if (v.main) return v.main;
  return v.heads.find((h) => !CTRL_WORDS.test(h)) || v.label;
}

const SEASON = { changelog: "summer", knowledge: "autumn", outline: "winter", samples: "neutral" };

function bodyChronicle() {
  const ev = (t, m, tone = "") => `<div class="line"><span class="dot ${tone}"></span><div class="line-main"><div class="line-t">${t}</div><div class="line-m">${m}</div></div><button class="line-go">跳转 ↗</button></div>`;
  return `
  <div class="band">
    <div class="band-h">
      <div style="flex:1 1 220px">
        <p class="band-t">变动长卷</p>
        <div class="band-s">2026 · 十二月卷 · 从月初读到现在</div>
      </div>
      <div class="band-r">
        <span class="tag" style="background:rgba(255,255,255,.14);color:var(--band-ink)">卷首</span>
        <span class="tag" style="background:rgba(255,255,255,.14);color:var(--band-ink)">本卷 26 处</span>
      </div>
    </div>
    <div class="band-row">
      <div class="band-cell"><span class="band-n">26</span><span class="band-l">本月变动</span></div>
      <div class="band-cell"><span class="band-n">68</span><span class="band-l">涉及文件</span></div>
      <div class="band-cell"><span class="band-n">4</span><span class="band-l">本卷主线</span></div>
      <div class="band-cell"><span class="band-n">12-01</span><span class="band-l">起笔</span></div>
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">本卷阅读方式</span><span class="chead-s">一条竖线读到底，不切页</span><span class="chead-r">4 章 · 26 处</span></div>
    <div class="chronicle" style="margin-top:14px">

      <div class="chapter">
        <div class="chapter-l">第一章 · 12-01 → 12-05</div>
        <div class="chapter-t">把插件拆成三个模块</div>
        <div class="chapter-body">
          <p>五天内动了 42 个文件，视图注册表重写一遍；「首页」「卡片工作台」第一次有了各自的取数边界。</p>
          ${ev("新增 3 个视图注册项", "▤ 工作/插件重构/视图注册表.md · 12-03", "")}
          ${ev("拆出四季令牌", "▤ 设计/四季视觉方向.md · 12-05", "dot-clay")}
        </div>
      </div>

      <div class="chapter">
        <div class="chapter-l">第二章 · 12-06 → 12-10</div>
        <div class="chapter-t">视图开始分档</div>
        <div class="chapter-body">
          <p>首页定为入口中枢，指挥中心退回统计看板，任务中心按日期归拢待办——三个"中枢"第一次各归各位。</p>
          ${ev("重写导航树三级分组", "▤ 工作/插件重构/导航.md · 12-08")}
        </div>
      </div>

      <div class="chapter">
        <div class="chapter-l">第三章 · 12-11 → 12-15</div>
        <div class="chapter-t">质感与闸门</div>
        <div class="chapter-body">
          <p>禁白闸门进围栏，首页九处白底清零；晨报压到 4 行；侧栏归右栏、收起真收。</p>
          ${ev("禁白闸门进围栏", "▤ 工作/插件重构/围栏.md · 12-14")}
          ${ev("首页三层材质接入", "▤ 设计/视图质感施工标准.md · 12-15", "dot-clay")}
        </div>
      </div>

      <div class="chapter">
        <div class="chapter-l">卷尾</div>
        <div class="chapter-t">下一步：按图集改真实代码</div>
        <div class="chapter-body"><p>先落 IA 四步（更名 / 并日历 / 体检四分页 / 闪念双布局），再逐视图对齐参考稿。</p></div>
      </div>

    </div>
    <div class="foot"><span><span class="chev"></span>收卷</span><span class="r">本卷 26 处 · 68 个文件</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">本卷分布</span><span class="chead-s">按类型</span><span class="chead-r">只读</span></div>
    <div class="strip" style="margin-top:12px">
      <div class="cell"><span class="cell-l"><span class="dot"></span>新增</span><span class="cell-n">18</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-clay"></span>改写</span><span class="cell-n">21</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-lake"></span>改名</span><span class="cell-n">3</span></div>
      <div class="cell"><span class="cell-l">删除</span><span class="cell-n">2</span></div>
    </div>
  </div>`;
}

function samplePage(kind) {
  const wrap = (season, no, title, desc, inner) => `<div class="sample" data-season="${season}">
      <div class="sample-h"><span class="sample-no">${no}</span><span class="sample-t">${title}</span>
        <span class="season-chip">${{ summer: "夏 · 01 变动", autumn: "秋 · 02 知识", winter: "冬 · 03 大纲", neutral: "中性灰 · 模态" }[season]}</span>
        <span class="sample-d">${desc}</span></div>
      ${inner}
    </div>`;

  const headerSamples = [
    wrap("summer", "H1", "深色标题带", "一屏唯一深色：问候 + 日期 + 四个数；用于首页、长卷卷首", `<div class="band"><div class="band-h"><div style="flex:1 1 200px"><p class="band-t">下午好</p><div class="band-s">12月15日 · 周一</div></div><div class="band-r"><span class="tag" style="background:rgba(255,255,255,.14);color:var(--band-ink)">01 变动</span></div></div><div class="band-row"><div class="band-cell"><span class="band-n">26</span><span class="band-l">今日变动</span></div><div class="band-cell"><span class="band-n">1,284</span><span class="band-l">高亮块</span></div><div class="band-cell"><span class="band-n">38</span><span class="band-l">待复习</span></div></div></div>`),
    wrap("autumn", "H2", "双格数据头卡", "左图标 + 标题 + 右侧两列数字；时光档案「当日合计」用它", `<div class="card"><div class="duo"><div class="duo-l"><div class="duo-ico">▤</div><div><div class="duo-t">当日合计</div><div class="duo-s">2026年12月15日 · 周一</div></div></div><div class="duo-nums"><div class="duo-cell"><span class="duo-lbl">条目数</span><span class="duo-num">12</span></div><div class="duo-cell"><span class="duo-lbl">字数</span><span class="duo-num">3,480</span></div></div></div></div>`),
    wrap("winter", "H3", "页头 + 状态胶囊", "标题左、状态与操作右；任何列表页都先有它，别再自造", `<div class="card"><div class="chead" style="padding-bottom:0;border-bottom:0"><span class="chead-t" style="font-size:17px;font-family:var(--serif)">书籍大纲</span><span class="chead-s">42 本 · 1,286 条</span><span class="chead-r"><span class="tag">本周有改</span><button class="btn">刷新</button></span></div></div>`),
    wrap("neutral", "H4", "模态头（日报中性灰）", "只用于弹窗：无季节色，靠衬线标题与细线分区", `<div class="card" style="border-radius:12px"><div class="chead"><span class="chead-t" style="font-family:var(--serif)">整理标记</span><span class="chead-s">本月变动笔记 · 26 篇</span><span class="chead-r">Esc 关闭</span></div><div class="foot"><span>改动 3 处 · 净字数 +420</span><span class="r">取消 / 保存</span></div></div>`),
    wrap("summer", "H5", "收起态头卡", "折叠后只留一行：图标 + 标题 + 一句状态 + 展开箭头", `<div class="card"><div class="line" style="padding:2px 0"><span class="dot"></span><div class="line-main"><div class="line-t">晨报</div><div class="line-m">3 条主线 · 昨 21:40 更新</div></div><span class="line-foot"><span class="chev"></span>展开</span></div></div>`),
  ].join("\n");

  const listSamples = [
    wrap("summer", "L1", "勾选行三段式（默认）", "勾选 / 标题+两行 meta / 右侧跳转；行间 1px 淡线，不画外框", `<div class="card"><div class="line"><span class="check"></span><div class="line-main"><div class="line-t">完善产品需求文档</div><div class="line-m">▤ 项目/产品/需求文档.md</div><div class="line-m warn">◷ 逾期 3 天 · 截止 12-01</div></div><button class="line-go">跳转 ↗</button></div><div class="line"><span class="check"></span><div class="line-main"><div class="line-t">设计用户反馈表</div><div class="line-m">▤ 项目/运营/用户反馈.md</div></div><button class="line-go">跳转 ↗</button></div></div>`),
    wrap("autumn", "L2", "树线清单", "文件夹组头 + L 形连线 + 字数右对齐；时光档案、大纲树、标签树共用", `<div class="card"><div class="tree"><div class="tnode">▤ 工作/项目进展.md<span class="r">5 条 · 1,280 字</span></div><div class="tkids"><div class="tkid">完成用户调研问卷设计<span class="r">320 字</span></div><div class="tkid">与团队同步项目进度<span class="r">280 字</span></div></div></div></div>`),
    wrap("winter", "L3", "数据表（横向滚动）", "勾选 / 名称两行 / 状态胶囊 / 数字右对齐；窄屏左右滑，不缩字", `<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:26px"></th><th>条目</th><th>状态</th><th style="text-align:right">字数</th><th style="text-align:right">最近</th></tr></thead><tbody><tr><td><span class="ck"></span></td><td><div class="nm">插件重构/视图注册表.md</div><div class="sub">示意 · 12 条 · 今天</div></td><td><span class="tag">新增</span></td><td class="num">1,280 字</td><td class="num">12/12</td></tr><tr><td><span class="ck"></span></td><td><div class="nm">工作日志/2026-12-15.md</div><div class="sub">示意 · 8 条 · 昨天</div></td><td><span class="tag tag-quiet">修改</span></td><td class="num">1,100 字</td><td class="num">11/12</td></tr></tbody></table></div></div>`),
    wrap("summer", "L4", "卡片流（宫格）", "每格一图标 + 标题 + 一句「点了会发生什么」；快捷入口用它", `<div class="card"><div class="tiles"><div class="tile"><span class="tile-i">◷</span><span class="tile-t">时光档案</span><span class="tile-s">按天回看</span></div><div class="tile"><span class="tile-i">▤</span><span class="tile-t">高亮侧栏</span><span class="tile-s">按页聚合</span></div><div class="tile"><span class="tile-i">⧉</span><span class="tile-t">卡片工作台</span><span class="tile-s">四行卡</span></div></div></div>`),
    wrap("autumn", "L5", "时间轴行", "左侧竖线 + 圆点 + 时间戳；变动浏览器、闪念用它", `<div class="card"><div class="tl"><div class="tl-item"><div class="tl-when">12-15 · 08:00</div><div class="tl-what">改动 12 处</div></div><div class="tl-item"><div class="tl-when">12-14 · 09:05</div><div class="tl-what">改动 8 处</div></div></div></div>`),
    wrap("neutral", "L6", "空态与加载态", "空态给一句「为什么空」+ 一个动作；加载态不写「加载中…」四个字就完事", `<div class="card"><div class="search">⌕ 搜索…</div><div class="detail" style="margin:12px 0 0"><b>这里还没有记录</b>今天没写东西，或者筛选太窄。换个范围试试，或直接新建一条。</div><div class="actions" style="border-top:0"><button class="btn">换范围</button><button class="btn btn-primary">新建一条</button></div></div>`),
    wrap("winter", "L7", "行内展开详情", "点一行就地铺开，虚线框；不弹窗、不跳页", `<div class="card"><div class="line"><span class="check"></span><div class="line-main"><div class="line-t">阅读《深度工作》第三章</div><div class="line-m">▤ 学习/读书笔记/深度工作.md</div></div><button class="line-go">收起 ⌃</button></div><div class="detail"><b>◷ 预计阅读 45 分钟</b>重点记录：<ul><li>深度工作的价值</li><li>如何进入深度工作状态</li></ul></div></div>`),
  ].join("\n");

  const isHeader = kind === "header";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${isHeader ? "样板 · 头部卡片" : "样板 · 列表区域"} · 图集 v3</title>
<link rel="stylesheet" href="../v2.css">
</head>
<body data-season="neutral">
<div class="top">
  <div class="top-ico">◫</div>
  <div class="top-txt">
    <div class="top-t">${isHeader ? "样板间 · 头部卡片" : "样板间 · 列表区域"}</div>
    <div class="top-s">${isHeader ? "5 种头卡，按用途挑，不许每页自己发明" : "7 种列表区，按数据形态挑，行内三段式是默认"}</div>
  </div>
  <div class="top-r"><a class="btn" href="../index.html">回图集</a><a class="btn" href="_samples-${isHeader ? "list" : "header"}.html">${isHeader ? "看列表样板 →" : "看头卡样板 →"}</a></div>
</div>
<div class="stack">
  <div class="note">每个样板左上角标了季节：夏 = 01 变动，秋 = 02 知识，冬 = 03 大纲，中性灰 = 模态 / 日报。施工时只换 <code>data-season</code>，组件不写死颜色。</div>
  ${isHeader ? headerSamples : listSamples}
</div>
</body>
</html>`;
}

const MOD_LABEL = { changelog: "01 更好的仓库 · 夏", knowledge: "02 高亮块花园 · 秋", outline: "03 超级大纲 · 冬", samples: "样板间 · 组件参考" };

/* ───────── 三张重点视图：单列结构 ───────── */

function bodyHome() {
  const mod = (no, name, season, val, unit, tag) => `<div class="cell">
      <span class="cell-l"><span class="dot"></span>${no} ${name}</span>
      <span class="cell-n">${val}<small style="font-size:12px;color:var(--ink2)"> ${unit}</small></span>
      <span class="cell-l" style="margin-top:2px">${tag}</span>
    </div>`;
  const row = (t, m, warn, btn = "跳转 ↗") =>
    `<div class="line"><span class="check"></span><div class="line-main"><div class="line-t">${t}</div>
      <div class="line-m${warn ? " warn" : ""}">${m}</div></div>${btn ? `<button class="line-go">${btn}</button>` : ""}</div>`;
  return `
  <div class="band">
    <div class="band-h">
      <div style="flex:1 1 220px">
        <p class="band-t">下午好</p>
        <div class="band-s">12月15日 · 周一 · 三模块在线</div>
      </div>
      <div class="band-r">
        <span class="tag" style="background:rgba(255,255,255,.14);color:#f2f0e6">01 变动</span>
        <span class="tag" style="background:rgba(255,255,255,.14);color:#f2f0e6">02 知识</span>
        <span class="tag" style="background:rgba(255,255,255,.14);color:#f2f0e6">03 大纲</span>
      </div>
    </div>
    <div class="band-row">
      <div class="band-cell"><span class="band-n">26</span><span class="band-l">今日变动</span></div>
      <div class="band-cell"><span class="band-n">1,284</span><span class="band-l">高亮块总数</span></div>
      <div class="band-cell"><span class="band-n">38</span><span class="band-l">今日待复习</span></div>
      <div class="band-cell"><span class="band-n">4</span><span class="band-l">大纲待补</span></div>
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">三插件泳道</span><span class="chead-s">各自主线，只看今天要动的数</span><span class="chead-r">在线</span></div>
    <div class="strip" style="margin-top:12px">
      ${mod("01", "变动", "夏", "26", "处", "+8 较昨日")}
      ${mod("02", "知识", "秋", "12", "条", "38 待复习")}
      ${mod("03", "大纲", "冬", "4", "篇", "2 篇缺二级")}
    </div>
    <div class="actions"><button class="btn">进入变动</button><button class="btn">进入知识</button><button class="btn">进入大纲</button><span class="sp"></span><span class="mk">收起 / 放下</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">晨报</span><span class="chead-s">昨天与今天的三条主线</span><span class="chead-r">还有 2 条</span></div>
    ${row("高亮块把「插件重构」这一章拆成了 14 块", "▤ 工作/插件重构.md · 昨天 21:40", false, "打开 ↗")}
    ${row("复习完成 9 张，其中 3 张判为「又忘了」", "◷ 时光档案 · 昨天 23:10", false, "跳转 ↗")}
    <div class="detail"><b>◷ 今日建议</b>3 张「又忘了」集中在《深度工作》第三章，建议今天先复习这一组再往下读。</div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">今日行动</span><span class="chead-s">逾期 3 天 · 今天 2 项</span><span class="chead-r">共 5 项</span></div>
    <div class="group" data-tone="overdue" style="margin-top:12px">
      <div class="ghead" data-tone="overdue"><span>⚠</span><span class="ghead-t">逾期 3 天</span><span class="count" data-tone="overdue">2 项</span></div>
      ${row("完善产品需求文档", "▤ 项目/产品/需求文档.md<br>◷ 逾期 3 天 · 截止 12-01", true)}
      ${row("设计用户反馈表", "▤ 项目/运营/用户反馈.md<br>◷ 逾期 3 天 · 截止 12-01", true)}
    </div>
    <div class="group" data-tone="today" style="margin-top:14px">
      <div class="ghead" data-tone="today"><span>☀</span><span class="ghead-t">今天</span><span class="count" data-tone="today">2 项</span></div>
      ${row("整理周会资料", "▤ 日常/周报/周会资料.md · ◷ 今天 · 截止 12-04", false)}
      ${row("阅读《深度工作》第三章", "▤ 学习/读书笔记/深度工作.md · ◷ 今天 · 截止 12-04", false)}
      <div class="detail"><b>◷ 预计阅读 45 分钟</b>重点记录：
        <ul><li>深度工作的价值</li><li>如何进入深度工作状态</li></ul>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">库脉搏</span><span class="chead-s">全库一眼数</span><span class="chead-r">只读</span></div>
    <div class="strip" style="margin-top:12px">
      <div class="cell"><span class="cell-l"><span class="dot"></span>笔记</span><span class="cell-n">412</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-clay"></span>高亮块</span><span class="cell-n">1,284</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-lake"></span>本周变动</span><span class="cell-n">96</span></div>
      <div class="cell"><span class="cell-l">已读 / 总数</span><span class="cell-n" style="font-size:15px">318 / 412</span></div>
    </div>
    <div class="foot"><span>高亮块覆盖 74%</span><span class="r">看趋势 → 指挥中心</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">联动脉络</span><span class="chead-s">三模块今日数据流向</span></div>
    <div class="line" style="padding:9px 0"><span class="dot"></span><div class="line-main"><div class="line-t">变动 → 知识</div><div class="line-m">26 处改动生成 12 条高亮</div></div><span class="line-foot">→</span></div>
    <div class="line" style="padding:9px 0"><span class="dot dot-clay"></span><div class="line-main"><div class="line-t">知识 → 大纲</div><div class="line-m">12 条高亮喂给 4 篇大纲</div></div><span class="line-foot">→</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">最近文件</span><span class="chead-s">按修改时间，取前 6 篇</span><span class="chead-r">查看全部</span></div>
    ${row("插件重构 · 视图注册表", "▤ 工作/插件重构/视图注册表.md", false, "")}
    ${row("十一月复盘", "▤ 日常/月报/十一月复盘.md", false, "")}
    ${row("读书笔记 · 深度工作", "▤ 学习/读书笔记/深度工作.md", false, "")}
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">快捷入口</span><span class="chead-s">常用视图，点了直接在标签页打开</span></div>
    <div class="tiles" style="margin-top:12px">
      <div class="tile"><span class="tile-i">◷</span><span class="tile-t">时光档案</span><span class="tile-s">时间线</span></div>
      <div class="tile"><span class="tile-i">▤</span><span class="tile-t">高亮侧栏</span><span class="tile-s">按页聚合</span></div>
      <div class="tile"><span class="tile-i">⧉</span><span class="tile-t">卡片工作台</span><span class="tile-s">四行卡</span></div>
      <div class="tile"><span class="tile-i">≡</span><span class="tile-t">大纲健康</span><span class="tile-s">体检</span></div>
    </div>
  </div>`;
}

function bodyGrowth() {
  const folder = (name, cnt, words, items) => `<div class="tnode">▤ ${name}<span class="r">${cnt} 条 · ${words} 字</span></div>
    <div class="tkids">${items.map((t) => `<div class="tkid">${t[0]}<span class="r">${t[1]} 字</span></div>`).join("")}</div>`;
  const rank = (n, w, v, dot = "") => `<div class="rank"><span class="rank-l"><span class="dot ${dot}"></span>${n}</span><span class="bar"><i style="width:${w}%"></i></span><span class="rank-n">${v}</span></div>`;
  return `
  <div class="card">
    <div class="duo">
      <div class="duo-l"><div class="duo-ico">▤</div>
        <div><div class="duo-t">当日合计</div><div class="duo-s">2026年12月15日 · 周一</div></div>
      </div>
      <div class="duo-nums">
        <div class="duo-cell"><span class="duo-lbl">条目数</span><span class="duo-num">12</span></div>
        <div class="duo-cell"><span class="duo-lbl">字数</span><span class="duo-num">3,480</span></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">记录清单</span><span class="chead-s">按文件分组 · 夹内按时间</span><span class="chead-r">今日 12 条</span></div>
    <div class="tree">
      ${folder("工作/项目进展.md", 5, "1,280", [["完成用户调研问卷设计", 320], ["与团队同步项目进度", 280], ["整理竞品分析资料", 180], ["优化原型交互流程", 300], ["撰写本周迭代计划", 200]])}
      ${folder("学习/读书笔记.md", 3, "980", [["阅读《被讨厌的勇气》", 420], ["整理核心观点笔记", 280], ["思考应用场景", 280]])}
      ${folder("生活/日常记录.md", 2, "620", [["晨跑 5 公里", 260], ["准备周会材料", 360]])}
      ${folder("灵感/创意想法.md", 2, "600", [["产品功能新思路", 320], ["视觉风格探索", 280]])}
    </div>
    <div class="foot"><span><span class="chev"></span>收起</span><span class="r">共 12 条 · 3,480 字</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">插件使用</span><span class="chead-s">近 30 天 · 本设备</span><span class="chead-r"><span class="tag tag-lake">新</span></span></div>
    <div class="duo" style="margin-top:14px">
      <div class="duo-l"><div class="ring"><span>68%</span></div>
        <div><div class="duo-t" style="font-size:16px">利用率</div>
          <div class="duo-s">常用 14 / 共 21 个入口</div>
          <div class="duo-s">命令 46 条，用到 31 条</div>
        </div>
      </div>
    </div>
    <div style="margin-top:14px">
      ${rank("打开高亮侧栏", 100, 218)}
      ${rank("新建高亮块", 82, 179)}
      ${rank("时光档案", 54, 118, "dot-clay")}
      ${rank("重复标题任务", 31, 67, "dot-clay")}
      ${rank("增量导出暂存区", 12, 26, "dot-lake")}
    </div>
    <div class="foot"><span>从未使用（6）：大纲健康中心 / 日报归档 / 批量重命名</span></div>
    <div class="mk">统计口径：视图打开 + 命令执行（ribbon / 菜单 / 快捷键三处入口），按日聚合、跨会话累计；只在本机 JSON 落盘，不上传。</div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">活跃度</span><span class="chead-s">按事件类型过滤</span><span class="chead-r"><span class="tag">较上期 +23%</span></span></div>
    <div class="heat" style="margin-top:12px">
      ${["1", "2", "3", "", "2", "1", "4", "3", "2", "", "1", "2", "4", "3", "2", "4", "3", "1", "2", "", "1", "3", "4", "2", "1", "3", "2", "1", "", "1", "3", "2", "4", "3", "2", "1", "", "1", "2", "4", "3", "2"].map((lv) => `<i data-lv="${lv}"></i>`).join("")}
    </div>
    <div class="strip" style="margin-top:14px">
      <div class="cell"><span class="cell-l"><span class="dot"></span>采集</span><span class="cell-n">96</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-clay"></span>高亮</span><span class="cell-n">41</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-lake"></span>复习</span><span class="cell-n">38</span></div>
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">记忆复习</span><span class="chead-s">FSRS 到期</span><span class="chead-r">今日 12 张</span></div>
    <div class="foot" style="margin-top:10px"><span>连续记录 18 天 · 最长 34 天</span><span class="r">去复习 →</span></div>
  </div>`;
}

function bodyWorkspace() {
  const row = (t, sum, meta, warn, btn = "跳转 ↗") =>
    `<div class="line"><span class="check"></span><div class="line-main">
      <div class="line-t">${t}</div><div class="line-m">${sum}</div>
      <div class="line-m${warn ? " warn" : ""}">${meta}</div></div><button class="line-go">${btn}</button></div>`;
  return `
  <div class="card">
    <div class="strip">
      <div class="cell"><span class="cell-l"><span class="dot dot-clay"></span>逾期</span><span class="cell-n">3</span></div>
      <div class="cell"><span class="cell-l"><span class="dot"></span>今天</span><span class="cell-n">4</span></div>
      <div class="cell"><span class="cell-l"><span class="dot dot-lake"></span>本周</span><span class="cell-n">9</span></div>
      <div class="cell"><span class="cell-l">搁置</span><span class="cell-n">6</span></div>
    </div>
    <div class="foot"><span>高亮块 1,284 · 已批注 318 · 待归位 42</span><span class="r">上次同步 12:40</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">需要你动手的</span><span class="chead-s">逾期优先，其次今天</span><span class="chead-r">共 7 项</span></div>

    <div class="group" data-tone="overdue" style="margin-top:12px">
      <div class="ghead" data-tone="overdue"><span>⚠</span><span class="ghead-t">逾期 3 天</span><span class="count" data-tone="overdue">3 项</span></div>
      ${row("完善产品需求文档", "第三章口径还没对齐，卡在「视图注册」这一节。", "▤ 项目/产品/需求文档.md · ◷ 逾期 3 天", true)}
      ${row("设计用户反馈表", "字段定了 8 个，缺一个「使用频率」下拉。", "▤ 项目/运营/用户反馈.md · ◷ 逾期 3 天", true)}
      <div class="detail"><b>▤ 这块的 3 条高亮</b>
        <ul><li>「反馈表要能看出哪些功能几乎不用」</li><li>「频率一栏别用 1-5，用 从不 / 偶尔 / 每天」</li><li>「提交后直接进任务中心，别另开表」</li></ul>
      </div>
      ${row("整理周会资料", "上周三个结论还没落成待办。", "▤ 日常/周报/周会资料.md · ◷ 逾期 3 天", true)}
    </div>

    <div class="group" data-tone="today" style="margin-top:16px">
      <div class="ghead" data-tone="today"><span>☀</span><span class="ghead-t">今天</span><span class="count" data-tone="today">4 项</span></div>
      ${row("阅读《深度工作》第三章", "读完把「浮浅工作」那段摘成高亮块。", "▤ 学习/读书笔记/深度工作.md · ◷ 今天", false)}
      <div class="detail"><b>◷ 预计阅读 45 分钟</b>重点记录：
        <ul><li>深度工作的价值</li><li>如何进入深度工作状态</li></ul>
      </div>
      ${row("把首页晨报压到 4 行", "已改 MORNING_ROWS=4，超出的折成「还有 N 条」。", "▤ 工作/插件重构/首页.md · ◷ 今天", false)}
    </div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">已归位</span><span class="chead-s">本周处理完的</span><span class="chead-r">9 项</span></div>
    <div class="line" style="padding:9px 0"><span class="check" style="border-color:#9aae8a;background:#e6ecdc"></span>
      <div class="line-main"><div class="line-t">禁用白底闸门进围栏</div><div class="line-m">▤ 工作/插件重构/围栏.md</div></div><span class="line-foot">12-14</span></div>
    <div class="line" style="padding:9px 0"><span class="check" style="border-color:#9aae8a;background:#e6ecdc"></span>
      <div class="line-main"><div class="line-t">侧栏归右栏 + 收起真收</div><div class="line-m">▤ 工作/插件重构/侧栏.md</div></div><span class="line-foot">12-13</span></div>
  </div>

  <div class="card">
    <div class="chead"><span class="chead-t">搁置</span><span class="chead-s">等条件成熟再动</span><span class="chead-r">6 项</span></div>
    <div class="line" style="padding:9px 0"><span class="check"></span>
      <div class="line-main"><div class="line-t">衬线字体层（woff2 注入）</div><div class="line-m">依赖 getResourcePath，排到视图之后</div></div>
      <button class="line-go">看缘由</button></div>
  </div>`;
}

const SPECIAL = { home: bodyHome, growth: bodyGrowth, workspace: bodyWorkspace, chronicle: bodyChronicle };

function page(v) {
  const special = SPECIAL[v.arch];
  const body = special
    ? special(v)
    : `${kpiBlock(v)}
  <div class="card">
    <div class="chead">
      <span class="chead-t">${mainTitle(v)}</span>
      <span class="chead-s">${v.sub}</span>
      <span class="chead-r">共 42 条</span>
    </div>
    <div style="margin-top:12px">${bodyByArch(v)}</div>
    <div class="actions"><button class="btn btn-primary">主操作</button><button class="btn">导出</button><span class="sp"></span><span class="mk">示意数据 · 施工按五道闸门</span></div>
  </div>
  ${v.arch === "group" || v.arch === "split" || v.arch === "kanban" ? "" : secondCard(v)}
  ${sideBlock(v)}`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${v.label} · 图集 v3</title>
<link rel="stylesheet" href="../v2.css">
</head>
<body data-season="${SEASON[v.mod] || "summer"}">

<div class="top">
  <div class="top-ico">◈</div>
  <div class="top-txt">
    <div class="top-t">${v.label}</div>
    <div class="top-s">${MOD_LABEL[v.mod]} · ${v.id}${v.sub ? " · " + v.sub : ""}</div>
  </div>
  <div class="top-r">
    <button class="btn btn-ghost">＋ 新建</button>
    <button class="btn">刷新</button>
  </div>
</div>

<div class="stack">
${body}
${v.note ? `<div class="note">设计说明：${v.note}</div>` : ""}
</div>
</body>
</html>`;
}

let n = 0;
for (const v of V) {
  writeFileSync(join(viewsDir, v.id + ".html"), ground(page(v), n * 3), "utf8");
  n++;
}
/* 样板间：两页组件参考 */
writeFileSync(join(viewsDir, "_samples-header.html"), ground(samplePage("header"), 7), "utf8");
writeFileSync(join(viewsDir, "_samples-list.html"), ground(samplePage("list"), 11), "utf8");
console.log(`generated ${n} pages + 2 样板间页（单列 / 四季分皮）`);

/* 索引页 */
const groups = { changelog: [], knowledge: [], outline: [], samples: [] };
const metas = [];
for (const v of V) {
  groups[v.mod].push(v);
  metas.push({ id: v.id, label: v.label, module: v.mod });
}
metas.push({ id: "_samples-header", label: "样板 · 头部卡片", module: "samples" });
metas.push({ id: "_samples-list", label: "样板 · 列表区域", module: "samples" });
groups.samples = [
  { id: "_samples-header", label: "样板 · 头部卡片", sub: "5 种头卡，按用途挑" },
  { id: "_samples-list", label: "样板 · 列表区域", sub: "7 种列表区，三段式是默认" },
];
writeFileSync(join(dir, "meta.json"), JSON.stringify(metas, null, 1), "utf8");

const card = (v) => `<a class="atlas-item" href="views/${v.id}.html" target="_blank">
  <div class="atlas-shot"><img src="png/${v.id}.png" alt="${v.label}"></div>
  <div class="atlas-meta"><div class="atlas-t">${v.label}</div><div class="atlas-s">${v.id}</div>
  <div class="atlas-s">${v.sub || "—"} · <a href="png/mobile/${v.id}.png" target="_blank" style="color:#5c7a52">手机版</a></div></div>
</a>`;

writeFileSync(
  join(dir, "index.html"),
  `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>全视图图集 v3</title>
<link rel="stylesheet" href="v2.css">
<style>body{padding:30px 34px 60px}.sec{font-family:var(--serif);font-size:17px;margin:26px 0 12px}
.season{display:inline-block;font-size:11px;letter-spacing:.04em;padding:2px 8px;border-radius:999px;background:var(--tile);color:var(--ink-soft);margin-left:8px;vertical-align:2px}</style>
</head><body data-season="neutral">
<div class="top"><div class="top-ico">◈</div><div class="top-txt"><div class="top-t">全视图图集 v3</div>
<div class="top-s">53 页 · 单列卡片流 · 四季分皮（01 夏 / 02 秋 / 03 冬 / 模态中性灰）· 数据标注"示意"</div></div></div>
${Object.entries(groups)
  .map(([k, list]) => {
    const season = { changelog: "夏", knowledge: "秋", outline: "冬", samples: "四套" }[k];
    return `<h2 class="sec">${MOD_LABEL[k]}<span class="season">${season}</span> · ${list.length} 个</h2><div class="atlas">${list.map(card).join("\n")}</div>`;
  })
  .join("\n")}
</body></html>`,
  "utf8"
);
console.log("index.html + meta.json 已生成");