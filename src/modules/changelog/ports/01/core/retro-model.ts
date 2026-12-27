/**
 * 复盘模态 · 纯逻辑模型（2026-12-24 · 豆包工作）
 *
 * 「复盘」不做新视图：以模态呈现本周（周一到今天）的改动脉络，
 * 可从首页顶栏打开，也可通过命令面板单独打开（command: workbench-open-retro-modal）。
 * 零依赖，可直接 node:test。
 */

export interface RetroFileInput {
  path: string;
  /** 最后修改时间戳（ms） */
  mtime: number;
  /** 该文件当前标签（不含 #） */
  tags: string[];
  /** 该文件当前标题数 */
  headings: number;
  /** 已完成任务数（`- [x]`，可选） */
  doneTasks?: number;
  /** 未完成任务数（`- [ ]`，可选） */
  openTasks?: number;
}

export interface RetroSummary {
  /** 本周一 00:00（本地时间） */
  start: number;
  /** 当前时间 */
  end: number;
  /** 区间内改动过的笔记数 */
  changedCount: number;
  /** 区间内改动笔记的标题总数 */
  headings: number;
  /** 区间内已完成任务总数 */
  doneTasks: number;
  /** 区间内未完成任务总数 */
  openTasks: number;
  /** 高频标签（最多 8 个，含次数） */
  topTags: Array<{ name: string; count: number }>;
  /** 最近改动文件（最多 12 个，按 mtime 降序） */
  recent: Array<{ path: string; mtime: number; headings: number }>;
  /** 全部候选文件数 */
  totalFiles: number;
}

/** 本周一 00:00（本地时区） */
export function weekStartOf(now: number): number {
  const d = new Date(now);
  const day = d.getDay(); // 0=周日
  const diff = (day + 6) % 7; // 周一=0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - diff);
  return d.getTime();
}

/** 归一化标签：去 #、裁空白、去空 */
export function normalizeRetroTag(raw: string): string {
  return (raw || "").trim().replace(/^#+/, "").trim();
}

export function buildRetroSummary(files: RetroFileInput[], now: number = Date.now()): RetroSummary {
  const start = weekStartOf(now);
  const inRange = (files || []).filter((f) => f && f.mtime >= start && f.mtime <= now);
  const tagCounts = new Map<string, number>();
  let headings = 0;
  let doneTasks = 0;
  let openTasks = 0;
  for (const f of inRange) {
    headings += Math.max(0, f.headings || 0);
    doneTasks += Math.max(0, f.doneTasks || 0);
    openTasks += Math.max(0, f.openTasks || 0);
    for (const raw of f.tags || []) {
      const t = normalizeRetroTag(raw);
      if (!t) continue;
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }));
  const recent = [...inRange]
    .sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))
    .slice(0, 12)
    .map((f) => ({ path: f.path, mtime: f.mtime, headings: f.headings }));
  return {
    start,
    end: now,
    changedCount: inRange.length,
    headings,
    doneTasks,
    openTasks,
    topTags,
    recent,
    totalFiles: (files || []).length,
  };
}

function fmtDay(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 复盘摘要 Markdown（供复制 / 粘贴到日记） */
export function formatRetroMarkdown(s: RetroSummary): string {
  const lines: string[] = [];
  lines.push(`# 本周复盘 · ${fmtDay(s.start)} ~ ${fmtDay(s.end)}`);
  lines.push("");
  lines.push(`- 改动笔记：${s.changedCount} 篇（全库 ${s.totalFiles} 篇）`);
  lines.push(`- 涉及标题：${s.headings} 个`);
  lines.push(`- 任务：已完成 ${s.doneTasks} 条 / 未完成 ${s.openTasks} 条`);
  if (s.topTags.length > 0) {
    lines.push(`- 高频标签：${s.topTags.map((t) => `#${t.name}(${t.count})`).join(" ")}`);
  }
  lines.push("");
  if (s.recent.length > 0) {
    lines.push("## 最近改动");
    for (const f of s.recent) lines.push(`- [[${f.path.replace(/\.md$/i, "")}]] · ${fmtDay(f.mtime)} · ${f.headings} 个标题`);
  } else {
    lines.push("本周还没有改动记录。");
  }
  return lines.join("\n");
}

/** 成品卡文案（2026-12-27 · R-7-C）：只取同一份 RetroSummary，供复制到聊天/日记，不新建数据系统。 */
export function formatRetroCardText(s: RetroSummary, excerpt7d: number | null = null): string {
  const recent = s.recent.slice(0, 3).map((f) => f.path.replace(/\.md$/i, "").split("/").pop() || f.path).join(" · ");
  const lines: string[] = [];
  lines.push(`本周复盘 · ${fmtDay(s.start)} ~ ${fmtDay(s.end)}`);
  lines.push(`改动 ${s.changedCount} 篇 · 标题 ${s.headings} 个 · 任务 ${s.doneTasks}/${s.doneTasks + s.openTasks}`);
  if (excerpt7d !== null) lines.push(`近 7 天摘录 ${excerpt7d} 条`);
  if (s.topTags.length > 0) lines.push(`高频标签：${s.topTags.slice(0, 5).map((t) => `#${t.name} ×${t.count}`).join("  ")}`);
  if (recent) lines.push(`最近改动：${recent}`);
  return lines.join("\n");
}